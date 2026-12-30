'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {parseDoc,iso}=require('../src/core');
const {update}=require('../src/research');

// Minimal DOM for the vault view. User text must be rendered as text, never as markup.
function element(tag='div',doc={activeElement:null}){
  let text='';
  const names=new Set();
  doc.createElement=t=>element(t,doc);
  return {
    tag,ownerDocument:doc,dataset:{},attrs:{},children:[],value:'',scrollTop:0,
    get childElementCount(){return this.children.length},
    get textContent(){return text+this.children.map(n=>n.textContent).join('')},
    set textContent(s){this.children=[];text=String(s)},
    set innerHTML(_){assert.fail('Untrusted markup should not be rendered')},
    set className(s){names.clear();for(const name of s.split(' '))names.add(name)},
    classList:{contains:k=>names.has(k),add:(...args)=>args.forEach(k=>names.add(k)),
      toggle:(name,on)=>on?names.add(name):names.delete(name)},
    append(node){node.parentElement=this;this.children.push(node)},
    insertBefore(node,ref){
      this.children=this.children.filter(child=>child!==node);
      this.children.splice(this.children.indexOf(ref),0,node);node.parentElement=this;
    },
    addEventListener(event,fn){this['on'+event]=fn},
    replaceChildren(...nodes){text='';this.children=nodes},
    setAttribute(k,v){this.attrs[k]=String(v)},
    focus(){doc.activeElement=this},
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
    querySelectorAll(selector){
      const [head,...tail]=selector.split(' ');
      const matches=n=>head.startsWith('.')?n.classList.contains(head.slice(1)):n.tag===head;
      return this.children.flatMap(n=>[
        ...(matches(n)?tail.length?n.querySelectorAll(tail.join(' ')):[n]:[]),...n.querySelectorAll(selector)
      ]);
    },
    querySelector(selector){return this.querySelectorAll(selector)[0]}
  };
}
const button=(root,caption)=>{
  const b=root.querySelectorAll('button').find(n=>n.textContent===caption||n.attrs['aria-label']===caption);
  assert.ok(b,'Missing control «'+caption+'» in '+root.textContent.slice(0,200));
  return b;
};
const note=(title,kind,body='',meta={})=>({path:'Notes/home/'+kind+'/'+title+'.md',title,body,meta:{kind,...meta}});
const person=note('Наполеон','person','',{topics:['История']});
const thought=note('Прошлое мнение','assessment','Моя первая оценка',{created:'2020-03-05',subjects:['[[Наполеон]]']});
const event={preventDefault(){}};

function mock(t,docs=[]){
  const messages=[],modals=[],calls=[],commands={},processors={},leaves=[],cleanup=[],files=new Map();
  const api={
    Plugin:class{},
    ItemView:class{constructor(){this.contentEl=element()}},
    MarkdownRenderChild:class{register(fn){this.stop=fn}},
    Modal:class{
      get doc(){return this.contentEl.ownerDocument}
      constructor(){this.contentEl=element();this.modalEl=element()}
      setTitle(title){this.title=title}
      open(){modals.push(this);this.onOpen()}
      close(){this.onClose?.()}
    },
    Notice:class{constructor(text){messages.push(text)}},setIcon(){}
  };
  // Only the Obsidian shell is replaced. Render the real shelf, board, recall and research modules.
  const modules=new Map();
  function load(name){
    if(name==='obsidian')return api;
    if(!modules.has(name)){
      const mod={};modules.set(name,mod);
      new Function('module','require','window',fs.readFileSync(require.resolve('../src/'+name.slice(2)),'utf8'))(mod,load,{setInterval(){}});
    }
    return modules.get(name).exports;
  }
  let create,ready;
  const workspace={
    onLayoutReady(fn){ready=fn},
    getLeavesOfType:key=>leaves.filter(l=>l.view.getViewType()===key),
    getLeaf(){
      const leaf={async setViewState(){leaf.view=create(leaf);await leaf.view.onOpen()}};
      leaves.push(leaf);return leaf;
    },
    revealLeaf:async()=>{},getActiveFile:()=>docs[0]
  };
  const plugin={
    app:{workspace,vault:{on:()=>({}),getAbstractFileByPath:p=>docs.find(d=>d.path===p),
      adapter:{exists:async p=>files.has(p),read:async p=>files.get(p)}}},
    state:{start:false},storeState:async patch=>Object.assign(plugin.state,patch),
    base:()=>'Notes/',read:async()=>docs,wordProgress:async()=>({}),
    board:{watch:()=>()=>{},store:{list:async()=>[]},open:()=>calls.push(['board']),edit:x=>calls.push(['task',x])},
    registerView(name,fn){assert.equal(name,'inheo-home');create=fn},
    addRibbonIcon(){},registerEvent(){},register(fn){cleanup.push(fn)},
    addCommand(c){commands[c.id]=c.callback},registerMarkdownCodeBlockProcessor(key,fn){processors[key]=fn},
    launch:(...args)=>calls.push(args),open:(...args)=>calls.push(['open',...args]),
    put:async(note,unique)=>{
      assert.equal(unique,true);
      const doc=parseDoc('Notes/'+note.path,note.content);
      docs.unshift(doc);calls.push(['saved',doc]);return doc;
    }
  };
  const {HomeService}=load('./home');
  const home=plugin.home=new HomeService(plugin);
  home.setup();
  t.after(()=>cleanup.forEach(fn=>fn()));
  return {home,plugin,leaves,files,commands,processors,messages,modals,calls,load,ready:()=>ready()};
}

test('Capture offers author for a new book, retains it and keeps study files out of the picker',async t=>{
  const legacy=parseDoc('Notes/New Words.md','Beacon\n  Маяк');
  const newer=note('Новое слово','word','Определение');
  const book=note('Первая книга','book','',{author:'Первый автор'});
  const docs=[legacy,newer,book];
  const h=mock(t,docs);
  const plugin=new (h.load('./main'))();
  const saved=[];
  Object.assign(plugin,{app:h.plugin.app,registerView(){},registerInterval(){},registerEvent(){},register(){},addCommand(){},
    registerMarkdownCodeBlockProcessor(){},addRibbonIcon(){},read:async()=>docs,base:()=> 'Notes/',
    put:async note=>{saved.push(note);return {basename:'Книга',path:'Notes/'+note.path}}});
  h.files.set('Notes/meta/book-progress.json',JSON.stringify({'home/book/Первая книга.md':{author:'Другой автор'}}));
  plugin.onload();
  plugin.launch('write',{initial:{kind:'book'}});
  await new Promise(resolve=>setImmediate(resolve));
  const modal=h.modals.at(-1),root=modal.contentEl;
  const type=root.querySelector('select');
  const input=label=>root.querySelectorAll('input').find(n=>n.attrs['aria-label']===label);
  const author=input('Автор');
  assert.equal(author.parentElement.hidden,false);
  input('Название').value='Новая книга';author.value=' Лев Толстой ';
  assert.equal(root.querySelector('textarea').attrs['aria-label'],'Описание');
  type.value='thought';type.onchange();
  assert.ok(author.parentElement.hidden);assert.equal(modal.value().author,'');
  type.value='book';type.onchange();
  assert.equal(modal.value().author,'Лев Толстой');
  modal.show('find');
  assert.doesNotMatch(root.textContent,/New Words|Новое слово|Определение/);
  modal.query.value='Другой автор';modal.refresh();
  assert.match(root.querySelector('.sb-hits').textContent,/Первая книга/);
  modal.show('write');
  await modal.save.onclick();
  assert.equal(parseDoc(saved[0].path,saved[0].content).meta.author,'Лев Толстой');
  assert.equal(saved[0].path,'home/wiki/book/Новая книга.md');
});

test('First run waits for sync, creates nothing, and resumes in the existing folder',async t=>{
  const h=mock(t),entries=new Map();
  const {base}=require('../src/storage');
  const vault=h.plugin.app.vault;
  vault.getAbstractFileByPath=p=>entries.get(p);
  h.plugin.base=()=>base(vault);
  h.plugin.read=async()=>{h.plugin.base();return []};
  await h.commands.home();
  const root=h.leaves[0].view.contentEl;
  button(root,'Создать папку Notes');
  await button(root,'Проверить снова').onclick();
  assert.match(root.textContent,/Пока нет данных/);
  assert.equal(entries.size,0);
  entries.set('Notes',{});
  await h.commands.home();
  assert.doesNotMatch(root.textContent,/Создать папку Notes/);
  entries.set('Notes/home',{});
  entries.set('Notes/meta/template',{});
  await button(root,'Проверить снова').onclick();
  assert.match(root.textContent,/Мои задачи/);
  assert.equal(entries.size,3);
  assert.deepEqual(h.messages,[]);
});

test('Startup follows preference, reuses the tab, and registers the inline view only for the home note',async t=>{
  const h=mock(t);
  await h.ready();
  assert.equal(h.leaves.length,0);
  await h.commands.home();
  const view=h.leaves[0].view,root=view.contentEl;
  assert.equal(view.getDisplayText(),'Второй мозг');
  assert.match(root.textContent,/Мои задачи/);
  const toggle=button(root,'Открывать главную при запуске');
  assert.equal(toggle.attrs['aria-pressed'],'false');
  await toggle.onclick();assert.equal(h.plugin.state.start,true);
  await h.ready();assert.equal(h.leaves.length,1);
  const inline=element(),render=h.processors['second-brain'];
  let child;
  const ctx={addChild(c){child=c},sourcePath:'Notes/other.md'};
  await render('',inline,ctx);
  assert.equal(inline.childElementCount,0);
  ctx.sourcePath='Notes/Второй мозг.md';
  await render('',inline,ctx);
  assert.equal(h.home.sessions.size,2);
  await button(inline,'Книги').onclick();
  assert.equal(view.session.mode,'books');
  assert.equal(h.leaves.length,1);
  child.stop();await view.onClose();
  assert.equal(h.home.sessions.size,0);
  assert.equal(root.childElementCount,0);
});

test('Dashboard renders live modules safely, links to the board, recall, research and week',async t=>{
  const book=note('Путешествие','book','',{author:'<img src=x>',cover:'https://example.test/a.jpg',status:'reading',progress:47});
  const project=note('Начать исследование','project','',{goal:'Обдумать выводы'});
  const word=note('Речь','word','Способ общения');
  const diary=note('Служебное','day','Текст личного дневника');diary.path='Notes/daily/14-07-2026.md';
  const docs=[thought,book,project,person,word,diary];
  const h=mock(t,docs);
  const [row]=update([],docs,{title:'История',query:'Наполеон',picks:[[thought.path,'Наполеон']]});
  h.files.set('Notes/meta/research.json',JSON.stringify([row]));
  h.plugin.board.store.list=async()=>[{path:'Notes/tasks/one.md',title:'Закончить подборку',stage:'todo',due:iso(new Date()),source:'[[Начать исследование]]'}];
  await h.home.open();
  const root=h.leaves[0].view.contentEl;
  assert.equal(root.querySelectorAll('img').length,0);
  assert.match(root.textContent,/<img src=x>/);
  assert.doesNotMatch(root.textContent,/Текст личного дневника/);
  assert.match(root.textContent,/Закончить подборку/);
  assert.match(root.textContent,/47%/);
  assert.match(root.textContent,/Моя первая оценка/);
  assert.match(root.textContent,/Обдумать выводы/);
  assert.equal(root.querySelector('.hm-number').textContent,'1');
  await button(root,'Канбан').onclick();
  await button(root,'Применить').onclick();
  assert.equal(h.calls[0][0],'board');
  assert.match(h.calls[1][1].source,/Прошлое мнение/);
  await button(root,'Книги').onclick();
  assert.match(root.textContent,/Путешествие/);
  await button(root,'Проекты').onclick();
  assert.match(root.textContent,/Обдумать выводы/);
  docs.unshift(note('Новый материал','source','Наполеон'));
  await button(root,'Статьи').onclick();
  assert.match(root.textContent,/Новое по теме · 1/);
  await button(root,'Открыть').onclick();
  assert.equal(h.calls.at(-1)[1].collection.id,row.id);
  await button(root,'Неделя').onclick();
  assert.match(root.textContent,/Текущая неделя/);
  assert.deepEqual(h.messages,[]);
});

test('Inline capture keeps the draft and caret on refresh, blocks empty or double submit and previews links',async t=>{
  const h=mock(t,[person]);
  await h.home.open();
  const {session,contentEl:root}=h.leaves[0].view;
  let input=root.querySelector('.hm-entry input');
  input.value='  ';
  await root.querySelector('form').onsubmit(event);
  assert.equal(h.calls.length,0);
  input.value='Мнение о Наполеоне';input.oninput();input.focus();input.setSelectionRange(3,5);
  await session.refresh();
  input=root.querySelector('.hm-entry input');
  assert.equal(input.value,'Мнение о Наполеоне');
  assert.deepEqual([input.selectionStart,input.selectionEnd],[3,5]);
  assert.match(root.querySelector('.hm-auto').textContent,/Наполеон/);
  const save=h.plugin.put;
  h.plugin.put=async()=>{throw Error('Файл недоступен')};
  await root.querySelector('form').onsubmit(event);
  assert.equal(input.value,'Мнение о Наполеоне');
  assert.equal(input.disabled,false);
  assert.match(h.messages[0],/Файл недоступен/);
  h.plugin.put=save;
  const form=root.querySelector('form');
  await Promise.all([form.onsubmit(event),form.onsubmit(event)]);
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0][1].meta.kind,'thought');
  assert.deepEqual(h.calls[0][1].meta.related,['[[Notes/home/person/Наполеон|Наполеон]]']);
  assert.equal(root.querySelector('.hm-entry input').value,'');
  await h.commands.connections();
  const modal=h.modals.at(-1);
  assert.match(modal.contentEl.textContent,/Наполеон/);
  await button(modal.contentEl,'Моя мысль').onclick();
  assert.equal(h.calls.at(-1)[1].initial.kind,'thought');
  assert.match(h.calls.at(-1)[1].initial.source,/Мнение о Наполеоне/);
});

test('Old fragments disclose the exact source and never masquerade as personal notes',async t=>{
  const old=note('Морские пути','book','Достаточно длинный фрагмент из конспекта книги о навигации.');
  const h=mock(t,[old]);
  await h.home.open();
  const root=h.leaves[0].view.contentEl;
  const recall=root.querySelector('.rc-card');
  assert.match(recall.textContent,/Из карточки книги/);
  assert.match(recall.textContent,/Откуда этот текст/);
  assert.doesNotMatch(recall.textContent,/Всё ещё согласен|Изменил мнение/);
  await button(recall,old.path).onclick();
  assert.deepEqual(h.calls.at(-1),['open',old,true]);
  await button(recall,'Все фрагменты').onclick();
  assert.match(root.textContent,/из конспекта книги/);
  await button(root,'Добавить свою мысль').onclick();
  assert.equal(h.calls.at(-1)[1].initial.kind,'thought');
  assert.equal(h.calls.at(-1)[1].initial.source,'[[Notes/home/book/Морские пути|Морские пути]]');
  await button(root,'Мои мысли').onclick();
  assert.match(root.textContent,/Пока нет записей/);
  assert.doesNotMatch(root.textContent,/из конспекта книги/);
  assert.ok(root.textContent.includes('Notes/home/ideas/'));
  await button(root,'Посмотреть фрагменты').onclick();
  assert.ok(root.textContent.includes(old.path));
});

test('The notebook separates thoughts, ratings and quotes and keeps the selected search on refresh',async t=>{
  const written=note('Вчера','thought','Моя запись о Франции',{created:'2024-01-03'});
  const today=note('Сегодня','thought','Новая мысль',{created:iso(new Date())});
  const quotation=note('Книга','quote','Чужие слова',{source:'[[Книга]]'});
  const h=mock(t,[written,thought,quotation,today]);
  await h.commands.ideas();
  const {contentEl:root,session}=h.leaves[0].view;
  assert.deepEqual(root.querySelectorAll('.hm-idea-text').map(n=>n.textContent),[today.body,written.body]);
  const input=root.querySelector('.hm-idea-search');
  input.value='франции';input.oninput();
  await session.refresh();
  assert.equal(root.querySelector('.hm-idea-search').value,'франции');
  assert.deepEqual(root.querySelectorAll('.hm-idea-text').map(n=>n.textContent),[written.body]);
  await button(root,'Оценки').onclick();
  assert.equal(root.querySelector('.hm-idea-text').textContent,thought.body);
  await button(root,'Цитаты').onclick();
  assert.equal(root.querySelector('.hm-idea-text').textContent,quotation.body);
  await button(root,quotation.path).onclick();
  assert.equal(h.calls.at(-1)[1],quotation);
});

test('Corrupt optional progress never blocks capture and late async reads cannot replace a newer page',async t=>{
  const h=mock(t);
  h.files.set('Notes/meta/book-progress.json','!!!');
  h.files.set('Notes/meta/research.json','{"not":"a list"}');
  h.plugin.wordProgress=async()=>{throw Error('Повреждён словарь')};
  await h.home.open();
  const {session,contentEl:root}=h.leaves[0].view;
  assert.ok(root.querySelector('.hm-entry input'));
  assert.match(root.textContent,/Повреждён словарь/);
  await session.go('research');
  assert.match(root.textContent,/подборок/i);
  let resolve;
  const read=h.plugin.read;
  h.plugin.read=()=>new Promise(done=>{resolve=done});
  const stale=session.go('home');
  h.plugin.read=read;
  await session.go('week');
  const current=root.textContent;
  resolve([thought]);await stale;
  assert.equal(root.textContent,current);
  await session.go('__proto__');
  assert.equal(session.mode,'week');
  assert.equal(h.calls.length,0);
});

test('Latest five thoughts are separate from recall and open their own topic or note on the map',async t=>{
  const docs=Array.from({length:6},(_,i)=>note('Заметка '+i,'thought','Описание номер '+i,{
    created:'2021-08-0'+(i+1),topics:['География']
  }));
  const latest=note('Летняя поездка','thought','План на выходные',{created:iso(new Date()),topics:['География']});
  const book=note('Горные тропы','book','',{topics:['География'],author:'Татьяна Смирнова'});
  const h=mock(t,[...docs,latest,book,thought]);
  await h.commands.home();
  const root=h.leaves[0].view.contentEl;
  const recent=root.querySelector('.hm-latest');
  assert.equal(recent.querySelectorAll('.hm-latest-row').length,5);
  assert.match(recent.querySelector('.hm-latest-title').textContent,/Летняя поездка.*План на выходные/);
  assert.doesNotMatch(recent.textContent,/Заметка [01]|Прошлое мнение/);
  assert.equal(root.querySelector('.rc-title').textContent,'Вспомнить');
  assert.doesNotMatch(root.querySelector('.rc-card').textContent,/Летняя поездка/);
  await button(recent,'На карте · Летняя поездка').onclick();
  assert.equal(root.querySelector('.km-title').textContent,latest.title);
  assert.match(root.querySelector('.km-side').textContent,/Ещё по этим темам/);
  await button(root,'Открыть запись').onclick();
  assert.deepEqual(h.calls.at(-1),['open',latest,true]);
  await button(root,'География').onclick();
  assert.equal(root.querySelector('.km-title').textContent,'География');
  assert.equal(root.querySelectorAll('.km-leaf').length,6);
  await button(root,'Следующая страница').onclick();
  assert.equal(root.querySelectorAll('.km-leaf').length,2);
  await button(root,'Мысль по теме').onclick();
  assert.deepEqual(h.calls.at(-1)[1].initial,{kind:'thought',topics:['География']});
  await button(root,'Назад по карте').onclick();
  assert.equal(root.querySelector('.km-title').textContent,latest.title);
  await button(root,'Сегодня').onclick();
  await button(root,'Тема на карте · География').onclick();
  assert.equal(root.querySelector('.km-title').textContent,'География');
  assert.deepEqual(h.messages,[]);
});

test('Map command, overview, filters, service opt-in, author search and zoom run without writes',async t=>{
  const book=note('Прогулки','book','',{topics:['География'],author:'Татьяна Смирнова'});
  const idea=note('Осень','thought','Увидеть вулкан',{topics:['География']});
  const h=mock(t,[book,idea,parseDoc('Notes/New Words.md','Aurora')]);
  h.plugin.app.vault.getMarkdownFiles=()=>[{path:'Notes/AGENTS.md',basename:'AGENTS'},{path:'Other/AGENTS.md'}];
  await h.commands.map();
  const root=h.leaves[0].view.contentEl;
  assert.equal(root.querySelector('.km-title').textContent,idea.title);
  await button(root,'Вся карта').onclick();
  assert.equal(root.querySelectorAll('.km-point').length,3);
  assert.doesNotMatch(root.textContent,/New Words|AGENTS/);
  await button(root,'Книги · 1').onclick();
  assert.equal(root.querySelectorAll('.km-point').length,1);
  await button(root,'Фильтры').onclick();
  const check=root.querySelector('.km-services input');
  check.checked=true;check.onchange();
  assert.equal(root.querySelectorAll('.km-point').length,5);
  assert.match(root.textContent,/New Words/);
  assert.match(root.textContent,/AGENTS/);
  assert.doesNotMatch(root.textContent,/Aurora/);
  const field=root.querySelector('.km-input');
  field.value='Смирнова';field.oninput();
  await button(root.querySelector('.km-results'),'В центр · Прогулки').onclick();
  assert.equal(root.querySelector('.km-title').textContent,book.title);
  await button(root,'Увеличить').onclick();
  await button(root,'Вписать карту').onclick();
  assert.equal(root.querySelectorAll('.km-leaf').length,1);
  assert.deepEqual(h.calls,[]);assert.deepEqual(h.messages,[]);
});

test('Empty map offers capture and paged overview keeps all records searchable',async t=>{
  const docs=[],h=mock(t,docs);
  await h.commands.map();
  const root=h.leaves[0].view.contentEl;
  await button(root,'Записать мысль').onclick();
  assert.equal(h.calls.at(-1)[1].initial.kind,'thought');
  for(let i=0;i<38;i++)docs.push(note('Этюд '+i,'thought'));
  await h.commands.map();
  await button(root,'Вся карта').onclick();
  assert.equal(root.querySelectorAll('.km-point').length,36);
  await button(root,'Следующая страница').onclick();
  assert.equal(root.querySelectorAll('.km-point').length,2);
  const field=root.querySelector('.km-input');
  field.value='Этюд 18';field.oninput();field.onkeydown({...event,key:'Enter'});
  assert.equal(root.querySelector('.km-title').textContent,'Этюд 18');
  await button(root,'Назад по карте').onclick();
  assert.equal(root.querySelectorAll('.km-point').length,2);
  assert.deepEqual(h.messages,[]);
});
