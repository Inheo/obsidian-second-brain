'use strict';
const {Plugin,Modal,Notice,setIcon} = require('obsidian');
const {kinds,quickKinds,baseTopics,fold,two,unique,list,label,allowedPath,parseDoc,makeNote,makeArticle,journal}=require('./core');
const {search}=require('./search');
const {BoardService}=require('./board');
const {wordKey,wordSet,dueWords,rate,progressOf,dictionaryPath,appendWord,wordLine}=require('./words');
const {iso}=require('./core');
const {enrich}=require('./connections');
const {saveResearch,restore,materials}=require('./research');
const {bookAuthor,readBooks}=require('./shelves');
const {HomeService}=require('./home');
const storage=require('./storage');
const {setupSync}=require('./sync-ui');

function parseProgress(raw){
  try{
    const data=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(data&&typeof data==='object'&&!Array.isArray(data))return data;
  }catch{}
  throw new Error('Не удалось прочитать meta/word-review.json. Проверьте синхронизацию. Данные не перезаписаны.');
}
function nextLabel(day){
  const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
  if(day===iso(tomorrow))return 'завтра';
  return new Date(day+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
}

function el(parent,tag,cls='',text=''){
  const n=parent.ownerDocument.createElement(tag);
  if(cls)n.className=cls;
  if(text)n.textContent=text;
  parent.append(n);return n;
}
function btn(parent,text,action,cls='',icon=''){
  const b=el(parent,'button',cls); b.type='button';
  if(icon)setIcon(el(b,'span','sb-icon'),icon);
  el(b,'span','',text);
  b.addEventListener('click',action);return b;
}
function field(parent,title,placeholder='',type='input'){
  const pane=el(parent,'label','sb-field');
  if(title)el(pane,'span','sb-caption',title);
  const control=el(pane,type);control.placeholder=placeholder;
  if(type==='input')control.type='text';
  control.autocomplete='off';control.setAttribute('aria-label',title||placeholder);
  return control;
}
function options(sel,pairs,def){
  for(const [value,title] of pairs){const o=el(sel,'option','',title);o.value=value}
  if(def)sel.value=def;return sel;
}
let serial=0;
function suggest(control,items){
  const box=el(control.parentElement,'datalist');box.id='sb-list-'+(++serial);
  control.setAttribute('list',box.id);
  for(const val of unique(items)) el(box,'option').value=val;
}
function tokens(container,title,placeholder,all,defaults=[],choices=[]){
  const wrap=el(container,'div','sb-tokens');
  const top=el(wrap,'div','sb-wrap');
  const input=field(wrap,title,placeholder);
  wrap.insertBefore(input.parentElement,top);
  suggest(input,all);
  const chosen=new Set(defaults);
  function paint(){
    top.replaceChildren();
    for(const text of unique([...choices,...chosen])){
      const active=chosen.has(text);
      const b=btn(top,(active?'✓ ':'')+text,()=>{
        if(active)chosen.delete(text);else chosen.add(text);
        paint();
      },'sb-chip');
      b.setAttribute('aria-pressed',String(active));
    }
  }
  function commit(){
    if(!two(input.value))return;
    const many=all.includes(input.value)?[input.value]:list(input.value);
    for(const x of many)chosen.add(all.find(v=>fold(x)===fold(v))||x);
    input.value='';paint();
  }
  input.addEventListener('keydown',e=>{
    if((e.key==='Enter'||e.key===',')&&!e.isComposing&&!e.ctrlKey&&!e.metaKey){
      e.preventDefault();commit();
    }
  });
  input.addEventListener('change',commit);
  paint();
  return ()=>unique([...chosen,...(all.includes(input.value)?[input.value]:list(input.value))]);
}

class Brain extends Modal {
  constructor(plugin,mode,seed=''){
    super(plugin.app);this.plugin=plugin;this.mode=mode;
    this.seed=typeof seed==='string'?seed:'';
    this.opts=typeof seed==='object'&&seed?seed:{};
    this.selected=new Map();this.active=true;this.busy=false;
  }
  onOpen(){
    this.modalEl.classList.add('inh-brain-modal');
    this.contentEl.classList.add('inh-brain');
    this.setTitle('Второй мозг');
    this.init().catch(e=>{if(this.active)this.contentEl.textContent='Не удалось открыть заметки. '+e.message});
  }
  async init(){
    const root=this.contentEl;
    root.textContent='Читаю записи…';
    const [docs,reading]=await Promise.all([this.plugin.read(),readBooks(this.plugin).catch(()=>({}))]);
    if(!this.active)return;
    this.docs=docs;
    this.materials=materials(docs).map(d=>{
      if(d.meta.kind!=='book')return d;
      const author=bookAuthor(d,reading[d.path.replace(/^Notes\//,'')]);
      return {...d,meta:{...d.meta,author}};
    });
    root.replaceChildren();
    this.names=unique(this.materials.flatMap(d=>[d.title,...list(d.meta.aliases)]));
    this.topicNames=unique([...baseTopics,...this.materials.flatMap(d=>list(d.meta.topics).map(label)),...this.materials.filter(d=>d.meta.kind==='topic').map(d=>d.title)]);
    const bar=el(root,'div','sb-head');
    const page=el(root,'div');
    this.tabs={};this.pages={};
    for(const [mode,caption,icon] of [['write','Быстрая запись','feather'],['find','Подборка','library-big'],['words','Слова','languages']]){
      this.tabs[mode]=btn(bar,caption,()=>this.show(mode),'sb-tab',icon);
      this.pages[mode]=el(page,'section','sb-screen');
    }
    const aside=el(bar,'div','sb-journal');
    btn(aside,'Задача',()=>this.plugin.board.edit(),'sb-link','plus');
    for(const [type,caption] of [['day','День'],['week','Неделя']]){
      btn(aside,caption,()=>this.guard(async()=>{
        const f=await this.plugin.journal(type);
        this.close();await this.plugin.open(f);
      }),'sb-link');
    }
    this.form(this.pages.write,this.opts.initial||this.plugin.draft||{});
    this.results(this.pages.find);
    this.show(this.mode==='add-word'?'words':this.mode,this.mode==='add-word');
    root.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&this.mode==='write'&&!e.isComposing){
        e.preventDefault();this.save.click();
      }
      if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&this.mode==='words'&&this.wordSave?.isConnected&&!e.isComposing){
        e.preventDefault();this.wordSave.click();
      }
    });
  }
  show(mode,add=false){
    this.mode=mode;
    for(const k in this.pages){
      this.pages[k].hidden=k!==mode;
      this.tabs[k].setAttribute('aria-pressed',String(k===mode));
    }
    if(mode==='words'){
      if(add||this.plugin.wordDraft)this.addWord();
      else if(!this.pages.words.childElementCount)this.study();
    }
    else if(mode==='find'){this.usedFind=true;this.refresh();this.query.focus()}
    else this.focusWrite();
  }
  async guard(fn){
    if(this.busy)return;
    this.busy=true;
    try{await fn()}catch(err){new Notice('Второй мозг · '+err.message,8000)}
    finally{this.busy=false}
  }
  canonical(name){
    if(!name||name.includes('[[')||/^https?:\/\//i.test(name))return name;
    const found=this.materials.filter(d=>[d.title,...list(d.meta.aliases)].some(s=>fold(s)===fold(name)));
    if(found.length>1)throw new Error('Несколько карточек с именем «'+name+'». Укажите полную ссылку [[путь]].');
    if(!found.length)return name;
    const doc=found[0];
    return doc.title===name && !/[:#^|[\]]/.test(name) ? name:'[['+doc.path.slice(0,-3)+'|'+name+']]';
  }
  form(pane,initial){
    pane.replaceChildren();
    const row=el(pane,'div','sb-row');
    const kind=options(field(row,'Вид записи','','select'),Object.entries(kinds).filter(([k])=>k!=='word'),initial.kind||'thought');
    const title=field(row,'Название','Можно оставить пустым');title.value=initial.title||'';
    const author=field(pane,'Автор','Например, Лев Толстой');
    author.value=initial.author||'';
    suggest(author,this.materials.filter(d=>d.meta.kind==='book'&&d.meta.author).map(d=>d.meta.author));
    const text=field(pane,'Текст','Что хочется запомнить?','textarea');text.value=initial.text||'';text.rows=4;
    const textLabel=text.parentElement.querySelector('.sb-caption');
    const goal=field(pane,'Цель проекта','Какой результат хочется получить?');
    goal.value=initial.goal||'';
    const topics=tokens(pane,'Темы','Выберите разделы или добавьте свой',this.topicNames,initial.topics,baseTopics);
    const subjects=tokens(pane,'Связать с карточками · по желанию','Например, Наполеон или Бородинское сражение',this.names,initial.subjects);
    el(pane,'div','sb-dim sb-explain','Укажите людей, персонажей, события или периоды. Каждое название станет ссылкой. Карточку можно создать позже.');
    const source=field(pane,'Источник','Книга, статья или ссылка · по желанию');source.value=initial.source||'';
    suggest(source,unique([...this.materials.filter(d=>['source','book'].includes(d.meta.kind)).map(d=>d.title),
      ...this.materials.map(d=>label(d.meta.source)).filter(Boolean)]));
    const extra=el(pane,'details','sb-details');
    el(extra,'summary','','Другие имена и исторические даты');
    const aliases=field(extra,'Другие имена','Псевдонимы и варианты написания через запятую');aliases.value=list(initial.aliases).join(', ');
    const dates=el(extra,'div','sb-row sb-dates');
    const start=field(dates,'Когда или с','Например, 1804');
    const end=field(dates,'По','Например, 1815');
    start.value=initial.start||'';end.value=initial.end||'';
    const update=()=>{
      const quick=quickKinds.includes(kind.value),book=kind.value==='book';
      author.parentElement.hidden=!book;
      goal.parentElement.hidden=kind.value!=='project';
      title.placeholder=quick?'Можно оставить пустым':book?'Название книги':'Название карточки';
      title.required=!quick;
      textLabel.textContent=quick?'Текст':'Описание';
      text.setAttribute('aria-label',textLabel.textContent);
      text.placeholder=({assessment:'Как вы это оцениваете и почему?',quote:'Дословный фрагмент',thought:'Что хочется запомнить?',book:'О чём книга и чем она вас заинтересовала? Можно заполнить позже.'})[kind.value]||'Описание, наблюдения, открытые вопросы…';
      source.placeholder=book?'Ссылка на издание или рекомендацию · по желанию':'Книга, статья или ссылка · по желанию';
      extra.open=!!(aliases.value||start.value||end.value||['person','character','period','event','situation'].includes(kind.value));
    };
    kind.onchange=update;update();
    this.focusWrite=()=>{(quickKinds.includes(kind.value)?text:title).focus()};
    this.value=()=>({kind:kind.value,title:title.value,text:text.value,topics:topics(),goal:goal.value,
      author:kind.value==='book'?two(author.value):'',
      subjects:subjects(),source:two(source.value),aliases:list(aliases.value),start:start.value,end:end.value});
    const auto=el(pane,'label','sb-check');
    const attach=el(auto,'input');attach.type='checkbox';attach.checked=initial.auto!==false;
    const hint=el(auto,'span','sb-dim');
    const preview=()=>{
      auto.hidden=!quickKinds.includes(kind.value);
      const data=enrich(this.docs,this.value());
      const names=unique([...list(data.related).map(label),...list(data.topics).filter(t=>!topics().includes(t))]);
      hint.textContent=names.length?'Автосвязи · '+names.join(' · '):'Связывать с упомянутыми карточками';
    };
    const delayed=()=>{clearTimeout(this.previewTimer);this.previewTimer=setTimeout(()=>{if(this.active&&this.value)preview()},180)};
    pane.oninput=pane.onchange=delayed;preview();
    const foot=el(pane,'div','sb-foot');
    el(foot,'span','sb-dim','Ctrl + Enter');
    this.save=btn(foot,'Сохранить',()=>this.guard(async()=>{
      const v=this.value();
      if(!quickKinds.includes(v.kind)&&two(v.title)){
        const old=this.materials.find(d=>[d.title,...list(d.meta.aliases)].some(s=>fold(s)===fold(v.title)));
        if(old)throw new Error('Уже есть «'+old.title+'». Найдите карточку в подборке или уточните название.');
      }
      v.subjects=v.subjects.map(s=>this.canonical(s));v.source=this.canonical(v.source);
      const note=makeNote(attach.checked?enrich(this.docs,v):v,new Date(),this.plugin.base().replace(/\/$/,''));
      const f=await this.plugin.put(note,quickKinds.includes(v.kind));
      if(!this.opts.initial)this.plugin.draft=null;
      this.value=null;this.close();
      new Notice(quickKinds.includes(v.kind)?'Сохранено на вкладке «Мысли» · '+f.basename:'Записано · '+f.basename);
      this.opts.onSaved?.(f,v.kind);
      if(this.opts.selection&&v.kind==='quote'){
        const source='[['+f.path.slice(0,-3)+'|Цитата]]';
        this.plugin.launch('write',{initial:{kind:'assessment',source},stay:true});
      }else if(!this.opts.stay&&!this.opts.initial)await this.plugin.open(f,true);
    }),'mod-cta','check');
  }
  addWord(){
    const pane=this.pages.words;
    pane.replaceChildren();
    const draft=this.plugin.wordDraft||{};
    const term=field(pane,'Слово или выражение','Что хочется выучить?');
    const meaning=field(pane,'Значение','Как вы объяснили бы это своими словами?','textarea');
    const example=field(pane,'Пример','Своя фраза · по желанию');
    const source=field(pane,'Источник','Где встретилось · по желанию');
    suggest(source,this.docs.filter(d=>d.meta.kind==='book'||d.meta.kind==='source').map(d=>d.title));
    for(const [name,input] of Object.entries({term,text:meaning,example,source})){
      input.value=draft[name]||'';
      input.oninput=()=>{draft[name]=input.value;this.plugin.wordDraft=draft};
    }
    const foot=el(pane,'div','sb-foot');
    btn(foot,'К повторению',()=>this.study(),'sb-link','arrow-left');
    this.wordSave=btn(foot,'Добавить слово',()=>this.guard(async()=>{
      const request={kind:'word',term:term.value,text:meaning.value,example:example.value,source:this.canonical(source.value)};
      const note=makeNote(request);
      this.docs=await this.plugin.saveWord(note);
      this.plugin.wordDraft=null;
      new Notice('Добавлено в New Words.md · '+note.term);
      if(this.active)await this.study();
    }),'mod-cta','plus');
    term.focus();
  }
  async study(){
    const pane=this.pages.words;
    pane.textContent='Готовлю слова…';
    try{
      const cards=wordSet(this.docs);
      let progress=await this.plugin.wordProgress();
      if(!this.active)return;
      const batch=dueWords(cards,progress);
      let current=0;
      const draw=(revealed=false)=>{
        pane.replaceChildren();
        const head=el(pane,'div','sb-foot sb-word-head');
        const card=batch[current];
        el(head,'span','sb-dim',card?'Карточка '+(current+1)+' из '+batch.length:'Словарь');
        btn(head,'Новое слово',()=>this.addWord(),'sb-link','plus');
        const face=el(pane,'div','sb-word-face');
        face.setAttribute('aria-live','polite');
        if(!card){
          const next=dueWords(cards,progress);
          const earliest=cards.map(c=>progressOf(c,progress)?.due).filter(Boolean).sort()[0];
          el(face,'h2','',!cards.length?'Начните с одного слова':next.length?'Подход завершён':'На сегодня всё');
          if(current)el(face,'div','sb-dim','Повторено за подход · '+current);
          if(next.length)btn(face,'Ещё '+next.length,()=>this.study(),'mod-cta');
          else if(earliest)el(face,'div','sb-dim','Следующее повторение · '+nextLabel(earliest));
          btn(face,'Готово',()=>this.close(),'sb-link');
          return;
        }
        const bar=el(face,'progress','sb-word-progress');bar.max=batch.length;bar.value=current;
        bar.setAttribute('aria-label','Повторено за подход');
        el(face,'h2','sb-term',card.term);
        if(!revealed){
          el(face,'div','sb-dim','Что значит это слово? Вспомните свою фразу с ним.');
          btn(face,'Показать значение',()=>draw(true),'mod-cta','eye').focus();
          return;
        }
        el(face,'div','sb-meaning',card.meaning);
        if(card.example)el(face,'div','sb-example',card.example);
        if(card.source)el(face,'div','sb-dim',label(card.source));
        const source=this.app.vault.getAbstractFileByPath(card.path);
        if(source)btn(face,card.path===this.plugin.base()+dictionaryPath?'К слову в словаре':'Открыть запись',
          ()=>this.guard(async()=>{await this.plugin.openWord(source,card.term);this.close()}),'sb-link','book-open');
        const actions=el(pane,'div','sb-grades');
        for(const [key,name] of [['again','Не вспомнил'],['good','Вспомнил'],['easy','Легко']]){
          const when=progressOf(card,rate(card,progress,key)).due;
          const button=btn(actions,name,()=>this.guard(async()=>{
            if(!pane.contains(button))return;
            progress=await this.plugin.recordWord(card,key);
            current++;
            if(this.active)draw();
          }),key==='good'?'mod-cta':'');
          el(button,'small','',nextLabel(when));
        }
      };
      draw();
    }catch(error){
      pane.textContent=error.message;
      btn(pane,'Повторить попытку',()=>this.study());
    }
  }
  results(pane){
    const query=this.query=field(pane,'','Имя, тема, фраза или годы, например 1804–1815');
    const pending=this.opts.fresh?null:(this.opts.collection||this.plugin.collection);
    let identity=pending?.id?{id:pending.id,rev:pending.rev}:{};
    const toolbar=el(pane,'div','sb-wrap');
    btn(toolbar,'Сохранённые подборки',()=>{this.close();this.plugin.home.open('research')},'sb-link','folder');
    const saveSet=btn(toolbar,'Сохранить подборку',()=>this.guard(async()=>{
      if(!this.selected.size&&!two(query.value))throw Error('Введите тему или выберите материалы.');
      if(!two(title.value)&&!two(question.value)&&!two(query.value)){brief.open=true;title.focus();return}
      const saved=await saveResearch(this.plugin,this.docs,this.snapshot());
      identity={id:saved.id,rev:saved.rev};
      title.value=saved.title;this.rememberCollection();new Notice('Подборка сохранена · '+saved.title);
      saveSet.querySelector('span:last-child').textContent='Обновить подборку';
    }),'sb-chip','save');
    if(pending?.id)saveSet.querySelector('span:last-child').textContent='Обновить подборку';
    query.value=this.seed||pending?.query||'';query.type='search';
    const picks=unique([...this.materials.flatMap(d=>list(d.meta.subjects).map(label)),
      ...this.materials.filter(d=>['person','event','period','book','character','topic','situation'].includes(d.meta.kind)).map(d=>d.title),
      ...this.topicNames]).filter(s=>s.length<=42).slice(0,7);
    const quick=el(pane,'div','sb-wrap');
    for(const text of picks)btn(quick,text,()=>{query.value=text;this.refresh()},'sb-chip');
    const tools=el(pane,'div','sb-tools');
    const status=el(tools,'span','sb-dim');
    const relatedLabel=el(tools,'label','sb-check');
    const related=el(relatedLabel,'input');related.type='checkbox';related.checked=true;
    if(pending)related.checked=pending.related;
    el(relatedLabel,'span','','По ссылкам');
    const evaluate=btn(tools,'Дать оценку',()=>{
      const current=this.value();
      if(current.text.trim()||current.title.trim()||current.author||current.goal||current.source||current.subjects.length||current.topics.length||current.start||current.end||current.aliases.length){
        new Notice('В быстрой записи есть черновик. Сохраните его перед новой оценкой.');this.show('write');return;
      }
      this.form(this.pages.write,{kind:'assessment',subjects:[two(query.value)]});this.show('write');
    },'sb-link','message-square');
    const results=el(pane,'div','sb-hits');
    const cart=el(pane,'div','sb-cart');
    const brief=el(pane,'details','sb-details sb-brief');
    const summary=el(brief,'summary','','Подготовить статью');
    const title=field(brief,'Название статьи','Рабочее название');
    const question=field(brief,'Главный вопрос','Что хочется выяснить?');
    const pickedQueries=new Map();
    if(pending){
      title.value=pending.title;question.value=pending.question;brief.open=pending.open;
      for(const {term,hit} of restore(this.docs,pending.picks)){
        this.selected.set(hit.doc.path,hit);pickedQueries.set(hit.doc.path,term);
      }
      if(pending.picks.length!==this.selected.size)new Notice('Состав подборки изменился. Проверьте отмеченные записи.');
    }
    this.snapshot=()=>({...identity,title:title.value,question:question.value,query:query.value,related:related.checked,
      open:brief.open,picks:Array.from(this.selected.keys(),p=>[p,pickedQueries.get(p)||''])});
    this.rememberCollection=()=>{
      const next=this.snapshot();
      if(!this.usedFind)return;
      this.plugin.collection=next.picks.length||next.title||next.question?next:null;
      this.plugin.storeState({collection:this.plugin.collection});
    };
    const footer=el(brief,'div','sb-foot');
    el(footer,'span','sb-dim','В черновик попадут только отмеченные записи');
    btn(footer,'Создать черновик',()=>this.guard(async()=>{
      const hits=Array.from(this.selected.values());
      const note=makeArticle({title:title.value,question:question.value,query:query.value},hits);
      const file=await this.plugin.put(note,false);
      this.plugin.collection=null;this.rememberCollection=null;
      await this.plugin.storeState({collection:null});
      this.close();new Notice('Создан черновик · '+file.basename);await this.plugin.open(file);
    }),'mod-cta','file-pen-line');
    const basket=()=>{
      const count=this.selected.size;
      cart.replaceChildren();cart.hidden=!count;brief.hidden=!count&&!two(query.value)&&!identity.id;
      if(!count){brief.open=false;return}
      summary.textContent='Подготовить статью · выбрано '+count;
      for(const [path,h] of this.selected)btn(cart,'× '+h.doc.title,()=>{
        this.selected.delete(path);this.refresh();
      },'sb-chip');
    };
    let limit=35;
    this.refresh=()=>{
      clearTimeout(this.timer);
      const term=two(query.value);
      evaluate.hidden=!term;
      const hits=search(this.materials,term,{related:related.checked});
      status.textContent=(term?'Найдено · ':'Материалов · ')+hits.length;
      results.replaceChildren();
      if(!hits.length)el(results,'p','sb-dim','Совпадений нет. Попробуйте другое имя или более короткий запрос.');
      for(const hit of hits.slice(0,limit)){
        const d=hit.doc;
        const row=el(results,'div','sb-hit');
        const pick=el(row,'input');pick.type='checkbox';pick.checked=this.selected.has(d.path);
        pick.setAttribute('aria-label','В статью · '+d.title);
        pick.onchange=()=>{
          if(pick.checked){this.selected.set(d.path,hit);pickedQueries.set(d.path,term)}
          else this.selected.delete(d.path);
          basket();
        };
        const content=el(row,'div');
        const kind=kinds[d.meta.kind]||({article:'Статья',day:'Дневник',week:'Неделя',task:'Задача'})[d.meta.kind]||'Заметка';
        el(content,'div','sb-eyebrow',[kind,d.meta.kind==='book'&&d.meta.author,hit.reason].filter(Boolean).join(' · '));
        const open=btn(content,d.title,()=>this.guard(async()=>{
          const file=this.app.vault.getAbstractFileByPath(d.path);
          if(!file)throw new Error('Файл перемещён. Откройте подборку заново.');
          await this.plugin.open(file,true);this.close();
        }),'sb-result-title');
        open.setAttribute('title',d.path);
        if(hit.snippet)el(content,'div','sb-snippet',hit.snippet);
      }
      if(hits.length>limit)btn(results,'Показать ещё',()=>{limit+=35;this.refresh()},'sb-link');
      basket();
    };
    query.oninput=()=>{clearTimeout(this.timer);limit=35;this.timer=setTimeout(this.refresh,130)};
    related.onchange=this.refresh;
  }
  onClose(){
    this.active=false;clearTimeout(this.timer);clearTimeout(this.previewTimer);
    if(this.value&&!this.opts.initial)this.plugin.draft=this.value();
    if(this.rememberCollection)this.rememberCollection();
    this.contentEl.replaceChildren();
  }
}

class SecondBrain extends Plugin {
  onload(){
    this.board=new BoardService(this);
    this.board.setup();
    this.state={start:true};
    this.ready=Promise.resolve(this.loadData?.()).then(data=>{
      if(data&&typeof data==='object')this.state={...this.state,...data};
      const saved=this.state.collection;
      if(saved&&Array.isArray(saved.picks))this.collection=saved;
    }).catch(()=>{this.storageUnavailable=true;new Notice('Не удалось прочитать локальные настройки. Они не будут перезаписаны.')});
    const launch=this.launch=(mode,seed='')=>new Brain(this,mode,seed).open();
    this.home=new HomeService(this);
    setupSync(this);
    this.home.setup();
    this.addCommand({id:'selected-quote',name:'Цитата из выделения и моя оценка',editorCallback:(editor,view)=>{
      const text=editor.getSelection().trim();
      if(!text||!view.file){new Notice('Выделите фрагмент заметки в режиме редактирования.');return}
      const source='[['+view.file.path.slice(0,-3)+'|'+view.file.basename+']]';
      launch('write',{initial:{kind:'quote',text,source},selection:true});
    }});
    this.addRibbonIcon('feather','Второй мозг · Быстрая запись',()=>launch('write'));
    this.addRibbonIcon('library-big','Второй мозг · Подборка и статья',()=>launch('find'));
    this.addCommand({id:'capture',name:'Быстрая запись',callback:()=>launch('write')});
    this.addCommand({id:'collect',name:'Подборка и статья',callback:()=>launch('find')});
    this.addCommand({id:'words',name:'Повторить слова',callback:()=>launch('words')});
    this.addCommand({id:'add-word',name:'Добавить слово',callback:()=>launch('add-word')});
    this.addCommand({id:'here',name:'Найти материалы по текущей заметке',callback:()=>{
      const f=this.app.workspace.getActiveFile();
      launch('find',f?.path.includes('home/ideas/')?f.path:f?.basename||'');
    }});
    const openJournal=this.openJournal=async (key,tab=false)=>{
      try{await this.open(await this.journal(key),tab)}catch(e){new Notice(e.message)}
    };
    for(const [key,name] of [['day','Открыть день'],['week','Открыть неделю']]){
      this.addCommand({id:key,name,callback:()=>openJournal(key)});
    }
  }
  async storeState(patch){
    await this.ready;
    if(this.storageUnavailable)return;
    this.state={...this.state,...patch};
    this.saving=(this.saving||Promise.resolve()).then(()=>this.saveData?.(this.state))
      .catch(()=>new Notice('Не удалось сохранить локальные настройки.'));
    return this.saving;
  }
  async saveWord(note){
    const vault=this.app.vault,path=this.base()+dictionaryPath;
    const docs=(await this.read()).filter(doc=>doc.path!==path);
    if(wordSet(docs).some(card=>wordKey(card.term)===wordKey(note.term)))throw Error('Это слово уже есть в словаре.');
    const file=vault.getAbstractFileByPath(path);
    let updated;
    if(file){
      await vault.process(file,raw=>{
        if(file.path!==path)throw Error('Словарь перемещён. Повторите добавление.');
        return updated=appendWord(raw,note);
      });
    }else{
      if(await vault.adapter.exists(path))throw Error('Дождитесь обновления словаря в Obsidian и повторите попытку.');
      updated=note.content;
      await vault.create(path,updated);
    }
    return [parseDoc(path,updated),...docs];
  }
  async openWord(file,term){
    if(file.path!==this.base()+dictionaryPath)return this.open(file,true);
    const line=wordLine(await this.app.vault.cachedRead(file),term);
    return this.app.workspace.getLeaf('tab').openFile(file,line<0?{}:{eState:{line}});
  }
  async wordProgress(){
    const adapter=this.app.vault.adapter,path=this.base()+'meta/word-review.json';
    return await adapter.exists(path)?parseProgress(await adapter.read(path)):{};
  }
  async recordWord(card,grade){
    const vault=this.app.vault,path=this.base()+'meta/word-review.json';
    let updated;
    const change=raw=>{
      const prior=parseProgress(raw);
      if(progressOf(card,prior)?.last===iso(new Date()))return (updated=prior,raw);
      updated=rate(card,prior,grade);
      return JSON.stringify(updated,null,2)+'\n';
    };
    const file=vault.getAbstractFileByPath(path);
    if(file)await vault.process(file,change);
    else if(!await vault.adapter.exists(path))await vault.create(path,change('{}'));
    else throw new Error('Дождитесь обновления словаря в Obsidian и повторите попытку.');
    return updated;
  }
  base(){
    if(this.sync?.state.config&&this.app.vault.getAbstractFileByPath('Notes'))return 'Notes/';
    return storage.base(this.app.vault);
  }
  async read(){
    const root=this.base(),vault=this.app.vault;
    const files=vault.getMarkdownFiles().filter(f=>f.path.startsWith(root)&&allowedPath(f.path.slice(root.length)))
      .sort((a,b)=>b.stat.mtime-a.stat.mtime);
    const docs=[];
    for(let i=0;i<files.length;i+=20){
      docs.push(...await Promise.all(files.slice(i,i+20).map(async f=>parseDoc(f.path,await vault.cachedRead(f)))));
    }
    return docs;
  }
  async put(note,uniqueName){
    const vault=this.app.vault,base=this.base();
    const path=base+note.path;
    let folder='';
    for(const part of path.split('/').slice(0,-1)){
      folder=(folder?folder+'/':'')+part;
      if(!vault.getAbstractFileByPath(folder))await vault.createFolder(folder);
    }
    const existing=new Set(vault.getMarkdownFiles().map(f=>f.path.toLowerCase()));
    let name=path,n=2;
    while(existing.has(name.toLowerCase())){
      if(!uniqueName)throw new Error('Такое название уже есть. Уточните его.');
      name=path.slice(0,-3)+' ('+(n++)+').md';
    }
    if(await vault.adapter.exists(name))throw new Error('Файл уже существует. Откройте его или уточните название.');
    return vault.create(name,note.content);
  }
  async journal(type){
    const root=this.base(),note=journal(type,new Date(),root.replace(/\/$/,''));
    return this.app.vault.getAbstractFileByPath(root+note.path)||this.put(note,false);
  }
  open(file,newTab=false){return this.app.workspace.getLeaf(newTab?'tab':false).openFile(file)}
}
module.exports=SecondBrain;
