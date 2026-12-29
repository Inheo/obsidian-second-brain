'use strict';
const {ItemView, Modal, Menu, Notice, MarkdownRenderChild, setIcon} = require('obsidian');
const {BoardStore} = require('./board-store');
const {lanes, byRank} = require('./tasks');
const {baseTopics, iso, two, unique, fold, list, label, allowedPath} = require('./core');

const VIEW = 'inheo-tasks';
const columns = Object.keys(lanes);
const icons = {inbox:'inbox',todo:'circle-dashed',doing:'circle-dot',done:'check-circle-2'};
const priorities = {normal:'Обычный',high:'Высокий',low:'Низкий'};
const filters = {all:'Все',today:'Сегодня',late:'Просрочено',important:'Важные'};
const day = (delta=0, now=new Date()) => iso(new Date(now.getFullYear(),now.getMonth(),now.getDate()+delta,12));
const done = task => task.stage === 'done';
const niceDate = value => new Date(value+'T12:00:00').toLocaleDateString('ru-RU',{
  day:'numeric', month:'short', ...(value.slice(0,4)!==day().slice(0,4)?{year:'numeric'}:{})
});
const dueLabel = value => value===day()?'Сегодня':value===day(1)?'Завтра':value===day(-1)?'Вчера':niceDate(value);
const message = error => new Notice('Задачи · '+error.message,7000);
const run = fn => Promise.resolve().then(fn).catch(message);

function matches(task, {filter='all',query='',topic=''}, today=day()){
  if (filter!=='all' && done(task)) return false;
  if (filter==='today' && task.due!==today) return false;
  if (filter==='late' && !(task.due && task.due<today)) return false;
  if (filter==='important' && task.priority!=='high') return false;
  if (topic && !task.topics.some(s=>fold(s)===fold(topic))) return false;
  const text=fold([task.title,task.details,...task.topics,task.source].join(' '));
  return fold(query).split(' ').every(s=>text.includes(s));
}
function agenda(tasks,start=day(),stop=day(1),home=false,today=day()){
  // The home page includes work in progress. Past journal pages do not accumulate new overdue items.
  const current=start<=today && today<stop;
  const inside = value => value && value>=start && value<stop;
  const weight=t=>done(t)?3:t.due && t.due<today?0:inside(t.due)?1:2;
  return tasks.filter(t=>done(t)?!home&&inside(t.completed):
    inside(t.due)||(current&&t.due&&t.due<start)||(home&&t.stage==='doing'))
    .sort((a,b)=>weight(a)-weight(b)||Number(b.priority==='high')-Number(a.priority==='high')||
      (a.due||'z').localeCompare(b.due||'z')||byRank(a,b));
}
function node(parent,tag,cls='',text=''){
  const n=parent.ownerDocument.createElement(tag);
  n.className=cls;
  if(text)n.textContent=text;
  parent.append(n);
  return n;
}
function icon(parent,name){
  const n=node(parent,'span','ib-icon');
  n.setAttribute('aria-hidden','true');
  setIcon(n,name);
  return n;
}
function button(parent,cls,svg,caption,handler,tooltip=''){
  const n=node(parent,'button',cls);
  n.type='button';
  if(svg)icon(n,svg);
  if(caption)node(n,'span','',caption);
  if(tooltip){n.setAttribute('aria-label',tooltip);n.title=tooltip}
  n.onclick=handler;
  return n;
}
function input(parent,title,tag='input',placeholder=''){
  const l=node(parent,'label','ib-label');
  node(l,'span','',title);
  const control=node(l,tag);
  if(tag==='input')control.type='text';
  control.placeholder=placeholder;
  control.autocomplete='off';
  return control;
}
function option(parent,value,caption){
  const o=node(parent,'option','',caption);o.value=value;return o;
}
let serial=0;
function complete(field,items){
  const suggestions=node(field.parentElement,'datalist');
  suggestions.id='inheo-hints-'+(++serial);
  field.setAttribute('list',suggestions.id);
  for(const s of unique(items))option(suggestions,s,s);
}
function noteLink(file){
  return '[['+file.path.replace(/\.md$/i,'')+'|'+file.basename+']]';
}
function newDefaults(f,stage='inbox'){
  return {stage,topics:f.topic?[f.topic]:[],priority:f.filter==='important'?'high':'normal',
    due:f.filter==='today'?day():''};
}
function dueBadge(parent,t){
  if(done(t)){
    if(t.completed){
      const b=node(parent,'span','ib-badge ib-closed');icon(b,'check-check');
      node(b,'span','',dueLabel(t.completed));
    }
  }else if(t.due){
    const late=t.due<day();
    const b=node(parent,'span','ib-badge '+(late?'ib-late':t.due===day()?'ib-today':''));
    icon(b,late?'alert-circle':'calendar-days');
    node(b,'span','',dueLabel(t.due));
    b.title=(late?'Просрочено · ':'Срок · ')+t.due;
  }
}
function check(parent,task,apply){
  const b=button(parent,'ib-check',done(task)?'check-circle-2':'circle','',async e=>{
    e.stopPropagation();
    if(b.disabled)return;
    b.disabled=true;
    try{await apply({stage:done(task)?'todo':'done'})}catch(err){message(err)}
    finally{b.disabled=false}
  },(done(task)?'Вернуть в планы · ':'Завершить · ')+task.title);
  b.setAttribute('role','checkbox');
  b.setAttribute('aria-checked',String(done(task)));
  return b;
}

class TaskEditor extends Modal {
  constructor(service,{task=null,defaults={},store=service.store,after=()=>{},demo=false}={}){
    super(service.plugin.app);
    Object.assign(this,{service,task,defaults,store,after,demo});
  }
  onOpen(){
    const {service,task,demo}=this;
    const plugin=service.plugin;
    const model=task||this.defaults;
    const root=this.contentEl;
    this.modalEl.classList.add('ib-modal');
    root.classList.add('ib-editor');
    this.setTitle((task?'Задача':'Новая задача')+(demo?' · пример':''));
    const title=input(root,'Что сделать?','input','Например, выписать три идеи из книги');
    title.value=model.title||'';
    const row=node(root,'div','ib-2');
    const stage=input(row,'Колонка','select');
    for(const k of columns)option(stage,k,lanes[k]);
    stage.value=model.stage||'inbox';
    const priority=input(row,'Приоритет','select');
    for(const [k,v] of Object.entries(priorities))option(priority,k,v);
    priority.value=model.priority||'normal';
    const when=node(root,'div','ib-when');
    const due=input(when,'Срок');due.type='date';due.value=model.due||'';
    const presets=node(when,'div','ib-flex');
    for(const [n,s] of [[0,'Сегодня'],[1,'Завтра'],[null,'Без срока']]){
      button(presets,'ib-quiet','',s,()=>{due.value=n==null?'':day(n);due.onchange()}).dataset.date=n==null?'':day(n);
    }
    due.onchange=()=>{for(const b of presets.children)b.setAttribute('aria-pressed',String(due.value===b.dataset.date))};
    due.onchange();
    const topics=input(root,'Темы','input','Через запятую');
    topics.value=(model.topics||[]).join(', ');
    const details=input(root,'Описание','textarea','Шаги, ссылки или контекст');details.value=model.details||'';
    const source=input(root,'Связать с заметкой','input','Название заметки или URL');
    source.value=model.source||'';
    if(!demo){
      const base=plugin.base();
      const files=this.app.vault.getMarkdownFiles().filter(f=>f.path.startsWith(base)&&allowedPath(f.path.slice(base.length))&&f.path!==task?.path);
      complete(source,files.map(noteLink));
    }
    this.store.list().then(rows=>{if(root.isConnected)complete(topics,[...rows.flatMap(t=>t.topics),...baseTopics])}).catch(message);
    const error=node(root,'div','ib-error');error.setAttribute('role','alert');
    const footer=node(root,'div','ib-flex ib-actions');
    if(task&&!demo){
      button(footer,'ib-quiet','file-text','Открыть файл',()=>run(async()=>{
        const f=this.app.vault.getAbstractFileByPath(task.path);
        if(!f)throw Error('Файл недоступен. Обновите доску.');
        await plugin.open(f,true);this.close();
      }));
    }
    button(footer,'ib-cancel','','Отмена',()=>this.close());
    const save=button(footer,'mod-cta','check',task?'Сохранить':'Добавить',async()=>{
      if(save.disabled)return;
      if(!two(title.value)){error.textContent='Укажите, что нужно сделать.';title.focus();return}
      if(!due.checkValidity()){error.textContent='Проверьте срок.';due.focus();return}
      save.disabled=true;
      try{
        const data={title:two(title.value),stage:stage.value,priority:priority.value,due:due.value,
          topics:list(topics.value),details:details.value,source:two(source.value)};
        if(task){
          // Do not reserialize an unchanged Markdown description or unknown frontmatter.
          for(const k of Object.keys(data))if(JSON.stringify(data[k])===JSON.stringify(task[k]))delete data[k];
        }
        const updated=task?(Object.keys(data).length?await this.store.update(task,data):task):await this.store.add(data);
        this.close();
        if(!demo)service.changed();
        await this.after(updated);
        if(!task&&!demo)new Notice('Добавлено · '+updated.title,2500);
      }catch(e){error.textContent=e.message;save.disabled=false}
    },'Сохранить · Ctrl + Enter');
    root.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&(e.ctrlKey||e.metaKey||e.target===title)){
        e.preventDefault();save.click();
      }
    };
    title.focus();
  }
  onClose(){this.contentEl.replaceChildren()}
}

// Sample cards stay in memory. Previewing a workflow must not add files to Git.
async function examples(){
  const store=new BoardStore(null,{demo:true});
  for(const [stage,title,topics,delta,priority,details] of [
    ['inbox','Записать новые слова из статьи',['Личное'],null,'normal',''],
    ['inbox','Найти вторую биографию путешественника',['История'],null,'normal','Сравнить, как авторы описывают одну и ту же экспедицию.'],
    ['todo','Собрать подборку о принятии решений',['Психология'],2,'normal',''],
    ['todo','Продумать план статьи',['История'],0,'high','Тезис, два аргумента и пример.'],
    ['doing','Разобрать заметки из книги',['Книги'],1,'normal','Выбрать три мысли, к которым захочется вернуться.'],
    ['doing','Подвести итоги недели',['Личное'],-1,'high',''],
    ['done','Повторить два слова',['Словарь'],0,'normal',''],
    ['done','Обновить список чтения',['Книги'],null,'normal','']
  ])await store.add({stage,title,topics,due:delta==null?'':day(delta),priority,details});
  return store;
}

class TaskView extends ItemView {
  constructor(leaf,service){
    super(leaf);
    this.service=service;
    this.store=service.store;
    this.items=[];
    this.filter='all';
    this.query='';this.topic='';
    this.sequence=0;
    this.demo=false;
    this.drag=null;
    this.icon='kanban';
  }
  getViewType(){return VIEW}
  getDisplayText(){return 'Мои задачи'}
  getIcon(){return 'kanban'}
  async onOpen(){
    this.alive=true;
    const root=this.contentEl;
    root.replaceChildren();
    root.classList.add('ib-board');
    const page=node(root,'div','ib-workspace');
    const header=node(page,'div','ib-flex ib-header');
    const title=node(header,'div','ib-heading');
    this.dateline=node(title,'div','ib-dateline');
    this.heading=node(title,'h1','','Мои задачи');
    this.toggle=button(header,'ib-quiet','play-circle','Пример',()=>this.switchDemo());
    button(header,'mod-cta','plus','Задача',()=>this.edit(null,this.stage.value,true));
    this.banner=node(page,'div','ib-demo-note','Демонстрационная доска. Изменения в примере не сохраняются.');
    this.banner.hidden=true;
    const composer=node(page,'form','ib-compose');
    icon(composer,'circle-plus');
    this.entry=node(composer,'input');this.entry.type='text';
    this.entry.placeholder='Что нужно сделать?';
    this.entry.setAttribute('aria-label','Новая задача');
    this.entry.autocomplete='off';
    this.stage=node(composer,'select');
    this.stage.setAttribute('aria-label','Колонка для новой задачи');
    for(const k of columns)option(this.stage,k,lanes[k]);
    this.expand=button(composer,'ib-quiet','sliders-horizontal','',()=>this.edit(null,this.stage.value,true),'Срок, приоритет и описание');
    const submit=button(composer,'ib-submit','corner-down-left','',null,'Добавить задачу');
    submit.type='submit';
    composer.onsubmit=async e=>{
      e.preventDefault();
      if(this.waiting)return;
      if(!two(this.entry.value)){this.entry.focus();return}
      const original=this.entry.value;
      const cfg=newDefaults(this,this.stage.value);
      this.waiting=true;submit.disabled=true;
      try{
        const t=await this.store.add({...cfg,title:two(original)});
        if(this.entry.value===original)this.entry.value='';
        await this.saved(t,true);
        this.entry.focus();
      }catch(err){message(err)}
      finally{this.waiting=false;submit.disabled=false}
    };
    const tools=node(page,'div','ib-tools');
    this.tabs=node(tools,'div','ib-flex ib-tabs');
    this.buttons={};
    for(const [key,name] of Object.entries(filters)){
      const b=button(this.tabs,'ib-quiet','',name,()=>{this.filter=key;this.paint()});
      this.buttons[key]={b,count:node(b,'span','ib-counter')};
    }
    const right=node(tools,'div','ib-flex ib-filter');
    this.tag=node(right,'select');this.tag.setAttribute('aria-label','Тема');
    this.tag.onchange=()=>{this.topic=this.tag.value;this.paint()};
    const search=node(right,'label','ib-search');icon(search,'search');
    this.find=node(search,'input');this.find.placeholder='Поиск';this.find.type='search';
    this.find.setAttribute('aria-label','Поиск по задачам');
    this.find.oninput=()=>{this.query=this.find.value;this.paint()};
    this.resetBtn=button(right,'ib-quiet','x','',()=>{this.reset();this.paint()},'Сбросить фильтры');
    this.stats=node(page,'div','ib-sr');this.stats.setAttribute('aria-live','polite');
    this.grid=node(page,'div','ib-grid');
    this.grid.addEventListener('keydown',e=>{
      if(e.key==='Escape')this.finishDrag();
    });
    this.note=node(page,'div','ib-hint');
    this.stop=this.service.watch(()=>{if(!this.demo)this.refresh()});
    await this.refresh();
  }
  async onClose(){
    this.alive=false;
    this.stop?.();
    this.finishDrag();
    this.contentEl.replaceChildren();
  }
  reset(){
    this.filter='all';this.topic=this.query=this.find.value=this.tag.value='';
  }
  async switchDemo(){
    if(this.waiting||this.drag)return;
    const preview=!this.demo;
    this.waiting=true;
    try{
      const data=preview?await examples():this.service.store;
      if(preview)this.draft={title:this.entry.value,stage:this.stage.value};
      this.demo=preview;
      this.store=data;
      this.reset();
      this.entry.value=preview?'':this.draft.title;
      this.stage.value=preview?'inbox':this.draft.stage;
      this.heading.textContent=preview?'Пример доски':'Мои задачи';
      this.toggle.lastChild.textContent=preview?'К моим задачам':'Пример';
      this.toggle.setAttribute('aria-pressed',String(preview));
      this.banner.hidden=!preview;
      this.contentEl.classList.toggle('is-demo',preview);
      await this.refresh();
    }catch(err){message(err)}
    finally{this.waiting=false}
  }
  async refresh(){
    if(!this.alive)return;
    if(this.drag){this.deferred=true;return}
    const id=++this.sequence;
    try{
      const rows=await this.store.list();
      if(!this.alive||id!==this.sequence)return;
      if(this.drag){this.deferred=true;return}
      this.items=rows;
      const choices=unique([...rows.flatMap(t=>t.topics),this.topic]).sort((a,b)=>a.localeCompare(b,'ru'));
      this.tag.replaceChildren();
      option(this.tag,'','Все темы');
      for(const tag of choices)option(this.tag,tag,tag);
      this.tag.value=this.topic;
      this.tag.hidden=!choices.length;
      this.paint();
    }catch(e){this.note.textContent=e.message;message(e)}
  }
  async saved(task,adding=false){
    if(!this.demo)this.service.changed();
    if(adding&&!matches(task,this))this.reset();
    await this.refresh();
    if(adding){
      const lane=this.grid.querySelector('[data-lane="'+task.stage+'"]');
      const card=lane&&Array.from(lane.querySelectorAll('.ib-task')).find(n=>n.dataset.path===task.path);
      card?.scrollIntoView({block:'nearest',inline:'nearest'});
      card?.classList.add('ib-recent');
    }
  }
  edit(task=null,stage='inbox',expand=false){
    const original=this.entry.value;
    const defaults={...newDefaults(this,stage),title:expand?original:''};
    new TaskEditor(this.service,{task,defaults,store:this.store,demo:this.demo,after:async t=>{
      if(expand&&this.entry.value===original)this.entry.value='';
      await this.saved(t,!task);
    }}).open();
  }
  async change(task,patch){
    try{await this.saved(await this.store.update(task,patch))}
    catch(e){await this.refresh();throw e}
  }
  async move(task,stage,before=null){
    if(before===task.path)return;
    try{await this.saved(await this.store.move(task,stage,before))}
    catch(e){await this.refresh();throw e}
  }
  menu(e,t){
    e.preventDefault();e.stopPropagation();
    const m=new Menu();
    const act=(caption,svg,cb)=>m.addItem(item=>item.setTitle(caption).setIcon(svg).onClick(()=>run(cb)));
    act('Изменить','pencil',()=>this.edit(t));
    if(!this.demo)act('Открыть файл','file-text',async()=>{
      const f=this.app.vault.getAbstractFileByPath(t.path);
      if(f)await this.service.plugin.open(f,true);
    });
    m.addSeparator();
    for(const stage of columns.filter(k=>k!==t.stage)){
      act('В «'+lanes[stage]+'»',icons[stage],()=>this.move(t,stage));
    }
    const same=this.items.filter(x=>x.stage===t.stage);
    const pos=same.indexOf(t);
    if(pos>0)act('Выше','arrow-up',()=>this.move(t,t.stage,same[pos-1].path));
    if(pos>=0&&pos<same.length-1)act('Ниже','arrow-down',()=>this.move(t,t.stage,same[pos+2]?.path));
    if(!done(t)){
      m.addSeparator();
      act('Срок сегодня','calendar-check',()=>this.change(t,{due:day()}));
      act('Срок завтра','calendar-plus',()=>this.change(t,{due:day(1)}));
      act(t.priority==='high'?'Обычный приоритет':'Отметить важной','flag',
        ()=>this.change(t,{priority:t.priority==='high'?'normal':'high'}));
    }
    if(!e.clientX&&!e.clientY){
      const r=e.currentTarget.getBoundingClientRect();m.showAtPosition({x:r.left,y:r.bottom});
    }else m.showAtMouseEvent(e);
  }
  card(parent,t){
    const box=node(parent,'article','ib-task');
    box.dataset.path=t.path;
    box.classList.toggle('is-complete',done(t));
    const top=node(box,'div','ib-task-top');
    check(top,t,patch=>this.change(t,patch));
    const title=button(top,'ib-task-title','',t.title,()=>this.edit(t));
    title.setAttribute('aria-description','Изменить задачу');
    button(top,'ib-more','more-horizontal','',e=>this.menu(e,t),'Действия · '+t.title);
    box.oncontextmenu=e=>this.menu(e,t);
    box.onclick=e=>{if(!e.target.closest('button,input,select')&&!this.drag)this.edit(t)};
    if(t.details)node(box,'div','ib-excerpt',two(t.details).slice(0,200));
    if(t.topics.length){
      const topics=node(box,'div','ib-flex ib-tags');
      for(const topic of t.topics.slice(0,3)){
        const b=button(topics,'ib-topic','',topic,()=>{
          this.topic=this.topic===topic?'':topic;this.tag.value=this.topic;this.paint();
        });
        b.dataset.tone=String(Array.from(fold(topic)).reduce((acc,c)=>acc+c.codePointAt(0),0)%5);
      }
      if(t.topics.length>3)node(topics,'small','', '+'+(t.topics.length-3));
    }
    if(t.source){
      const src=button(box,'ib-ref','link',label(t.source),()=>{
        if(this.demo){this.edit(t);return}
        if(/^https?:\/\//i.test(t.source)){window.open(t.source,'_blank','noopener,noreferrer');return}
        const ref=t.source.slice(2,-2).split('|')[0];
        if(!this.app.metadataCache.getFirstLinkpathDest(ref.split('#')[0],t.path))return new Notice('Связанная заметка пока не создана.');
        run(()=>this.app.workspace.openLinkText(ref,t.path,'tab'));
      });
      src.title=t.source;
    }
    const foot=node(box,'div','ib-flex ib-card-foot');
    dueBadge(foot,t);
    if(!done(t)&&t.priority!=='normal'){
      const flag=node(foot,'span','ib-badge ib-'+t.priority);
      icon(flag,'flag');node(flag,'span','',t.priority==='high'?'Важно':'Не спешит');
    }
    // Let a swipe scroll the board. A native picker moves a card without dragging.
    const picker=node(box,'select','ib-touch-stage');
    picker.setAttribute('aria-label','Переместить задачу · '+t.title);
    for(const stage of columns)option(picker,stage,lanes[stage]);
    picker.value=t.stage;
    picker.onchange=async()=>{
      if(picker.disabled||picker.value===t.stage)return;
      picker.disabled=true;
      const stage=picker.value;
      try{
        await this.move(t,stage);
        new Notice('Задача перемещена в «'+lanes[stage]+'»',2000);
      }catch(error){picker.value=t.stage;message(error)}
      finally{picker.disabled=false}
    };
    // Keep the pointer inside the view, including when crossing Obsidian's other drag targets.
    let moved=false;
    box.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary||e.pointerType==='touch'||this.pick)return;
      moved=false;
      if(e.target.closest('button:not(.ib-task-title),input,select'))return;
      this.pick={box,id:e.pointerId,x:e.clientX,y:e.clientY};
      box.setPointerCapture(e.pointerId);
    };
    box.addEventListener('click',e=>{
      if(moved&&e.detail){e.preventDefault();e.stopImmediatePropagation()}
    },true);
    const active=e=>this.pick?.box===box&&this.pick.id===e.pointerId;
    box.onpointermove=e=>{
      if(!active(e))return;
      if(!this.drag){
        if(Math.hypot(e.clientX-this.pick.x,e.clientY-this.pick.y)<6)return;
        this.drag=t;moved=true;
        box.classList.add('ib-dragging');
        this.ghost=node(this.contentEl,'div','ib-floating',t.title);
        this.ghost.setAttribute('aria-hidden','true');
        const cancel=event=>{if(event.key==='Escape')this.finishDrag()};
        box.ownerDocument.addEventListener('keydown',cancel,true);
        this.pick.detach=()=>box.ownerDocument.removeEventListener('keydown',cancel,true);
      }
      e.preventDefault();
      const rect=this.contentEl.getBoundingClientRect();
      this.ghost.style.transform='translate('+(e.clientX-rect.left+12)+'px,'+(e.clientY-rect.top+9)+'px)';
      this.destination(e,true);
    };
    box.onpointerup=e=>{
      if(!active(e))return;
      const target=this.drag&&this.destination(e,false);
      this.finishDrag();
      if(target)run(()=>this.move(t,target.stage,target.ref));
    };
    box.onlostpointercapture=box.onpointercancel=e=>{if(active(e))this.finishDrag()};
    return box;
  }
  destination(e,mark){
    this.clearMarker();
    const within=r=>e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    const area=this.grid.getBoundingClientRect();
    if(!within(area))return null;
    if(mark){
      if(e.clientX<area.left+42)this.grid.scrollLeft-=15;
      if(e.clientX>area.right-42)this.grid.scrollLeft+=15;
    }
    const lane=Array.from(this.grid.children).find(l=>within(l.getBoundingClientRect()));
    if(!lane)return null;
    const stack=lane.querySelector('.ib-stack');
    const n=Array.from(stack.querySelectorAll('.ib-task:not(.ib-dragging)')).find(card=>{
      const r=card.getBoundingClientRect();return e.clientY<r.top+r.height/2;
    });
    if(mark){
      lane.classList.add('ib-drop');
      if(n)n.classList.add('ib-before');
      else stack.classList.add('ib-at-end');
      const r=stack.getBoundingClientRect();
      if(e.clientY<r.top+28)stack.scrollTop-=12;
      if(e.clientY>r.bottom-28)stack.scrollTop+=12;
    }
    return {stage:lane.dataset.lane,ref:n?.dataset.path};
  }
  clearMarker(){
    for(const cls of ['ib-before','ib-drop','ib-at-end']){
      this.grid?.querySelector('.'+cls)?.classList.remove(cls);
    }
  }
  finishDrag(){
    const pick=this.pick;
    this.pick=null;
    pick?.detach?.();
    if(pick?.box.hasPointerCapture(pick.id))pick.box.releasePointerCapture(pick.id);
    this.ghost?.remove();
    this.ghost=null;
    this.drag=null;
    this.grid?.querySelector('.ib-dragging')?.classList.remove('ib-dragging');
    this.clearMarker();
    if(this.deferred){this.deferred=false;this.refresh()}
  }
  paint(){
    if(this.pick)this.finishDrag();
    const today=day();
    const date=new Date().toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
    const tally=this.items.filter(t=>done(t)&&t.completed===today).length;
    this.dateline.textContent=date.charAt(0).toUpperCase()+date.slice(1)+(tally?'  ·  Завершено сегодня '+tally:'');
    const filtered=this.filter!=='all'||!!this.topic||!!this.query;
    this.resetBtn.hidden=!filtered;
    const all=this.items.filter(t=>matches(t,{topic:this.topic,query:this.query},today));
    for(const [k,{b,count}] of Object.entries(this.buttons)){
      b.setAttribute('aria-pressed',String(this.filter===k));
      count.textContent=String(all.filter(t=>matches(t,{filter:k},today)).length);
    }
    const rows=all.filter(t=>matches(t,{filter:this.filter},today));
    this.stats.textContent='Показано задач · '+rows.length;
    const scroll=Array.from(this.grid.children,n=>n.querySelector('.ib-stack')?.scrollTop||0);
    const left=this.grid.scrollLeft;
    this.grid.replaceChildren();
    for(const [i,k] of columns.entries()){
      const items=rows.filter(t=>t.stage===k);
      const lane=node(this.grid,'section','ib-lane');lane.dataset.lane=k;
      const head=node(lane,'div','ib-flex ib-lane-head');
      icon(head,icons[k]);
      const name=node(head,'h2','',lanes[k]);name.id='ib-lane-'+(++serial);
      lane.setAttribute('aria-labelledby',name.id);
      node(head,'span','ib-counter',String(items.length));
      button(head,'ib-quiet','plus','',()=>this.edit(null,k),'Добавить в «'+lanes[k]+'»');
      const stack=node(lane,'div','ib-stack');
      for(const t of items)this.card(stack,t);
      if(!items.length){
        const empty=button(stack,'ib-empty',icons[k],filtered?'Нет совпадений':({
          inbox:'Записать задачу',todo:'Запланировать',doing:'Взять в работу',done:'Завершённые задачи'
        })[k],()=>this.edit(null,k));
        empty.title='Добавить в «'+lanes[k]+'»';
        empty.setAttribute('aria-label',empty.title);
      }else button(stack,'ib-new','plus','Добавить',()=>this.edit(null,k));
      stack.scrollTop=scroll[i]||0;
    }
    this.grid.scrollLeft=left;
    this.note.textContent=filtered&&!rows.length?'Попробуйте убрать фильтры.':
      this.items.length?'Перетаскивайте карточки или меняйте колонку через меню «…».':
      'Введите задачу и нажмите Enter. В «Примере» можно попробовать доску без сохранения.';
  }
}

class BoardService {
  constructor(plugin){
    this.plugin=plugin;
    this.store=new BoardStore(plugin);
    this.listeners=new Set();
    this.today=day();
  }
  setup(){
    const plugin=this.plugin;
    plugin.registerView(VIEW,leaf=>new TaskView(leaf,this));
    plugin.addRibbonIcon('kanban','Второй мозг · Мои задачи',()=>run(()=>this.open()));
    plugin.addCommand({id:'tasks',name:'Открыть канбан задач',callback:()=>run(()=>this.open())});
    plugin.addCommand({id:'add-task',name:'Добавить задачу',callback:()=>this.edit()});
    plugin.addCommand({id:'linked-task',name:'Создать задачу из заметки или выделения',editorCallback:(editor,view)=>{
      const txt=editor.getSelection().trim().replace(/^\s*[-*]\s+\[[ xX]\]\s+/,'');
      const [first,...rest]=txt.split(/\r?\n/);
      this.edit({title:first||'',details:rest.join('\n'),source:view.file?noteLink(view.file):''});
    }});
    for(const name of ['create','modify','rename','delete']){
      plugin.registerEvent(plugin.app.vault.on(name,(file,oldPath)=>{
        if([file?.path,oldPath].some(p=>typeof p==='string'&&/(?:^|\/)tasks(?:\/|$)/.test(p)))this.changed();
      }));
    }
    plugin.registerInterval(window.setInterval(()=>{
      if(day()!==this.today){this.today=day();this.changed()}
    },60000));
    plugin.register(()=>{clearTimeout(this.timer);this.listeners.clear()});
    plugin.registerMarkdownCodeBlockProcessor('second-brain-plan',(source,container,ctx)=>{
      const [start,stop]=source.trim().split(/\s+/);
      if(![start,stop].every(s=>/^\d{4}-\d\d-\d\d$/.test(s)))return;
      this.summary(container,ctx,start,stop);
    });
  }
  edit(defaults={}){
    try{this.plugin.base();new TaskEditor(this,{defaults}).open()}
    catch(e){message(e)}
  }
  async open(){
    const workspace=this.plugin.app.workspace;
    let leaf=workspace.getLeavesOfType(VIEW)[0];
    if(!leaf){
      leaf=workspace.getLeaf('tab');
      await leaf.setViewState({type:VIEW,active:true});
    }
    await workspace.revealLeaf(leaf);
    if(leaf.view instanceof TaskView)await leaf.view.refresh();
  }
  watch(fn){this.listeners.add(fn);return ()=>this.listeners.delete(fn)}
  changed(){
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{for(const fn of this.listeners)fn()},120);
  }
  summary(container,ctx,start='',stop=''){
    const home=!start;
    const section=node(container,'div','ib-summary');
    const child=new MarkdownRenderChild(section);
    ctx.addChild(child);
    let version=0;
    const paint=async()=>{
      const v=++version;
      const tasks=await this.store.list();
      if(v!==version)return;
      const rows=agenda(tasks,start||day(),stop||day(1),home);
      section.replaceChildren();
      const head=node(section,'div','ib-flex ib-summary-head');
      button(head,'ib-quiet','kanban',home?'Мои задачи':'Доска задач',()=>run(()=>this.open()));
      const late=rows.filter(t=>!done(t)&&t.due&&t.due<day()).length;
      if(late)node(head,'span','ib-badge ib-late','Просрочено · '+late);
      button(head,'ib-quiet','plus','Задача',()=>this.edit({due:start||''}));
      if(!rows.length){
        node(section,'div','ib-muted',home?'Нет срочных задач. Новые дела можно отправить во «Входящие».':'Нет задач на этот период.');
        return;
      }
      for(const task of rows.slice(0,home?4:rows.length)){
        const row=node(section,'div','ib-flex ib-summary-line');
        check(row,task,async patch=>{try{await this.store.update(task,patch)}finally{this.changed()}});
        button(row,'ib-quiet ib-short-title','',task.title,()=>new TaskEditor(this,{task}).open());
        if(!task.due&&!done(task))node(row,'span','ib-badge',lanes[task.stage]);
        else dueBadge(row,task);
      }
      if(home&&rows.length>4)button(section,'ib-quiet','arrow-right','Ещё на доске · '+(rows.length-4),()=>run(()=>this.open()));
    };
    const refresh=()=>paint().catch(e=>{section.textContent=e.message});
    const stopWatching=this.watch(refresh);
    child.register(()=>{version++;stopWatching()});
    return refresh();
  }
}
module.exports={BoardService,TaskView,TaskEditor,matches,agenda,examples};
