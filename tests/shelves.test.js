'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseDoc}=require('../src/core');
const {shelfModel,readBooks,saveBook,newProject,updateProject}=require('../src/shelves');
const doc=(path,body='')=>parseDoc('Notes/'+path+'.md',body);
const book=doc('home/wiki/book/Книга','- Название: **Книга**\n- Автор: #Имя_Фамилия\n');
const helper=doc('home/note/Доска - Книги','## Прчитать\n- [ ] [[Книга]]\n## Читаю\n## Прочитал\n- [ ] [[Вторая]]\n## Отложил\n- [ ] [[Третья]]');
const second=doc('home/wiki/history book/Вторая','- Название: Вторая');
const third=doc('home/wiki/book/Третья','- Название: Третья');

test('Library reads old statuses without interpreting unsorted or deferred titles as currently reading',()=>{
  const docs=[helper,book,second,third];
  const before=JSON.stringify(docs);
  const items=shelfModel(docs).books;
  assert.deepEqual(items.map(x=>[x.title,x.status,x.progress]),[['Книга','planned',0],['Вторая','done',100],['Третья','none',0]]);
  assert.equal(items[0].author,'Имя Фамилия');
  assert.equal(items[0].materials.length,0);
  assert.equal(JSON.stringify(docs),before);
  const updated=shelfModel(docs,[],{'home/wiki/book/Книга.md':{progress:43,status:'reading',rating:7,cover:'https://remote/book.png'}});
  assert.equal(updated.books[0].progress,43);
  assert.equal(updated.books[0].rating,7);
  assert.equal(updated.books[0].status,'reading');
  assert.equal(updated.books[0].cover,'');
});

test('Ambiguous titles and duplicate old board columns never produce spurious status or links',()=>{
  const another=doc('home/wiki/finance/Книга','- Название: Книга');
  const idea=doc('home/ideas/Мысль','[[Книга]]');
  const ambiguous=shelfModel([book,another,helper,idea]);
  assert.ok(ambiguous.books.every(b=>b.status==='none'&&!b.materials.length));
  const twoHeadings={...helper,body:helper.body+'\n## Читаю\n- [ ] [[Книга]]'};
  assert.equal(shelfModel([book,twoHeadings]).books[0].status,'none');
});

test('Book progress and rating survive reload, reject concurrent edits and preserve unrelated books',async()=>{
  const records=new Map([[book.path,book],[second.path,second]]);
  const plugin={base:()=>'Notes/',app:{vault:{
    getAbstractFileByPath:p=>records.get(p),
    adapter:{exists:async p=>records.has(p),read:async p=>records.get(p).raw},
    create:async(path,raw)=>{assert.ok(!records.has(path));records.set(path,{path,raw})},
    process:async(ref,fn)=>{ref.raw=fn(ref.raw)}
  }}};
  const initial=await readBooks(plugin);
  assert.deepEqual(initial,{});
  const [a,b]=shelfModel([book,second],[],initial).books;
  await saveBook(plugin,a,{rating:7,status:'reading',progress:15});
  await saveBook(plugin,b,{rating:9,status:'done'});
  await assert.rejects(saveBook(plugin,a,{rating:8}),/изменилась/);
  const reloaded=shelfModel([second,book],[],await readBooks(plugin)).books;
  assert.deepEqual(reloaded.map(it=>[it.rating,it.progress]),[[7,15],[9,100]]);
  const entry=records.get('Notes/meta/book-progress.json');
  const {renameBook}=require('../src/shelves');
  await assert.rejects(renameBook(plugin,a.doc.path,b.doc.path),/прогресс/);
  await renameBook(plugin,a.doc.path,'Notes/home/wiki/book/Новое имя.md');
  const changed=await readBooks(plugin);
  assert.equal(changed['home/wiki/book/Новое имя.md'].rating,7);
  assert.equal(changed[a.doc.path.slice(6)],undefined);
  entry.raw='<<<< conflict';
  await assert.rejects(saveBook(plugin,reloaded[0],{rating:4}),/book-progress/);
  assert.equal(entry.raw,'<<<< conflict');
  assert.equal(records.get(book.path),book);
});

test('Project links recover tasks, people, book, thought, without duplicates or unrelated diary entries',()=>{
  const note=newProject('История','Понять «почему» и записать $&','active',['[[Notes/home/wiki/book/Книга|Книга]]','[[Notes/tasks/Урок|Урок]]'],'Notes');
  assert.equal(note.path,'home/projects/История.md');
  const project=parseDoc('Notes/'+note.path,note.content);
  const person=doc('home/people/Автор','[[История]]');
  const idea=doc('home/ideas/Разбор','---\nsubjects:\n  - "[[История]]"\nsource: "[[Книга]]"\n---\nМоя мысль');
  const task=doc('tasks/Урок','---\nkind: task\n---\n- [ ] Урок');
  const diary=doc('daily/01-01-2027','[[История]]');
  const tasks=[{path:task.path,stage:'todo'},{path:'Notes/tasks/Записать.md',stage:'done',source:'[[Notes/home/projects/История|Проект]]'},
    {path:'Notes/tasks/Встреча.md',stage:'done',source:'[[Не связано]]'}];
  const {projects,books}=shelfModel([project,book,person,idea,task,diary],tasks);
  assert.deepEqual(projects[0].materials,[book,person,idea]);
  assert.deepEqual(books[0].materials,[project,idea]);
  assert.equal(projects[0].total,2);
  assert.equal(projects[0].completed,1);
  assert.equal(projects[0].goal,'Понять «почему» и записать $&');
});

test('Editing a project updates only its properties and catches concurrent changes',async()=>{
  const note=newProject('Собрать статью','Первая цель','active',[],'Notes');
  const project=shelfModel([parseDoc('Notes/'+note.path,note.content)]).projects[0];
  const fm={...project.doc.meta,other:'Сохранить'};
  const plugin={app:{vault:{getAbstractFileByPath:path=>({path})},fileManager:{processFrontMatter:async(_,fn)=>fn(fm)}}};
  const patch={status:'done',goal:'Вторая цель',related:['[[Книга]]']};
  await updateProject(plugin,project,patch);
  assert.equal(fm.goal,patch.goal);
  assert.equal(fm.status,'done');
  assert.equal(fm.other,'Сохранить');
  assert.deepEqual(fm.related,patch.related);
  await assert.rejects(updateProject(plugin,project,{...patch,goal:'Замена'}),/изменилась/);
  assert.equal(fm.goal,patch.goal);
});

test('Book and project tabs wire quote, task, book progress and project creation to the current source',async()=>{
  function element(tag){
    return {tag,children:[],dataset:{},setAttribute(){},classList:{add(){}},ownerDocument:{createElement:element},
      get childElementCount(){return this.children.length},
      append(n){n.previousSibling=this.children.at(-1);this.children.push(n)},
      replaceChildren(){this.children=[]}};
  }
  const all=el=>[el,...el.children.flatMap(all)];
  const button=(el,name)=>all(el).find(n=>n.tag==='button'&&n.children.some(s=>s.textContent===name));
  const calls=[];
  let modal;
  const api={setIcon(){},Notice:class{constructor(msg){throw Error(msg)}},Modal:class{
    constructor(){this.contentEl=element('div')}
    setTitle(){}
    open(){modal=this.contentEl;this.onOpen()}
    close(){modal=null}
  }};
  const path=require.resolve('../src/shelves'),mod={};
  const local=require('node:module').createRequire(path);
  new Function('module','require',require('node:fs').readFileSync(path,'utf8'))(mod,id=>id==='obsidian'?api:local(id));
  const ctx={docs:[book],tasks:[],bookProgress:{},write:v=>calls.push(v),task:v=>calls.push(v),refresh(){},
    plugin:{base:()=>'Notes/',app:{vault:{}},read:async()=>[book],put:async note=>calls.push(note)}};
  const books=element('div');
  await mod.exports.renderShelf(books,'books',ctx);
  await button(books,'Цитата').onclick();
  await button(books,'Применить').onclick();
  assert.equal(calls[0].kind,'quote');
  assert.equal(calls[0].source,'[[Notes/home/wiki/book/Книга|Книга]]');
  assert.equal(calls[0].source,calls[1].source);
  await button(books,'Чтение и оценка').onclick();
  const range=all(modal).find(n=>n.type==='range');
  range.value='100';range.oninput();
  assert.equal(all(modal).find(n=>n.tag==='select').value,'done');
  const projects=element('div');
  await mod.exports.renderShelf(projects,'projects',ctx);
  await button(projects,'Новый проект').onclick();
  const [name,goal]=all(modal).filter(n=>n.type==='text');
  name.value='Прочитать книгу';goal.value='Записать два вывода';
  const choice=all(modal).find(n=>n.type==='checkbox');
  choice.checked=true;choice.onchange();
  await button(modal,'Сохранить').onclick();
  assert.equal(modal,null);
  const created=parseDoc(calls[2].path,calls[2].content);
  assert.equal(created.meta.goal,goal.value);
  assert.deepEqual(created.meta.related,[calls[0].source]);
});
