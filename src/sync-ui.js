'use strict';
const {Modal,Notice,PluginSettingTab,requestUrl}=require('obsidian');
const {Sync}=require('./sync');
const {DEFAULT_CLIENT,registration}=require('./github');
const {ROOT,kind}=require('./exchange');

const make=(parent,tag,text='',cls='')=>{
  const e=parent.ownerDocument.createElement(tag);
  e.className=cls;e.textContent=text;parent.append(e);return e;
};
const hint=(parent,text)=>make(parent,'p',text,'gs-note');
const row=parent=>make(parent,'div','','gs-row');
function link(parent,title,url){
  const a=make(parent,'a',title);a.href=url;a.rel='noopener noreferrer';a.target='_blank';return a;
}
function action(parent,text,fn,primary=false){
  const b=make(parent,'button',text,primary?'mod-cta':'');
  b.type='button';
  b.onclick=async()=>{
    if(b.disabled)return;
    b.disabled=true;
    try{await fn()}catch(err){new Notice(err.message,8500)}
    finally{b.disabled=false}
  };
  return b;
}
function input(parent,title,tag='input'){
  const group=make(parent,'label','','gs-label');
  make(group,'span',title);
  const control=make(group,tag);control.setAttribute('aria-label',title);
  return control;
}
function panel(parent,title){
  const pane=make(parent,'section','','gs-panel');make(pane,'h3',title);return pane;
}
function summary(s){
  if(s.busy)return s.status;
  if(s.failed)return 'Проверить обмен';
  if(!s.state.config)return 'Подключить GitHub';
  const n=s.state.conflicts?.length;
  if(n)return 'Нужен выбор · '+n;
  if(!s.state.auto)return 'На паузе';
  if(s.dirty)return 'Ожидает обмена';
  return s.state.last?'Обмен · '+new Date(s.state.last).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}):'GitHub';
}
function statusButton(root,service,session){
  const b=action(root,'',()=>service.open());
  b.className='hm-btn hm-link gs-status';
  b.setAttribute('aria-label','Синхронизация с GitHub');
  const paint=()=>{
    b.textContent=summary(service);
    b.title=service.status;
    b.classList.toggle('gs-alert',!!(service.failed||service.state.conflicts?.length));
    b.classList.toggle('gs-ok',!!(service.state.config&&service.state.auto&&!service.busy&&!service.dirty&&!service.failed&&!service.state.conflicts?.length));
  };
  session.stopSync?.();session.stopSync=service.watch(paint);paint();
}
class Connect extends Modal{
  constructor(service){
    super(service.app);this.s=service;
  }
  onOpen(){
    this.alive=true;this.modalEl.classList.add('gs-modal');this.contentEl.classList.add('gs-sync');
    this.setTitle('Синхронизация с GitHub');this.render();
  }
  onClose(){
    this.alive=false;this.stop?.();clearTimeout(this.timer);
    if(this.flow)this.s.client.epoch++;
    this.contentEl.replaceChildren();
  }
  beginPage(){
    this.stop?.();this.stop=null;
    clearTimeout(this.timer);
    this.contentEl.replaceChildren();
    return this.contentEl;
  }
  render(){
    const s=this.s,c=s.client;
    if(!c.session())return this.login();
    if(!s.state.config)return this.selectRepo();
    this.dashboard();
  }
  login(){
    const root=this.beginPage(),client=this.s.client;
    const desc=panel(root,'Подключить хранилище');
    hint(desc,'Файлы будут храниться в папке Notes. Приложение по умолчанию предназначено для аккаунта Inheo. Для другого аккаунта откройте «Своё приложение GitHub» и укажите свой Client ID.');
    const extra=make(desc,'details');
    make(extra,'summary',DEFAULT_CLIENT?'Своё приложение GitHub':'Настроить GitHub App один раз');
    extra.open=!DEFAULT_CLIENT;
    if(!DEFAULT_CLIENT)hint(extra,'Если приложение уже создано, вставьте его Client ID на этом устройстве.');
    link(extra,'Как подключить свой репозиторий ↗','https://github.com/Inheo/obsidian-second-brain#github-app');
    link(extra,'Зарегистрировать приложение на GitHub ↗',registration);
    hint(extra,'Задайте имя. Включите Enable Device Flow, отключите Webhook. Выберите Contents → Read and write и Only on this account. В Install App разрешите только репозиторий заметок.');
    const id=input(extra,'Client ID приложения');
    id.value=client.session()?.client||DEFAULT_CLIENT;id.placeholder='Iv…';id.autocomplete='off';id.spellcheck=false;
    hint(extra,'Нужен публичный идентификатор. Не вставляйте секрет, токен или ключ.');
    const enter=action(desc,'Войти через GitHub',async()=>{
      const flow=await client.begin(id.value.trim());
      if(this.alive)this.authorize(flow);
    },true);
    if(!this.s.app.secretStorage?.setSecret){
      enter.disabled=true;hint(desc,'Для входа нужен Obsidian 1.11.4 или новее.');
    }
    hint(root,'Доступ сохраняется в связке ключей Obsidian на этом устройстве. Устанавливайте только доверенные плагины.');
  }
  authorize(flow){
    const root=this.beginPage(),client=this.s.client;
    this.flow=flow;
    const pane=panel(root,'Подтвердите вход');
    hint(pane,'Введите этот код на github.com и вернитесь в Obsidian. Не передавайте код другим людям.');
    const code=make(pane,'code',flow.code,'gs-code');
    if(code.ownerDocument.defaultView?.navigator.clipboard?.writeText){
      action(pane,'Скопировать код',async()=>{
        try{await code.ownerDocument.defaultView.navigator.clipboard.writeText(flow.code);new Notice('Код скопирован')}
        catch{throw Error('Выделите код и скопируйте его вручную.')}
      });
    }
    link(pane,'Открыть GitHub для ввода кода ↗',flow.url);
    const status=hint(pane,'Жду подтверждения…');
    const tick=async()=>{
      if(!this.alive||this.flow!==flow)return;
      try{
        const ok=await client.poll(flow);
        if(!this.alive||this.flow!==flow)return;
        if(ok){this.flow=null;return this.render()}
        this.timer=setTimeout(tick,flow.delay);
      }catch(e){
        if(!this.alive||this.flow!==flow)return;
        status.textContent=e.message;
        action(pane,'Начать заново',()=>{this.flow=null;this.login()});
      }
    };
    this.timer=setTimeout(tick,flow.delay);
    action(root,'Отмена',()=>{this.flow=null;client.epoch++;this.login()});
  }
  async selectRepo(){
    const root=this.beginPage(),s=this.s;
    const pane=panel(root,'Приватный репозиторий');
    const msg=hint(pane,'Получаю список…');
    const controls=row(root);
    action(controls,'Обновить список',()=>this.selectRepo());
    action(controls,'Выйти',()=>{s.disconnect();this.render()});
    try{
      const repos=await s.client.repositories();
      if(!this.alive||!pane.isConnected)return;
      if(!repos.length){
        msg.textContent='Доступных приватных репозиториев для записи нет. Установите GitHub App в свой аккаунт и разрешите доступ к папке с заметками на GitHub.';
        link(pane,'Проверить доступ приложений ↗','https://github.com/settings/installations');
        return;
      }
      msg.textContent='Выберите репозиторий заметок. Перед отправкой увидите список изменений.';
      const list=input(pane,'Репозиторий','select');
      for(const [i,r] of repos.entries())make(list,'option',r.repo).value=String(i);
      const branch=input(pane,'Ветка');
      list.onchange=()=>{branch.value=repos[Number(list.value)].branch};
      list.value='0';list.onchange();
      action(pane,'Проверить файлы',async()=>{
        const conf={...repos[Number(list.value)],branch:branch.value.trim()};
        msg.textContent='Сверяю версии без записи…';
        try{
          const plan=await s.preview(conf);
          if(this.alive&&pane.isConnected)this.preview(plan);
        }catch(e){msg.textContent=e.message;msg.classList.add('gs-alert')}
      },true);
    }catch(e){if(this.alive)msg.textContent=e.message}
  }
  preview(plan){
    const root=this.beginPage(),s=this.s;
    const pane=panel(root,plan.config.repo+' · '+plan.config.branch);
    hint(pane,'Заметки Markdown, шаблоны, задачи и прогресс из папки Notes. Скрытые папки, код и настройки плагинов не синхронизируются.');
    for(const [op,title] of [['pull','Получить'],['push','Отправить'],['same','Уже совпадают'],['conflict','Потребуется выбор']]){
      const files=plan.actions.filter(a=>a.op===op);
      if(!files.length)continue;
      const d=make(pane,'details');
      make(d,'summary',title+' · '+files.length);
      d.open=op==='push';
      const box=make(d,'div','','gs-files');
      for(const f of files)make(box,'div',f.path);
    }
    if(plan.attachments)hint(pane,'Вложения по запросу · '+plan.attachments);
    if(plan.checkout)hint(pane,'Здесь уже есть клон Git. Встроенный обмен меняет файлы через API, локальная ветка .git останется на прежнем коммите. Не запускайте здесь другой клиент Git параллельно.');
    hint(root,'После подключения обмен запускается при открытии, возврате в приложение, после правок и раз в минуту. Прежде чем продолжить, отключите другие способы обмена этой папки.');
    const bar=row(root);
    action(bar,'Назад',()=>this.selectRepo());
    action(bar,'Подключить и синхронизировать',async()=>{
      this.working();
      try{await s.run({initial:plan})}
      catch(e){if(this.alive)await this.selectRepo();throw e}
      if(this.alive)this.render();
    },true);
  }
  working(){
    const root=this.beginPage();
    const status=hint(root,'Сверяю версии…');
    this.stop=this.s.watch(()=>{status.textContent=this.s.status});
  }
  dashboard(){
    const root=this.beginPage(),s=this.s,state=s.state;
    const config=state.config;
    const pane=panel(root,config.repo+' · '+config.branch);
    const status=hint(pane,s.status);
    const stats=hint(pane,'');
    const tools=row(pane);
    const run=action(tools,'Синхронизировать',async()=>{
      try{await s.run()}finally{if(this.alive)this.render()}
    },true);
    const toggle=action(tools,state.auto?'Пауза':'Включить автообмен',()=>{
      s.auto(!s.state.auto);this.render();
    });
    const details=make(root,'div','','gs-stack');
    let shown=null;
    const update=()=>{
      status.textContent=s.status;
      status.classList.toggle('gs-alert',!!s.failed);
      const v=s.state;
      run.disabled=toggle.disabled=!!s.busy;
      if(!v.config||shown===v)return;
      shown=v;
      stats.textContent='Последний обмен · '+new Date(v.last).toLocaleString('ru-RU')+' · ↓ '+v.pulled+'   ↑ '+v.pushed;
      details.replaceChildren();
      if(v.conflicts.length){
        const issues=panel(details,'Нужен выбор · '+v.conflicts.length);
        for(const c of v.conflicts)action(issues,c.path,()=>this.compare(c));
      }
      const actions=row(details);
      action(actions,'История файлов',()=>this.history());
      if(v.attachments.length)action(actions,'Вложения · '+v.attachments.length,()=>this.attachments());
    };
    this.stop=s.watch(update);update();
    hint(root,'На iPhone перед закрытием дождитесь окончания обмена. При отсутствии сети новые правки останутся в папке Notes.');
    const bar=row(root);
    action(bar,'Войти заново',()=>{if(s.busy)throw Error('Дождитесь окончания обмена.');this.login()});
    action(bar,'Отключить',()=>{
      if(s.busy)throw Error('Дождитесь окончания обмена.');
      const pane=panel(this.beginPage(),'Отключить это устройство?');
      hint(pane,'Обмен остановится, локальный доступ будет удалён из связки ключей. Все файлы останутся на месте.');
      link(pane,'Управление разрешениями GitHub ↗','https://github.com/settings/apps/authorizations');
      action(pane,'Отключить это устройство',()=>{s.disconnect();this.render()});
      action(pane,'Назад',()=>this.render());
    });
  }
  async compare(item){
    const s=this.s;
    const pair=await s.compare(item);
    if(!this.alive)return;
    const pane=panel(this.beginPage(),item.path);
    hint(pane,'Сохраните нужную версию. Перед заменой или удалением другая копия попадёт в «Второй мозг — копии» за пределами Notes.');
    for(const [take,name,text] of [['local','Устройство',pair.original],['remote','GitHub',pair.other]]){
      const section=make(pane,'section');
      make(section,'strong',name);
      make(section,'pre',text===null?'Файл удалён':text);
      action(section,text===null?'Подтвердить удаление':'Оставить версию · '+name,async()=>{
        this.working();
        try{await s.run({choice:{...item,take}})}finally{if(this.alive)this.render()}
      });
    }
    action(pane,'Решить позже',()=>this.render());
  }
  attachments(){
    const s=this.s,pane=panel(this.beginPage(),'Вложения из GitHub');
    hint(pane,'PDF и обложки скачиваются по нажатию. Существующие файлы остаются на месте.');
    for(const file of s.state.attachments){
      action(pane,file.path+' · '+(file.size/1048576).toFixed(1)+' МБ',async()=>{
        const ref=s.vault.getAbstractFileByPath(ROOT+file.path)||await s.attachment(file);
        this.close();await s.plugin.open(ref,true);
      });
    }
    action(pane,'Назад',()=>this.render());
  }
  history(){
    const s=this.s,pane=panel(this.beginPage(),'История файлов');
    const options=input(pane,'Заметка или прогресс','select');
    const paths=Object.keys(s.state.base).filter(path=>kind(path)==='text').sort();
    for(const p of paths)make(options,'option',p).value=p;
    const active=this.app.workspace.getActiveFile()?.path;
    if(active?.startsWith(ROOT)&&paths.includes(active.slice(ROOT.length)))options.value=active.slice(ROOT.length);
    const list=make(pane,'div','','gs-stack');
    options.onchange=()=>list.replaceChildren();
    action(pane,'Показать версии',async()=>{
      list.replaceChildren();const path=options.value;
      const data=await s.history(path);
      if(path!==options.value)return;
      if(!data.length)hint(list,'Нет изменений в этой ветке.');
      for(const entry of data)action(list,new Date(entry.time).toLocaleString('ru-RU')+' · '+entry.sha.slice(0,7),async()=>{
        const v=await s.version(path,entry.sha);
        if(!this.alive)return;
        const view=panel(this.beginPage(),path);
        make(view,'pre',v.value);
        if(v.value.replace(/\r\n/g,'\n')===v.current?.replace(/\r\n/g,'\n'))hint(view,'Совпадает с текущей версией.');
        else{
          hint(view,'Текущий файл будет скопирован в «Второй мозг — копии». Восстановленная версия попадёт в следующий обмен.');
          action(view,'Восстановить эту версию',async()=>{await s.restore(v);this.render()},true);
        }
        action(view,'Назад',()=>this.history());
      });
    });
    pane.insertBefore(pane.lastChild,list);
    action(pane,'Назад',()=>this.render());
  }
}
function setupSync(plugin){
  if(!plugin.app.loadLocalStorage||!plugin.addSettingTab||!PluginSettingTab)return;
  const s=plugin.sync=new Sync(plugin,requestUrl);
  s.open=()=>new Connect(s).open();
  s.button=(root,session)=>statusButton(root,s,session);
  s.setup();
  plugin.addCommand({id:'github',name:'Синхронизация с GitHub',callback:s.open});
  plugin.addCommand({id:'exchange',name:'Синхронизировать сейчас',callback:()=>{
    if(!s.state.config)return s.open();
    s.run().then(()=>new Notice(s.status),e=>new Notice(e.message));
  }});
  class Settings extends PluginSettingTab{
    display(){
      this.stop?.();
      const root=this.containerEl;
      root.replaceChildren();root.classList.add('gs-sync');
      const p=panel(root,'Синхронизация с GitHub');
      const description=hint(p,'');
      const button=action(p,'Настроить обмен',s.open,true);
      const paint=()=>{
        const c=s.state.config;
        description.textContent=c?c.repo+' · '+c.branch+' · '+s.status:'Подключите приватный репозиторий, чтобы продолжить на другом устройстве.';
        button.textContent=c?'Открыть синхронизацию':'Настроить обмен';
      };
      this.stop=s.watch(paint);paint();
    }
    hide(){this.stop?.();this.stop=null}
  }
  plugin.addSettingTab(new Settings(plugin.app,plugin));
}
module.exports={setupSync,Connect,summary};
