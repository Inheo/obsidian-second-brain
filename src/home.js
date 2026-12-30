'use strict';
const {ItemView,MarkdownRenderChild,Modal,Notice,setIcon}=require('obsidian');
const {iso,two,kinds,list,label,unique,makeNote,baseTopics,fold,quickKinds,isVocabulary}=require('./core');
const {wordSet,dueWords}=require('./words');
const {agenda,TaskEditor}=require('./board');
const {connections,enrich,topics:noteTopics}=require('./connections');
const {renderMap}=require('./map-view');
const {topicId,cleanTitle:title}=require('./map-model');
const {shelfModel,readBooks,renderShelf,editBook,editProject,renameBook}=require('./shelves');
const {renderRecall,renderWeek,showHistory,weekModel,notebook,originTitle}=require('./recall');
const {loadResearch,insights}=require('./research');
const {prepare,locate}=require('./storage');
const VIEW='inheo-home';
const pages={home:['Сегодня','sun'],ideas:['Мысли','lightbulb'],map:['Карта','network'],books:['Книги','book-open'],projects:['Проекты','target'],research:['Статьи','notebook-pen'],week:['Неделя','calendar-range']};
const kind=d=>kinds[d.meta.kind]||({article:'Статья',task:'Задача'})[d.meta.kind]||'Конспект';
function node(parent,tag,cls='',text){
  const n=parent.ownerDocument.createElement(tag);n.className=cls;
  if(text!=null)n.textContent=text;parent.append(n);return n;
}
function icon(parent,name){
  const i=node(parent,'span','hm-icon');i.setAttribute('aria-hidden','true');setIcon(i,name);return i;
}
const fail=e=>new Notice('Второй мозг · '+e.message,6500);
const run=fn=>Promise.resolve().then(fn).catch(fail);
function button(parent,text,svg,action,cls='',hint=''){
  const b=node(parent,'button','hm-btn '+cls);b.type='button';
  if(svg)icon(b,svg);
  if(text)node(b,'span','',text);
  if(hint)b.setAttribute('aria-label',hint);
  b.onclick=()=>run(action);
  return b;
}
function card(root,name,svg,action,actionLabel){
  const box=node(root,'section','hm-card');
  const head=node(box,'div','hm-row hm-head');
  icon(head,svg);node(head,'h3','hm-label',name);
  if(action)button(head,actionLabel||'','arrow-up-right',action,'hm-end hm-link',actionLabel?'':'Открыть · '+name);
  return box;
}
function link(doc){return '[['+doc.path.slice(0,-3)+'|'+title(doc)+']]'}
function docRow(parent,doc,reason,ctx,withLinks=true){
  const row=node(parent,'div','hm-row hm-doc');
  const open=button(row,title(doc),'',()=>ctx.open(doc),'hm-text');
  if(reason)node(open,'small','',reason);
  if(withLinks)button(row,'','git-fork',()=>ctx.showConnections(doc),'hm-link','Связи · '+title(doc));
  return row;
}
function info(parent,text){return node(parent,'div','hm-info',text)}
function sectionError(root,err){root.replaceChildren();info(root,err.message)}

function welcome(session){
  const {root,service:{plugin}}=session;
  const vault=plugin.app.vault;
  root.replaceChildren();
  const page=node(root,'div','hm-page hm-welcome');
  node(page,'h1','hm-title','Второй мозг');
  node(page,'p','hm-info','Заметки, книги и задачи хранятся в файлах на этом устройстве.');
  const existing=card(page,'Уже есть записи','folder-sync');
  if(plugin.sync)button(existing,'Подключить GitHub','github',plugin.sync.open,'hm-accent');
  info(existing,'Дождитесь загрузки папки Notes на это устройство. Можно также открыть хранилище с папками home и meta/template в корне.');
  const status=node(existing,'div','hm-info');
  status.setAttribute('role','status');
  if(vault.getAbstractFileByPath('Notes'))status.textContent='Папка Notes найдена. Проверьте, все ли файлы загрузились.';
  button(existing,'Проверить снова','refresh-cw',async()=>{
    if(locate(vault)!==null)return session.refresh();
    status.textContent='Пока нет данных. Проверьте синхронизацию и путь к папке Notes.';
  },'hm-accent');
  if(vault.getAbstractFileByPath('Notes'))return;
  const fresh=card(page,'Начать с нуля','folder-plus');
  info(fresh,'Будет создана новая папка Notes в этом хранилище. Если вы переносите записи с другого устройства, сначала завершите синхронизацию.');
  const create=button(fresh,'Создать папку Notes','plus',async()=>{
    if(create.disabled)return;
    create.disabled=true;
    try{await prepare(vault);await session.refresh()}
    catch(e){await session.refresh();throw e}
    finally{create.disabled=false}
  },'hm-link');
}

class Links extends Modal {
  constructor(ctx,doc){super(ctx.plugin.app);this.ctx=ctx;this.originNote=doc}
  onOpen(){
    const {ctx,originNote:doc}=this,root=this.contentEl;
    this.modalEl.classList.add('hm-modal');
    root.classList.add('hm-root','hm-links');
    this.setTitle('Связи');
    const go=fn=>()=>{this.close();return fn()};
    button(root,title(doc),'file-text',go(()=>ctx.open(doc)),'hm-origin');
    const hits=ctx.related(doc,12);
    const topics=noteTopics(doc);
    if(topics.length){
      const tags=node(root,'div','hm-row hm-tags');
      for(const s of topics)button(tags,s,'hash',go(()=>ctx.go('map',topicId(s))),'hm-pill');
    }
    if(!hits.length)info(root,'Других связанных записей пока нет.');
    button(root,'Показать на карте','network',go(()=>ctx.go('map',doc.path)),'hm-link');
    for(const hit of hits)docRow(root,hit.doc,hit.reason,{...ctx,open:d=>go(()=>ctx.open(d))()},false);
    const foot=node(root,'div','hm-row hm-foot');
    button(foot,'Моя мысль','feather',go(()=>ctx.write({kind:'thought',source:link(doc)})),'hm-accent');
    button(foot,'История мнений','history',go(()=>showHistory(doc,ctx)));
    button(foot,'В подборку','search',go(()=>ctx.find(doc.title)));
  }
  onClose(){this.contentEl.replaceChildren()}
}
function saveIdea(plugin,docs,input){
  const linked=enrich(docs,input);
  const note=makeNote(linked,new Date(),plugin.base().replace(/\/$/,''));
  return plugin.put(note,true);
}
function composer(root,ctx,session){
  const box=node(root,'div','hm-capture');
  const form=node(box,'form','hm-row hm-entry');
  icon(form,'feather');
  const input=node(form,'input');input.type='text';input.placeholder='Что запомнить?';
  input.autocomplete='off';input.setAttribute('aria-label','Быстрая мысль');
  const more=button(form,'','sliders-horizontal',()=>ctx.write({kind:'thought',text:input.value}),'hm-link','Темы, источник и вид записи');
  const save=button(form,'Записать','corner-down-left',()=>{},'hm-accent','Записать мысль');
  save.onclick=null;save.type='submit';
  const hints=node(box,'div','hm-auto');hints.hidden=true;
  const preview=()=>{
    if(!two(input.value)){hints.hidden=true;return}
    const auto=enrich(ctx.docs,{kind:'thought',text:input.value});
    const names=unique([...list(auto.related).map(label),...list(auto.topics)]);
    hints.hidden=!names.length;
    hints.textContent=names.length?'Связи при сохранении · '+names.slice(0,5).join(' · '):'';
  };
  input.value=session.draft||'';
  input.oninput=()=>{
    session.draft=input.value;
    clearTimeout(session.timer);
    session.timer=setTimeout(preview,170);
  };
  if(input.value)preview();
  const bar=node(box,'div','hm-row hm-bar');
  button(bar,'Запись','plus',()=>ctx.write(input.value?{kind:'thought',text:input.value}:null),'hm-link','Быстрая запись');
  button(bar,'Задача','square-check',()=>ctx.task({}),'hm-link');
  button(bar,'День','calendar-days',()=>ctx.journal('day'),'hm-link');
  button(bar,'Подборка','library-big',()=>ctx.find(''),'hm-link');
  button(bar,'Слово','languages',()=>ctx.launch('add-word'),'hm-link');
  form.onsubmit=async e=>{
    e.preventDefault();
    const text=input.value.trim();if(save.disabled)return;
    if(!text){input.focus();return}
    save.disabled=input.disabled=more.disabled=true;
    try{
      const f=await saveIdea(ctx.plugin,ctx.docs,{kind:'thought',text});
      session.draft=input.value='';
      session.justSaved=f.path;
      new Notice('Сохранено на вкладке «Мысли»',3000);await ctx.refresh();
    }catch(err){fail(err)}
    finally{save.disabled=input.disabled=more.disabled=false}
  };
}
function todayTasks(root,ctx){
  const box=card(root,'Мои задачи','square-check',()=>ctx.plugin.board.open(),'Канбан');
  const rows=agenda(ctx.tasks,undefined,undefined,true);
  const active=ctx.tasks.filter(t=>t.stage!=='done');
  const shown=rows.length?rows:active.slice(0,2);
  if(!shown.length)info(box,'На сегодня всё свободно.');
  for(const t of shown.slice(0,4)){
    const row=node(box,'div','hm-row hm-job');
    const done=button(row,'','circle',async()=>{
      if(done.disabled)return;
      done.disabled=true;
      try{await ctx.plugin.board.store.update(t,{stage:'done'});await ctx.refresh()}
      finally{done.disabled=false}
    },'hm-link','Завершить · '+t.title);
    button(row,t.title,'',()=>new TaskEditor(ctx.plugin.board,{task:t}).open(),'hm-text');
    const late=t.due&&t.due<iso(new Date());
    node(row,'small',late?'hm-danger':'',late?'Просрочено':t.due===iso(new Date())?'Сегодня':t.due||({doing:'В работе',todo:'В планах',inbox:'Входящие'})[t.stage]);
  }
  const foot=node(box,'div','hm-row');
  button(foot,'На сегодня','plus',()=>ctx.task({due:iso(new Date())}),'hm-link');
  if(active.length)button(foot,'Открыто · '+active.length,'',()=>ctx.plugin.board.open(),'hm-end hm-link');
}
function bookCard(root,ctx,books){
  const current=books.find(b=>b.status==='reading');
  const book=current||books.find(b=>b.status==='planned')||books.find(b=>b.status!=='done')||books[0];
  const box=card(root,current?'Сейчас читаю':'На книжной полке','book-open',()=>ctx.go('books'),'Все книги');
  if(!book){button(box,'Добавить книгу','plus',()=>ctx.write({kind:'book'}));return}
  const group=node(box,'div','hm-row hm-book');
  const cover=button(group,'','',()=>ctx.open(book.doc),'hm-cover','Открыть книгу');
  const file=book.cover&&ctx.plugin.app.vault.getAbstractFileByPath(book.cover);
  if(file&&/\.(jpe?g|png|webp|gif|avif)$/i.test(file.path)){
    const img=node(cover,'img');img.src=ctx.plugin.app.vault.getResourcePath(file);img.alt=book.title;
  }else{
    node(cover,'span','',book.title);
    icon(cover,'book-open');
  }
  const details=node(group,'div','hm-grow');
  button(details,book.title,'',()=>ctx.open(book.doc),'hm-book-title');
  if(book.author)info(details,book.author);
  if(current&&book.progress>0){
    const row=node(details,'div','hm-row hm-small');
    const meter=node(row,'progress');meter.value=book.progress;meter.max=100;
    node(row,'span','',book.progress+'%');
  }
  const actions=node(details,'div','hm-row hm-small');
  button(actions,current?'Прогресс':'Карточка','pencil',()=>editBook(ctx,book),'hm-link');
  button(actions,'Связи','git-fork',()=>ctx.showConnections(book.doc),'hm-link');
}
function wordCard(root,ctx){
  const words=wordSet(ctx.docs),n=dueWords(words,ctx.progress,new Date(),Number.MAX_SAFE_INTEGER).length;
  const box=card(root,'Слова','languages',()=>ctx.launch('add-word'),'Добавить');
  const row=node(box,'div','hm-row hm-word');
  if(ctx.wordError){info(row,ctx.wordError);return}
  const next=Object.values(ctx.progress||{}).map(p=>p?.due).filter(x=>/^\d{4}-\d\d-\d\d$/.test(x)).sort()[0];
  if(n){
    node(row,'strong','hm-number',n);
    info(row,'к повторению');
  }else if(words.length&&next){
    icon(row,'circle-check');
    info(row,'Следующее повторение · '+new Date(next+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long'}));
  }else info(row,'Добавьте первое слово');
  button(row,n?'Повторить':'Словарь','',()=>ctx.launch('words'),'hm-link hm-end hm-pill');
}
function projectCard(root,ctx,projects){
  const active=projects.filter(p=>!p.done);
  const box=card(root,'Проекты и цели','target',()=>ctx.go('projects'),'Все');
  for(const p of active.slice(0,3)){
    const row=docRow(box,p.doc,p.goal,ctx,false);
    node(row,'small','',p.completed+' / '+p.total);
  }
  if(!active.length)button(box,'Создать проект','plus',()=>editProject(ctx),'hm-link');
}
function readingDesk(root,ctx){
  const articles=ctx.docs.filter(d=>d.meta.kind==='article'&&!['готово','опубликовано','done'].includes(two(d.meta.status).toLowerCase()));
  const box=card(root,'Статьи','notebook-pen',()=>ctx.go('research'),'Подборки');
  for(const r of ctx.sets.slice(0,2))button(box,r.title,'folder',()=>ctx.launch('find',{collection:r}),'hm-text');
  for(const d of articles.slice(0,2))docRow(box,d,'Черновик',ctx);
  if(!articles.length&&!ctx.sets.length)button(box,'Собрать материалы','plus',()=>ctx.find(''),'hm-link');
}

function ideas(root,ctx,session){
  const groups=notebook(ctx.docs);
  const tabs={thought:'Мои мысли',assessment:'Оценки',quote:'Цитаты',fragments:'Фрагменты'};
  const current=session.ideaGroup||'thought';
  const items=groups[current];
  const bar=node(root,'div','hm-row hm-toolbar');
  node(bar,'h2','hm-sub','Мысли и источники');
  if(current!=='fragments'){
    const caption={thought:'Записать мысль',assessment:'Дать оценку',quote:'Добавить цитату'}[current];
    button(bar,caption,'plus',()=>ctx.write({kind:current}),'hm-accent hm-end');
  }
  const tabsRow=node(root,'div','hm-row hm-switch');
  for(const [key,caption] of Object.entries(tabs)){
    const b=button(tabsRow,caption+' · '+groups[key].length,'',()=>ctx.go('ideas',key),'hm-link',caption);
    b.setAttribute('aria-pressed',String(key===current));
  }
  const details=node(root,'div','hm-idea-help');
  if(current==='fragments'){
    info(details,'Здесь собраны отрывки, которые появляются на главной из книг, источников и старых конспектов. Нажмите на текст, чтобы открыть оригинал.');
  }else{
    const intro={thought:'Сюда попадают мысли из строки «Что запомнить?» и ваши дополнения.',
      assessment:'Здесь хранятся ваши оценки и ответы на прошлые записи.',
      quote:'Здесь хранятся только записи, сохранённые как цитаты.'};
    info(details,intro[current]);
    node(details,'code','hm-path',ctx.plugin.base()+'home/ideas/');
  }
  if(!items.length){
    const empty=card(root,'Пока нет записей','file-text');
    if(current==='thought'&&groups.fragments.length){
      info(empty,'Текст из книги или конспекта на главной можно найти в «Фрагментах». Добавьте к нему свою мысль, и она появится здесь.');
      button(empty,'Посмотреть фрагменты','book-open',()=>ctx.go('ideas','fragments'),'hm-link');
    }else if(current==='fragments')info(empty,'Здесь появятся отрывки из сохранённых конспектов и карточек книг с описанием.');
    else info(empty,'Чтобы добавить первую запись, нажмите кнопку с плюсом.');
    return;
  }
  const input=node(root,'input','hm-idea-search');
  input.type='search';input.placeholder='Поиск по тексту, теме или источнику';
  input.setAttribute('aria-label',input.placeholder);
  input.value=session.ideaQuery||'';
  const listEl=node(root,'div','hm-ideas');
  const draw=()=>{
    const query=fold(input.value);
    const matches=items.filter(({doc,text})=>!query||fold([doc.title,text,...list(doc.meta.topics),...list(doc.meta.subjects),doc.meta.source].join(' ')).includes(query));
    listEl.replaceChildren();
    if(!matches.length)info(listEl,'Совпадений нет. Попробуйте другое слово.');
    const limit=session.ideaLimit||20;
    for(const {doc,text,date} of matches.slice(0,limit)){
      const box=node(listEl,'article','hm-card hm-idea');
      const meta=node(box,'div','hm-row hm-idea-meta');
      const when=date&&new Date(date+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
      const line=[current==='fragments'?originTitle(doc):when,...list(doc.meta.topics).map(label)].filter(Boolean);
      if(line.length)info(meta,line.join(' · '));
      button(meta,'На карте','network',()=>ctx.go('map',doc.path),'hm-link hm-end');
      button(meta,'Связи','git-fork',()=>ctx.showConnections(doc),'hm-link');
      const caption=title(doc);
      if(current==='fragments'||(text&&!fold(text).startsWith(fold(caption))))node(box,'strong','hm-idea-name',caption);
      button(box,text||caption,'',()=>ctx.open(doc),'hm-idea-text','Открыть · '+caption);
      if(doc.meta.source)info(box,'Источник · '+label(doc.meta.source));
      const file=button(box,doc.path,'file-text',()=>ctx.open(doc),'hm-link hm-path');
      file.title='Открыть исходный файл';
      if(current==='fragments'||current==='quote'){
        button(box,'Добавить свою мысль','feather',()=>ctx.write({kind:'thought',source:link(doc),topics:list(doc.meta.topics).map(label)}),'hm-link');
      }
    }
    if(matches.length>limit)button(listEl,'Показать ещё','chevron-down',()=>{session.ideaLimit=limit+20;draw()},'hm-link');
  };
  input.oninput=()=>{session.ideaQuery=input.value;session.ideaLimit=20;draw()};
  draw();
}
function research(root,ctx){
  const bar=node(root,'div','hm-row hm-toolbar');
  node(bar,'h2','hm-sub','Подборки и статьи');
  button(bar,'Новая подборка','plus',()=>ctx.launch('find',{fresh:true}),'hm-accent hm-end');
  info(root,'Подборка хранит выбранные записи. Нажмите «Подготовить статью», чтобы собрать из них отдельный черновик со ссылками.');
  if(ctx.researchError)info(root,ctx.researchError);
  const items=node(root,'div','hm-cards');
  for(const set of ctx.sets){
    const {picks,added,hints,own,sources}=insights(ctx.docs,set);
    const box=card(items,set.title,'folder',()=>ctx.launch('find',{collection:set}),'Открыть');
    if(set.question&&set.question!==set.title)node(box,'div','hm-question',set.question);
    info(box,'Материалов · '+picks.length+'   /   Свои мысли · '+own.length+'   /   Источники · '+sources.length);
    if(added.length){
      node(box,'strong','hm-new','Новое по теме · '+added.length);
      for(const h of added.slice(0,3))docRow(box,h.doc,h.reason,ctx);
    }
    for(const text of hints.slice(0,2))info(box,text);
    if(own.length>=2){
      const diff=node(box,'details','hm-compare');node(diff,'summary','','Сопоставить оценки');
      for(const d of own.slice().sort((a,b)=>two(a.meta.created).localeCompare(two(b.meta.created)))){
        docRow(diff,d,d.meta.created,ctx);
        info(diff,two(d.body.replace(/\[\[(?:Notes\/)?daily\/[^\]]+\]\]/g,'')).slice(0,260));
      }
    }
  }
  if(!ctx.sets.length){
    const box=card(items,'Ваш первый вопрос','help-circle');
    info(box,'Откройте подборку, найдите тему и выберите материалы. Сохраните вопрос, чтобы видеть новые записи по нему.');
    button(box,'Подобрать материалы','search',()=>ctx.find(''),'hm-link');
  }
  const box=card(items,'Статьи','file-text');
  const drafts=ctx.docs.filter(d=>d.meta.kind==='article');
  for(const d of drafts)docRow(box,d,[d.meta.status,d.meta.created].filter(Boolean).join(' · '),ctx);
  if(!drafts.length)info(box,'Созданные из подборок черновики появятся здесь.');
}
function latest(root,ctx){
  const box=card(root,'Последние мысли','lightbulb',()=>ctx.go('ideas','thought'),'Все мысли');
  box.classList.add('hm-latest');
  const recent=notebook(ctx.docs).thought.slice(0,5);
  if(!recent.length){
    info(box,'Запишите мысль в поле выше. Здесь будут пять последних мыслей.');
    return;
  }
  for(const [i,{doc,text,date}] of recent.entries()){
    const item=node(box,'article','hm-latest-row');
    const row=node(item,'div','hm-row');
    const when=date===iso(new Date())?'Сегодня':date?new Date(date+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):'';
    const time=doc.title.match(/^\d{4}-\d\d-\d\d (\d\d)(\d\d) [—–-]/);
    if(when)node(row,'span','hm-info',when+(time?', '+time[1]+':'+time[2]:''));
    button(row,'На карте','network',()=>ctx.go('map',doc.path),'hm-link hm-end','На карте · '+title(doc));
    const link=button(item,title(doc),'',()=>ctx.open(doc),'hm-text hm-latest-title','Открыть · '+title(doc));
    if(!i&&text&&!fold(text).startsWith(fold(title(doc))))node(link,'small','',text.slice(0,260));
    if(!i){
      const topics=noteTopics(doc);
      if(topics.length){
        const tags=node(item,'div','hm-row hm-tags');
        for(const t of topics.slice(0,4))button(tags,t,'hash',()=>ctx.go('map',topicId(t)),'hm-pill','Тема на карте · '+t);
      }
    }
  }
}
function today(root,ctx,session){
  const {books,projects}=shelfModel(ctx.docs,ctx.tasks,ctx.bookProgress);
  composer(root,ctx,session);
  const now=new Date();
  if(now.getDay()===0){
    const data=weekModel(ctx,now);
    const bar=node(root,'aside','hm-row hm-sunday');
    icon(bar,'calendar-range');
    node(bar,'strong','','Итоги недели');
    info(bar,'Записей · '+data.notes.length+'   /   Завершено дел · '+data.done.length+'   /   Повторений · '+data.reviews);
    button(bar,'Посмотреть','arrow-right',()=>ctx.go('week'),'hm-link hm-end');
  }
  const grid=node(root,'div','hm-grid');
  const left=node(grid,'div','hm-col'),right=node(grid,'div','hm-col');
  latest(left,ctx);
  todayTasks(left,ctx);
  bookCard(left,ctx,books);
  const focus=ctx.docs.find(d=>d.path===session.justSaved)||ctx.docs.find(d=>quickKinds.includes(d.meta.kind))
    ||books.find(b=>b.status==='reading'&&b.materials.length)?.doc
    ||books.slice().sort((a,b)=>b.materials.length-a.materials.length).find(b=>b.materials.length)?.doc
    ||books.find(b=>ctx.related(b.doc,1).length)?.doc;
  if(focus&&!quickKinds.includes(focus.meta.kind)){
    const hits=ctx.related(focus,3);
    const box=card(left,'Связи','git-fork',()=>ctx.showConnections(focus),'Открыть');
    button(box,title(focus),'file-text',()=>ctx.open(focus),'hm-origin');
    for(const h of hits)docRow(box,h.doc,h.reason,ctx,false);
    if(!hits.length)info(box,'Похожие записи появятся при совпадении имён, ссылок или тем.');
  }
  const recall=node(right,'div','hm-recall');
  try{renderRecall(recall,ctx)}catch(e){sectionError(recall,e)}
  wordCard(right,ctx);
  projectCard(right,ctx,projects);
  readingDesk(right,ctx);
  const materials=ctx.docs.filter(d=>/(^|\/)home\//.test(d.path)&&!isVocabulary(d)&&!quickKinds.includes(d.meta.kind)&&!/^Доска - /.test(d.title)).slice(0,5);
  if(materials.length){
    const recent=card(left,'Недавние материалы','history',()=>ctx.find(''),'Поиск');
    for(const d of materials)docRow(recent,d,kind(d),ctx);
  }
  if(ctx.bookError)info(left,ctx.bookError);
  const topics=unique([...ctx.docs.filter(d=>!isVocabulary(d)).flatMap(noteTopics),...baseTopics]);
  const tags=node(root,'div','hm-row hm-tags');node(tags,'span','','Темы');
  for(const t of topics.filter(t=>t.length<31).slice(0,11))button(tags,t,'',()=>ctx.find('#'+t),'hm-pill');
}
async function context(plugin,session){
  const errors={};
  const guard=(p,k,fallback)=>p.catch(e=>{errors[k]=e.message;return fallback});
  const [docs,tasks,progress,bookProgress,sets]=await Promise.all([plugin.read(),plugin.board.store.list(),
    guard(plugin.wordProgress(),'wordError',{}),guard(readBooks(plugin),'bookError',{}),guard(loadResearch(plugin),'researchError',[])]);
  const ctx={plugin,docs,tasks,progress,bookProgress,sets,...errors,
    refresh:()=>session.refresh(),go:(key,group)=>session.go(key,group),launch:plugin.launch,
    open:doc=>run(()=>{
      const f=plugin.app.vault.getAbstractFileByPath(doc.path);
      if(!f)throw Error('Запись перемещена. Обновите главную.');
      return plugin.open(f,true);
    }),
    write:initial=>plugin.launch('write',initial?{initial,onSaved:(file,savedKind)=>{
      if(initial.text&&initial.text===session.draft)session.draft='';
      if(file)session.justSaved=file.path;
      if(session.mode==='map'&&file)return session.go('map',file.path);
      if(session.mode==='ideas'&&quickKinds.includes(savedKind))return session.go('ideas',savedKind);
      session.refresh();
    }}:''),
    task:defaults=>plugin.board.edit(defaults),journal:type=>plugin.openJournal(type,true),
    find:query=>plugin.launch('find',query||''),related:(doc,n)=>connections(docs,doc,n),
    showConnections:doc=>new Links(ctx,doc).open()};
  return ctx;
}
function header(root,ctx,session){
  const top=node(root,'div','hm-row hm-top');
  const name=node(top,'div','hm-grow');
  const date=new Date().toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
  node(name,'div','hm-date',date.charAt(0).toUpperCase()+date.slice(1));
  if(!session.inline)node(name,'h1','hm-title','Второй мозг');
  button(top,'Поиск','search',()=>ctx.find(''),'hm-link');
  if(session.inline)button(top,'Во вкладке','maximize-2',()=>ctx.plugin.home.open(session.mode),'hm-link');
  else{
    const options=button(top,'','house',async()=>{
      const next=!ctx.plugin.state.start;
      await ctx.plugin.storeState({start:next});
      options.setAttribute('aria-pressed',String(next));
      new Notice(next?'Главная откроется при запуске Obsidian':'Автооткрытие главной выключено');
    },'hm-link','Открывать главную при запуске');
    options.setAttribute('aria-pressed',String(!!ctx.plugin.state.start));
  }
  button(top,'Мои задачи','kanban',()=>ctx.plugin.board.open(),'hm-link hm-kanban');
  if(ctx.plugin.sync&&!session.inline)ctx.plugin.sync.button(top,session);
  const nav=node(root,'nav','hm-row hm-nav');
  for(const [key,[name,svg]] of Object.entries(pages)){
    const b=button(nav,name,svg,()=>session.go(key),'hm-link');
    b.setAttribute('aria-pressed',String(session.mode===key));
  }
}
class Session {
  constructor(service,root,inline){
    this.service=service;this.root=root;this.inline=inline;
    this.mode='home';this.alive=true;this.seq=0;
    root.classList.add('hm-root');
    root.classList.toggle('hm-inline',inline);
    service.sessions.add(this);
  }
  go(mode,group){
    if(!Object.hasOwn(pages,mode))return;
    if(this.inline&&mode!=='home')return this.service.open(mode,group);
    if(mode==='map'&&(group||!this.mapState))this.mapState={id:group};
    if(mode==='ideas'){
      this.ideaGroup=quickKinds.includes(group)||group==='fragments'?group:'thought';
      this.ideaQuery='';this.ideaLimit=20;
    }
    this.mode=mode;this.root.scrollTop=0;return this.refresh();
  }
  async refresh(){
    if(!this.alive)return;
    const seq=++this.seq;
    const root=this.root;
    try{
      const ctx=await context(this.service.plugin,this);
      if(!this.alive||seq!==this.seq)return;
      const focus=root.querySelector('.hm-entry input')||root.querySelector('.hm-idea-search')||root.querySelector('.km-input');
      const typing=focus&&root.ownerDocument.activeElement===focus;
      const caret=typing?[focus.selectionStart,focus.selectionEnd]:null;
      const scroll=root.scrollTop;
      clearTimeout(this.timer);
      this.stopMap?.();this.stopMap=null;
      const page=root.ownerDocument.createElement('div');page.className='hm-page';
      header(page,ctx,this);
      const main=node(page,'div','hm-main');
      root.replaceChildren(page);
      if(this.mode==='home')today(main,ctx,this);
      else if(this.mode==='ideas')ideas(main,ctx,this);
      else if(this.mode==='map')renderMap(main,ctx,this);
      else if(this.mode==='week')renderWeek(main,ctx);
      else if(this.mode==='research')research(main,ctx);
      else await renderShelf(main,this.mode,ctx);
      if(!this.alive||seq!==this.seq)return;
      root.scrollTop=scroll;
      const next=main.querySelector('.hm-entry input')||main.querySelector('.hm-idea-search')||main.querySelector('.km-input');
      if(caret&&next){next.focus({preventScroll:true});next.setSelectionRange(...caret)}
    }catch(e){
      if(this.alive&&seq===this.seq){
        if(e.code==='BRAIN_NOT_READY'&&!this.inline)return welcome(this);
        sectionError(root,e);
        button(root,'Обновить','refresh-cw',()=>this.refresh());
      }
    }
  }
  end(){this.alive=false;clearTimeout(this.timer);this.stopMap?.();this.stopSync?.();this.service.sessions.delete(this)}
}
class HomeView extends ItemView {
  constructor(leaf,service){super(leaf);this.service=service}
  getViewType(){return VIEW}
  getDisplayText(){return 'Второй мозг'}
  getIcon(){return 'house'}
  async onOpen(){
    this.session=new Session(this.service,this.contentEl,false);
    await this.session.refresh();
  }
  async onClose(){this.session?.end();this.contentEl.replaceChildren()}
}
class HomeService {
  constructor(plugin){this.plugin=plugin;this.sessions=new Set()}
  setup(){
    const plugin=this.plugin;
    plugin.registerView(VIEW,leaf=>new HomeView(leaf,this));
    plugin.addRibbonIcon('house','Второй мозг · Главная',()=>run(()=>this.open()));
    plugin.addCommand({id:'home',name:'Открыть главную',callback:()=>run(()=>this.open())});
    plugin.addCommand({id:'ideas',name:'Открыть мои мысли',callback:()=>run(()=>this.open('ideas'))});
    plugin.addCommand({id:'map',name:'Открыть карту знаний',callback:()=>run(()=>this.open('map'))});
    plugin.addCommand({id:'connections',name:'Показать связи текущей записи',callback:()=>run(async()=>{
      const f=plugin.app.workspace.getActiveFile();
      const ctx=await context(plugin,{go:(m,id)=>this.open(m,id),refresh:()=>this.notify()});
      const doc=ctx.docs.find(d=>d.path===f?.path);
      if(!doc)throw Error('Откройте запись или книгу в Notes.');
      ctx.showConnections(doc);
    })});
    plugin.registerMarkdownCodeBlockProcessor('second-brain',async(_,container,ctx)=>{
      let base;
      try{base=plugin.base()}catch{return}
      if(ctx.sourcePath!==base+'Второй мозг.md')return;
      const root=node(container,'div');
      const child=new MarkdownRenderChild(root);ctx.addChild(child);
      const session=new Session(this,root,true);
      child.register(()=>session.end());await session.refresh();
    });
    for(const event of ['create','modify','delete','rename']){
      plugin.registerEvent(plugin.app.vault.on(event,(file,old)=>{
        if(event==='rename'&&locate(plugin.app.vault)!==null)run(()=>renameBook(plugin,old,file?.path));
        if([file?.path,old].some(p=>p&&/(\.md|(?:^|\/)meta\/(book-progress|research|word-review|second-brain)\.json|(?:^|\/)(home|meta\/template|Notes))$/i.test(p)))this.notify();
      }));
    }
    plugin.register(plugin.board.watch(()=>this.notify()));
    plugin.register(()=>{clearTimeout(this.timer);for(const s of this.sessions)s.end()});
    const workspace=plugin.app.workspace;
    if(workspace)workspace.onLayoutReady(()=>run(async()=>{
      await plugin.ready;
      if(plugin.state.start&&plugin.board)await this.open();
    }));
  }
  notify(){
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{for(const s of this.sessions)s.refresh()},340);
  }
  async open(mode='home',group){
    const w=this.plugin.app.workspace;
    let leaf=w.getLeavesOfType(VIEW)[0];
    if(!leaf){
      leaf=w.getLeaf('tab');
      await leaf.setViewState({type:VIEW,active:true});
    }
    await w.revealLeaf(leaf);
    await leaf.view.session?.go(mode,group);
  }
}
module.exports={HomeService,saveIdea};
