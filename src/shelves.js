'use strict';
const {two,fold,list,label,kinds,makeNote,isVocabulary}=require('./core');
const {lanes}=require('./tasks');
const statuses={reading:'Читаю',planned:'В планах',done:'Прочитано',none:'Без статуса'};
const img=/\.(jpg|jpeg|webp|png|avif|gif)$/i;
const pathOf=doc=>doc.path.replace(/\.md$/i,'');
const link=doc=>'[['+pathOf(doc)+'|'+doc.title+']]';
const keyOf=doc=>doc.path.replace(/^Notes\//,'');
const brief=doc=>doc.title.replace(/^\d{4}-\d\d-\d\d \d{4} — /,'');
const conflict=()=>new Error('Запись уже изменилась. Откройте её заново.');
const dictionary=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const bounded=(n,max)=>Math.max(0,Math.min(max,Math.round(Number(n)||0)));
const localImage=s=>typeof s==='string'&&img.test(s)&&!s.split('/').some(v=>!v||v.startsWith('.')||/[:\\]/.test(v));

// Opening the library never rewrites an old card or its Kanban board.
function decode(raw){
  try{
    const data=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(dictionary(data)&&Object.values(data).every(dictionary))return data;
  }catch{}
  throw new Error('Проверьте файл meta/book-progress.json. Данные не перезаписаны.');
}
async function readBooks(plugin){
  const {adapter}=plugin.app.vault;
  const path=plugin.base()+'meta/book-progress.json';
  return await adapter.exists(path)?decode(await adapter.read(path)):{};
}
async function saveBook(plugin,book,patch){
  const vault=plugin.app.vault,path=plugin.base()+'meta/book-progress.json';
  const ref=vault.getAbstractFileByPath(book.doc.path);
  if(!ref||ref.path!==book.doc.path)throw conflict();
  const change=raw=>{
    const data=decode(raw),key=keyOf(book.doc);
    if(JSON.stringify(data[key])!==JSON.stringify(book.entry))throw conflict();
    data[key]={...data[key],...patch};
    return JSON.stringify(data,null,2)+'\n';
  };
  const file=vault.getAbstractFileByPath(path);
  if(file)return vault.process(file,change);
  if(await vault.adapter.exists(path))throw conflict();
  return vault.create(path,change('{}'));
}

// A short wikilink only identifies a file when the name is unambiguous in the vault.
function referenceIndex(docs){
  const names=new Map();
  for(const d of docs){
    for(const s of [d.title,...list(d.meta.aliases),pathOf(d),keyOf(d).slice(0,-3)]){
      const key=fold(s);
      names.set(key,!names.has(key)||names.get(key)===d?d:null);
    }
  }
  return ref=>names.get(fold(String(ref).replace(/^\[\[|\]\]$/g,'').split(/[|#]/)[0].replace(/\.md$/i,'')));
}
function legacyStatuses(docs,resolve){
  const result=new Map();
  const board=docs.find(doc=>keyOf(doc)==='home/note/Доска - Книги.md');
  if(!board)return result;
  let lane;
  for(const line of board.body.split('\n')){
    if(/^##\s/.test(line))lane=({прочитать:'planned',прчитать:'planned',читаю:'reading',прочитал:'done',отложил:'none'})[fold(line.slice(2))];
    const m=/^- \[[ xX]\]\s+\[\[([^\]]+)\]\]/.exec(line);
    const doc=m&&resolve(m[1]);
    if(doc&&lane&&Object.hasOwn(statuses,lane))result.set(doc,result.has(doc)&&result.get(doc)!==lane?'none':lane);
  }
  return result;
}
function relatedRefs(doc){
  const {source,subjects,related}=doc.meta;
  const body=(doc.body||'').replace(/^\x60{3}.*?[^]*?^\x60{3}.*$/gm,'');
  return [source,...list(subjects),...list(related),...Array.from(body.matchAll(/\[\[([^\]\n]+)\]\]/g),m=>m[1])].filter(Boolean);
}
function bookAuthor(doc,entry){
  const line=/^[-*]\s*Автор[ы]?:[ \t]*([^\n]*)/im.exec(doc.body)?.[1];
  const author=two(entry?.author??doc.meta.author??line).replace(/^#/,'').replace(/_/g,' ').replace(/\*/g,'');
  return author.startsWith('[[')?label(author):author;
}
function shelfModel(docs,tasks=[],progress={}){
  const resolve=referenceIndex(docs);
  const legacy=legacyStatuses(docs,resolve);
  const adjacent=new Map();
  for(const d of docs){
    if(['task','day','week'].includes(d.meta.kind)||keyOf(d)==='home/note/Доска - Книги.md')continue;
    for(const raw of relatedRefs(d)){
      const other=resolve(raw);
      if(!other||d===other||['task','week','day'].includes(other.meta.kind))continue;
      for(const [a,b] of [[d,other],[other,d]]){
        if(!adjacent.has(a))adjacent.set(a,new Set());
        adjacent.get(a).add(b);
      }
    }
  }
  const books=[],projects=[];
  for(const doc of docs){
    if(!['book','project'].includes(doc.meta.kind))continue;
    const attached=new Set(list(doc.meta.related).map(resolve).filter(Boolean).map(d=>d.path));
    const items=tasks.filter(t=>resolve(t.source)===doc||attached.has(t.path));
    const materials=[...adjacent.get(doc)||[]];
    const common={doc,title:doc.title,materials,items};
    if(doc.meta.kind==='project'){
      const goal=two(doc.meta.goal);
      projects.push({...common,goal,done:doc.meta.status==='done',total:items.length,completed:items.filter(t=>t.stage==='done').length});
      continue;
    }
    const entry=progress[keyOf(doc)];
    const selected=entry?.status||doc.meta.status;
    const status=Object.hasOwn(statuses,selected)?selected:legacy.get(doc)||'none';
    const cover=entry?.cover??doc.meta.cover??'';
    books.push({...common,entry,status,author:bookAuthor(doc,entry),
      progress:status==='done'?100:bounded(entry?.progress??doc.meta.progress,100),
      rating:bounded(entry?.rating??doc.meta.rating,10),cover:localImage(cover)?cover:''});
  }
  const rank=Object.keys(statuses);
  books.sort((a,b)=>rank.indexOf(a.status)-rank.indexOf(b.status)||a.title.localeCompare(b.title,'ru'));
  projects.sort((a,b)=>Number(a.done)-Number(b.done));
  return {books,projects};
}

function node(parent,tag,cls='',text=''){
  const n=parent.ownerDocument.createElement(tag);parent.append(n);
  n.className=cls;n.textContent=text;return n;
}
function action(parent,caption,icon,click,cls=''){
  const b=node(parent,'button','sh-btn '+cls);b.type='button';
  if(icon)require('obsidian').setIcon(node(b,'span','sh-icon'),icon);
  node(b,'span','',caption);
  b.onclick=async()=>{if(b.disabled)return;b.disabled=true;
    try{await click(b)}catch(e){new (require('obsidian').Notice)(e.message)}
    finally{b.disabled=false}
  };
  return b;
}
function field(parent,name,value='',pairs=null){
  const row=node(parent,'label','sh-field');
  node(row,'span','',name);
  const control=node(row,pairs?'select':'input');
  if(pairs)for(const [k,v] of Object.entries(pairs))node(control,'option','',v).value=k;
  else control.type='text';
  control.value=value;return control;
}
function editor(ctx,heading,draw){
  const {Modal}=require('obsidian');
  const modal=new Modal(ctx.plugin.app);
  modal.onOpen=()=>{
    modal.setTitle(heading);
    const root=modal.contentEl;
    root.classList.add('sh-scope','sh-editor');
    const save=draw(root);
    const error=node(root,'div','sh-error');error.setAttribute('role','alert');
    const row=node(root,'div','sh-row sh-end');
    action(row,'Отмена','',()=>modal.close());
    const submit=action(row,'Сохранить','check',async()=>{
      try{await save()}catch(e){error.textContent=e.message;return}
      modal.close();await ctx.refresh();
    },'mod-cta');
    root.onkeydown=e=>{
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click()}
    };
  };
  modal.open();
}
function coverBox(root,ctx,book){
  const frame=node(root,'div','sh-cover');
  frame.dataset.tone=String(Array.from(book.title).reduce((a,c)=>a+c.codePointAt(0),0)%6);
  frame.setAttribute('aria-hidden','true');
  frame.onclick=()=>ctx.open(book.doc);
  node(frame,'div','sh-spine');
  node(frame,'strong','',book.title);
  node(frame,'small','',book.author);
  if(!localImage(book.cover))return;
  const vault=ctx.plugin.app.vault,f=vault.getAbstractFileByPath(book.cover);
  if(f&&f.path===book.cover&&vault.getResourcePath){
    const pic=node(frame,'img');pic.alt='';pic.onerror=()=>pic.remove();pic.src=vault.getResourcePath(f);
  }
}
let serial=0;
function editBook(ctx,book){
  editor(ctx,book.title,root=>{
    const author=field(root,'Автор',book.author);
    const grid=node(root,'div','sh-pair');
    const status=field(grid,'Статус',book.status,statuses);
    const rating=field(grid,'Моя оценка',book.rating,Object.fromEntries(Array.from({length:11},(_,n)=>[n,n?n+' / 10':'Без оценки'])));
    const pct=field(root,'Прочитано, %',book.progress);
    pct.type='range';pct.min='0';pct.max='100';
    const mark=()=>{pct.previousSibling.textContent='Прочитано · '+pct.value+'%'};
    pct.oninput=()=>{status.value=+pct.value===100?'done':'reading';mark()};
    status.onchange=()=>{if(status.value==='done')pct.value=100;else if(status.value!=='reading'||+pct.value===100)pct.value=0;mark()};
    mark();
    const cover=field(root,'Обложка из хранилища',book.cover);
    cover.placeholder='Путь к изображению или пустое поле';
    const choices=node(root,'datalist');choices.id='sh-cover-'+(++serial);
    cover.setAttribute('list',choices.id);
    for(const f of ctx.plugin.app.vault.getFiles?.()||[])if(localImage(f.path))node(choices,'option').value=f.path;
    return async()=>{
      const file=cover.value.trim();
      if(file&&file!==book.cover&&(!localImage(file)||!ctx.plugin.app.vault.getAbstractFileByPath(file)))throw Error('Выберите изображение в хранилище.');
      const by=two(author.value);
      await saveBook(ctx.plugin,book,{...(by!==book.author?{author:by}:{}),progress:+pct.value,status:status.value,rating:+rating.value,cover:file});
    };
  });
}

function connected(root,ctx,item,book){
  const source=link(item.doc),topics=list(item.doc.meta.topics).map(label);
  const links=node(root,'details','sh-links');
  node(links,'summary','',book?'Цитаты, мысли и дела · '+(item.materials.length+item.items.length):
    'Материалы и задачи · '+(item.materials.length+item.items.length));
  const controls=node(links,'div','sh-row');
  if(book)action(controls,'Цитата','quote',()=>ctx.write({kind:'quote',source,topics}));
  const attrs=book?{source}:{subjects:[source]};
  action(controls,'Мысль','feather',()=>ctx.write({kind:'thought',topics,...attrs}));
  if(book)action(controls,'Мой вывод','message-square',()=>ctx.write({kind:'assessment',source,topics}));
  action(controls,book?'Применить':'Задача','circle-plus',()=>ctx.task({source,topics}));
  const content=node(links,'div','sh-list');
  for(const task of item.items){
    action(content,task.title,task.stage==='done'?'circle-check':'circle',()=>ctx.open({path:task.path,title:task.title}),'sh-note')
      .title=lanes[task.stage];
  }
  for(const doc of item.materials){
    const type=kinds[doc.meta.kind]||({article:'Статья'})[doc.meta.kind]||'Заметка';
    action(content,type+' · '+brief(doc),'file-text',()=>ctx.open(doc),'sh-note');
  }
  action(links,'Найти материалы','search',()=>ctx.find(item.title));
}
function tile(parent,item,ctx,book){
  const card=node(parent,'div','sh-card');
  const top=node(card,'div','sh-top');
  if(book)coverBox(top,ctx,item);
  const desc=node(top,'div','sh-desc');
  const label=node(desc,'div','sh-row sh-dim');
  const status=book?item.status:item.done?'done':'reading';
  label.dataset.status=status;
  node(label,'span','sh-badge',book?statuses[status]:item.done?'Завершён':'В работе');
  if(book&&item.rating)node(label,'span','sh-value','★ '+item.rating+'/10');
  action(desc,item.title,'',()=>ctx.open(item.doc),'sh-title');
  if(book&&item.author)node(desc,'div','sh-dim',item.author);
  if(!book)node(desc,'div','sh-goal',item.goal||'Уточните цель в настройках проекта');
  const total=book?100:item.total,num=book?item.progress:item.completed;
  if(book?['reading','done'].includes(status):total>0){
    const row=node(desc,'div','sh-row sh-dim');
    const bar=node(row,'progress');bar.max=total;bar.value=num;
    bar.setAttribute('aria-label',book?'Прочитано':'Выполнено задач');
    node(row,'small','',book?num+'%':num+' из '+total);
  }
  action(desc,book?'Чтение и оценка':'Цель и материалы','sliders-horizontal',
    ()=>book?editBook(ctx,item):editProject(ctx,item),'sh-edit');
  if(!book)action(desc,'Задача','plus',()=>ctx.task({source:link(item.doc),topics:list(item.doc.meta.topics)}));
  connected(card,ctx,item,book);
}
async function renderShelf(root,mode,ctx){
  const model=shelfModel(ctx.docs,ctx.tasks,ctx.bookProgress??await readBooks(ctx.plugin));
  const books=mode==='books',items=model[mode];
  const body=node(root,'div','sh-scope');
  if(books&&ctx.bookError)node(body,'div','sh-error',ctx.bookError);
  const head=node(body,'div','sh-row sh-head');
  const query=node(head,'input');query.type='search';query.placeholder=books?'Название, автор или тема':'Название проекта или цель';
  query.setAttribute('aria-label',query.placeholder);
  const statusesHere=books?statuses:{active:'В работе',done:'Завершённые'};
  const select=node(head,'select');select.setAttribute('aria-label','Статус');
  node(select,'option','',books?'Все книги':'Все проекты').value='';
  for(const [key,caption] of Object.entries(statusesHere))node(select,'option','',caption).value=key;
  action(head,books?'Новая книга':'Новый проект','plus',()=>books?ctx.write({kind:'book'}):editProject(ctx),'mod-cta');
  const grid=node(body,'div','sh-grid');
  function paint(){
    const needle=fold(query.value),filter=select.value;
    grid.replaceChildren();
    for(const item of items){
      if(filter&&filter!==(books?item.status:item.done?'done':'active'))continue;
      if(!fold([item.title,item.author,item.goal,...list(item.doc.meta.topics)].join(' ')).includes(needle))continue;
      tile(grid,item,ctx,books);
    }
    if(!grid.childElementCount){
      const empty=node(grid,'div','sh-empty');
      node(empty,'strong','',items.length?'Совпадений нет':books?'Первая книга':'Чего хочется достичь?');
      node(empty,'div','sh-dim',items.length?'Измените запрос или статус.':books?'Сохраните название, затем добавляйте цитаты и свои выводы.':
        'Например, изучить историю Рима. Объедините заметки, книги и задачи вокруг одной цели.');
      if(items.length)action(empty,'Сбросить фильтры','rotate-ccw',()=>{select.value=query.value='';paint()});
      else action(empty,books?'Добавить книгу':'Создать проект','plus',()=>books?ctx.write({kind:'book'}):editProject(ctx));
    }
  }
  query.oninput=select.onchange=paint;paint();
}

function newProject(title,goal,status,related,base){
  const note=makeNote({kind:'project',title,related},new Date(),base);
  const details=['status: '+status,goal?'goal: '+JSON.stringify(goal):''].filter(Boolean).join('\n');
  note.content=note.content.replace(/^---\n/,()=>'---\n'+details+'\n');
  return note;
}
async function updateProject(plugin,project,{goal,status,related}){
  const doc=project.doc,ref=plugin.app.vault.getAbstractFileByPath(doc.path);
  if(!ref||ref.path!==doc.path)throw conflict();
  await plugin.app.fileManager.processFrontMatter(ref,fm=>{
    if(ref.path!==doc.path||fm.kind!=='project'||two(fm.goal)!==project.goal||two(doc.meta.status)!==two(fm.status)||
       JSON.stringify(list(fm.related))!==JSON.stringify(list(doc.meta.related)))throw conflict();
    if(goal!==project.goal)fm.goal=goal;
    if((status==='done')!==project.done)fm.status=status;
    if(JSON.stringify(related)!==JSON.stringify(list(doc.meta.related)))fm.related=related;
  });
}
function editProject(ctx,project=null){
  editor(ctx,project?project.title:'Новый проект',root=>{
    const title=project?null:field(root,'Название');
    const goal=field(root,'Какой результат хочется получить?',project?.goal||'');
    const status=field(root,'Состояние',project?.done?'done':'active',{active:'В работе',done:'Завершён'});
    const filter=field(root,'Материалы и задачи');
    filter.placeholder='Поиск по названию';
    const selected=new Set(list(project?.doc.meta.related));
    const resolve=referenceIndex(ctx.docs);
    const names=new Map([...selected].map(ref=>[resolve(ref),ref]));
    const count=node(root,'span','sh-dim');
    const box=node(root,'div','sh-options');
    const candidates=ctx.docs.filter(d=>d.path!==project?.doc.path&&!['day','week'].includes(d.meta.kind)&&
      keyOf(d)!=='home/note/Доска - Книги.md'&&!isVocabulary(d));
    const taskNames=new Map(ctx.tasks.map(t=>[t.path,t.title]));
    const update=()=>{count.textContent='Выбрано · '+selected.size};
    filter.oninput=()=>{
      box.replaceChildren();update();
      const needle=fold(filter.value);
      const rows=candidates.filter(d=>fold([d.title,...list(d.meta.aliases),taskNames.get(d.path)].join(' ')).includes(needle))
        .sort((a,b)=>Number(selected.has(names.get(b)||link(b)))-Number(selected.has(names.get(a)||link(a))));
      for(const doc of rows.slice(0,100)){
        const ref=names.get(doc)||link(doc);
        const row=node(box,'label','sh-row');
        const input=node(row,'input');input.type='checkbox';input.checked=selected.has(ref);
        input.onchange=()=>{if(input.checked)selected.add(ref);else selected.delete(ref);update()};
        node(row,'span','',taskNames.get(doc.path)||brief(doc)).title=doc.path;
        node(row,'small','sh-dim',kinds[doc.meta.kind]||({task:'Задача',article:'Статья'})[doc.meta.kind]||'Заметка');
      }
      if(!rows.length)node(box,'div','sh-dim',needle?'Совпадений нет':'Материалы можно добавить позже');
      if(rows.length>100)node(box,'div','sh-dim','Уточните запрос, чтобы найти остальные материалы.');
    };
    filter.oninput();
    return async()=>{
      const data={goal:two(goal.value),status:status.value,related:[...selected]};
      if(project)return updateProject(ctx.plugin,project,data);
      const note=newProject(two(title.value),data.goal,data.status,data.related,ctx.plugin.base().replace(/\/$/,''));
      const docs=await ctx.plugin.read();
      if(docs.some(d=>[d.title,...list(d.meta.aliases)].some(s=>fold(s)===fold(title.value))))throw Error('Такое название уже есть. Уточните его.');
      await ctx.plugin.put(note,false);
    };
  });
}
async function renameBook(plugin,from,to){
  const root=plugin.base(),vault=plugin.app.vault;
  if(!from||!to||from===to||![from,to].every(p=>p.startsWith(root+'home/')&&p.endsWith('.md')))return;
  const file=vault.getAbstractFileByPath(root+'meta/book-progress.json');
  if(!file)return;
  const before=from.slice(root.length),after=to.slice(root.length);
  if(!Object.hasOwn(await readBooks(plugin),before))return;
  await vault.process(file,raw=>{
    const data=decode(raw);
    if(!Object.hasOwn(data,before))return raw;
    if(Object.hasOwn(data,after))throw Error('Для обоих имён уже есть прогресс. Проверьте meta/book-progress.json.');
    data[after]=data[before];delete data[before];
    return JSON.stringify(data,null,2)+'\n';
  });
}
module.exports={shelfModel,renderShelf,readBooks,bookAuthor,editBook,editProject,saveBook,newProject,updateProject,renameBook};
