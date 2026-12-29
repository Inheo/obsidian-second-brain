'use strict';
const {GitHub,target}=require('./github');
const {ROOT,kind,inspect,exchange,fingerprint,download,replace,present,decode,getText,guard}=require('./exchange');

const STORE='inheo-second-brain-sync-v2';
const labelError=e=>e instanceof Error?e.message:'Обмен не завершён.';
class Sync {
  constructor(plugin,request){
    this.plugin=plugin;this.app=plugin.app;this.vault=this.app.vault;
    this.client=new GitHub(this.app,request);
    this.listeners=new Set();
    this.state=this.app.loadLocalStorage(STORE)||{};
    this.status=this.state.config?(this.state.auto?'Ожидание обмена':'Автообмен выключен'):'Подключить GitHub';
  }
  setup(){
    const plugin=this.plugin;
    const wake=()=>{if(!document.hidden)this.schedule(800)};
    this.app.workspace.onLayoutReady(()=>{
      if(this.closed)return;
      wake();
      for(const event of ['create','modify','delete','rename']){
        plugin.registerEvent(this.vault.on(event,(file,old)=>{
          if([file?.path,old].some(p=>typeof p==='string'&&p.startsWith(ROOT)&&kind(p.slice(ROOT.length))==='text')){
            this.changed();
          }
        }));
      }
      plugin.registerDomEvent(document,'visibilitychange',wake);
      plugin.registerDomEvent(window,'online',wake);
      plugin.registerInterval(window.setInterval(()=>{if(!document.hidden&&!this.timer)wake()},60000));
    });
    plugin.register(()=>{
      this.closed=true;this.client.epoch++;
      clearTimeout(this.timer);this.listeners.clear();
    });
  }
  persist(state){
    this.app.saveLocalStorage(STORE,state);
    this.state=state;
  }
  watch(fn){this.listeners.add(fn);return ()=>this.listeners.delete(fn)}
  notify(text,error=false){
    this.status=text;this.failed=error;
    for(const fn of this.listeners)fn();
  }
  changed(){
    if(this.closed||(!this.state.config&&!this.busy))return;
    this.dirty=true;
    if(!this.busy&&!this.failed)this.notify(this.state.auto?'Изменения ждут отправки':'Изменения на устройстве · автообмен выключен');
    this.schedule(4800);
  }
  schedule(ms){
    if(this.closed||!this.state.config||!this.state.auto)return;
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>{
      this.timer=null;
      if(this.busy||document.hidden||!this.state.auto)return;
      this.run().catch(()=>{});
    },ms);
  }
  auto(enabled){
    this.persist({...this.state,auto:enabled});
    clearTimeout(this.timer);this.timer=null;
    this.notify(enabled?'Автообмен включён':'Автообмен выключен');
    if(enabled)this.schedule(400);
  }
  disconnect(){
    if(this.busy)throw Error('Дождитесь окончания обмена.');
    clearTimeout(this.timer);this.timer=null;
    this.dirty=false;
    this.persist({});
    this.client.clear();
    this.notify('Подключить GitHub');
  }
  async preview(config){
    if(this.state.config)throw Error('Хранилище уже подключено.');
    target(config);
    const plan=await inspect(this.vault,this.client,config);
    if(!plan.actions.length)throw Error('Не найдены заметки. Проверьте репозиторий или создайте папку Notes на главной.');
    return {config,actions:plan.actions.map(({path,op})=>({path,op})),signature:fingerprint(plan),
      checkout:await this.vault.adapter.exists(ROOT+'.git'),attachments:plan.attachments.length};
  }
  async run(options={}){
    if(this.closed||this.busy)throw Error('Обмен уже идёт или плагин закрыт.');
    const {initial,choice}=options;
    const state=this.state;
    const config=state.config||initial?.config;
    if(!config||!!state.config===!!initial)throw Error('Проверьте подключение.');
    if(initial&&!initial.signature)throw Error('Сначала проверьте список файлов.');
    clearTimeout(this.timer);this.timer=null;
    this.busy=true;this.dirty=false;
    this.notify('Сверяю версии…');
    try{
      const result=await exchange(this.vault,this.client,config,state.base||{},{
        choice,preview:initial?.signature,stopped:()=>this.closed,
        progress:(n,total)=>this.notify('Получено · '+n+' из '+total)
      });
      if(this.closed)return;
      const {head,base,conflicts,pushed,pulled,attachments}=result;
      this.persist({config,head,base,conflicts,auto:initial?true:state.auto,last:Date.now(),pushed,pulled,
        attachments:attachments.map(({path,size,sha})=>({path,size,sha}))});
      this.notify(conflicts.length?'Нужен выбор · '+conflicts.length:
        this.dirty&&this.state.auto?'Проверяю последние изменения…':'Синхронизировано');
      if(initial||pulled||pushed)this.plugin.home.notify();
      return result;
    }catch(e){this.notify(labelError(e),true);throw e}
    finally{
      this.busy=false;
      if(this.dirty)this.schedule(1200);
      for(const fn of this.listeners)fn();
    }
  }
  async compare(item){
    const original=await present(this.vault,item.path);
    await this.client.verify(this.state.config);
    const other=item.remote?await getText(this.client,this.state.config,item.path,item.remote):null;
    return {original,other};
  }
  async attachment(entry){
    return download(this.vault,this.client,this.state.config,entry);
  }
  async history(path){
    if(kind(path)!=='text'||!this.state.config)throw Error('Выберите заметку.');
    return this.client.history(this.state.config,path);
  }
  async version(path,commit){
    const current=await present(this.vault,path);
    const value=decode(path,await this.client.historicalBlob(this.state.config,path,commit));
    return {path,current,value};
  }
  async restore(version){
    if(this.busy)throw Error('Идёт обмен. Попробуйте ещё раз.');
    await guard(this.vault);
    await replace(this.vault,version.path,version.current,version.value,true);
    this.schedule(3000);
    this.notify('Версия восстановлена локально');
  }
}
module.exports={Sync,STORE};
