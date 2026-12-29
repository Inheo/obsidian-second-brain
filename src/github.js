'use strict';
// This is a public OAuth client. Never ship a client secret or a private key.
const DEFAULT_CLIENT='Iv23li2t4l7DJEdHpPtf';
const SECRET='inheo-second-brain-github';
const API='https://api.github.com';
const LOGIN='https://github.com/login/';
const appPage='https://github.com/Inheo/obsidian-second-brain';
const registration='https://github.com/settings/apps/new?url='+encodeURIComponent(appPage)+'&contents=write&public=false&webhook_active=false';
const loggedOut=()=>new Error('Нужно войти в GitHub.');
const stale=()=>new Error('Ветка изменилась. Повторите обмен, чтобы получить новые правки.');
const enc=encodeURIComponent;
const clientValid=id=>/^(?:Iv[0-9a-zA-Z]{10,30}|Iv1\.[a-f0-9]{16}|[a-f0-9]{20})$/.test(id);
function target(config){
  if(!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(config?.repo)||/\/\.{1,2}$/.test(config.repo)||
     !Number.isSafeInteger(config.id)||config.id<=0||!config.branch||/[\\?#\s~:*[\]^\x00-\x1f]/.test(config.branch)||
     config.branch.includes('..')||config.branch.split('/').some(s=>!s||s.startsWith('.')))throw Error('Проверьте репозиторий и ветку.');
  return '/repos/'+config.repo;
}
function oid(id){
  if(!/^[0-9a-f]{40}$/.test(id))throw Error('GitHub вернул некорректную версию файла.');
  return id;
}
function error(status){
  if(status===401)return loggedOut();
  if(status===409||status===422)return stale();
  if(status===403||status===429)return Error('GitHub ограничил запросы. Проверьте права Contents и повторите позже.');
  if(status===404)return Error('Проверьте ветку и доступ GitHub App к репозиторию.');
  return Error('GitHub недоступен ('+status+'). Правки остаются на устройстве.');
}
class GitHub {
  constructor(app,request){
    this.app=app;this.request=request;this.epoch=0;
  }
  session(){
    try{
      const data=JSON.parse(this.app.secretStorage.getSecret(SECRET)||'null');
      if(data?.access&&clientValid(data.client))return data;
    }catch{}
    return null;
  }
  clear(){
    ++this.epoch;
    this.app.secretStorage.setSecret(SECRET,'');
    if(this.session())throw Error('Очистите секрет '+SECRET+' в связке ключей Obsidian.');
  }
  save(client,data,epoch){
    if(epoch!==this.epoch||!data?.access_token)throw loggedOut();
    const session={client,access:data.access_token,refresh:data.refresh_token||'',
      expires:data.expires_in?Date.now()+1000*data.expires_in:0};
    this.app.secretStorage.setSecret(SECRET,JSON.stringify(session));
    if(this.session()?.access!==session.access)throw Error('Obsidian не сохранил доступ. Проверьте связку ключей.');
    return session;
  }
  async send(options){
    try{return await this.request({...options,throw:false})}
    catch{throw Error('Нет связи с GitHub. Локальные правки сохранены. Повторим после подключения.')}
  }
  async oauth(endpoint,data){
    const res=await this.send({url:LOGIN+endpoint,method:'POST',
      headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams(data).toString()});
    if(res.status!==200)throw error(res.status);
    return res.json;
  }
  async begin(client){
    if(!this.app.secretStorage?.setSecret)throw Error('Обновите Obsidian до 1.11.4 или новее.');
    if(!clientValid(client))throw Error('Нужен Client ID из настроек GitHub App. Секреты вводить не нужно.');
    const epoch=++this.epoch;
    const d=await this.oauth('device/code',{client_id:client});
    if(!d.device_code||!d.user_code||d.verification_uri!=='https://github.com/login/device')throw Error('Проверьте Client ID и Enable Device Flow в настройках GitHub App.');
    return {client,epoch,device:d.device_code,code:d.user_code,url:d.verification_uri,
      delay:Math.max(5,Number(d.interval)||5)*1000,expires:Date.now()+Number(d.expires_in)*1000};
  }
  async poll(flow){
    if(flow.epoch!==this.epoch||Date.now()>=flow.expires)throw Error('Код истёк. Начните вход заново.');
    const data=await this.oauth('oauth/access_token',{client_id:flow.client,device_code:flow.device,
      grant_type:'urn:ietf:params:oauth:grant-type:device_code'});
    if(data.error==='slow_down'){flow.delay+=5000;return false}
    if(data.error==='authorization_pending')return false;
    if(data.error)throw Error('Вход отменён или код больше не действует. Повторите вход.');
    this.save(flow.client,data,flow.epoch);
    return true;
  }
  async token(force=false){
    const session=this.session();
    if(!session)throw loggedOut();
    if(!force&&(!session.expires||session.expires>Date.now()+120000))return session.access;
    if(!session.refresh)throw loggedOut();
    if(!this.renewing){
      const epoch=this.epoch;
      this.renewing=this.oauth('oauth/access_token',{client_id:session.client,grant_type:'refresh_token',
        refresh_token:session.refresh}).then(d=>this.save(session.client,d,epoch).access).finally(()=>{this.renewing=null});
    }
    return this.renewing;
  }
  async api(path,method='GET',body,binary=false){
    if(!path.startsWith('/')||path.startsWith('//'))throw Error('Некорректный адрес API.');
    const call=async force=>{
      const token=await this.token(force);
      const opts={url:API+path,method,headers:{Authorization:'Bearer '+token,
        Accept:binary?'application/vnd.github.raw+json':'application/vnd.github+json',
        'X-GitHub-Api-Version':'2022-11-28'}};
      if(body!==undefined){opts.contentType='application/json';opts.body=JSON.stringify(body)}
      return this.send(opts);
    };
    let res=await call(false);
    if(res.status===401&&this.session()?.refresh)res=await call(true);
    if(res.status<200||res.status>=300)throw error(res.status);
    return binary?res.arrayBuffer:res.json;
  }
  async pages(path,key){
    const rows=[];
    for(let i=1;i<=100;i++){
      const data=await this.api(path+'?per_page=100&page='+i);
      rows.push(...data[key]);
      if(data[key].length<100)return rows;
    }
    throw Error('Слишком много репозиториев для одного подключения.');
  }
  async repositories(){
    const results=[];
    for(const inst of await this.pages('/user/installations','installations')){
      if(inst.suspended_at||inst.permissions?.contents!=='write'||!Number.isSafeInteger(inst.id))continue;
      for(const r of await this.pages('/user/installations/'+inst.id+'/repositories','repositories')){
        if(r.private&&!r.archived&&r.permissions?.push!==false)
          results.push({id:r.id,repo:r.full_name,branch:r.default_branch});
      }
    }
    return results.sort((a,b)=>a.repo.localeCompare(b.repo));
  }
  async verify(config){
    const r=await this.api(target(config));
    if(r.id!==config.id||r.full_name!==config.repo||r.private!==true||r.archived)
      throw Error('Репозиторий сменился, стал публичным или архивирован. Обмен остановлен.');
  }
  async snapshot(config){
    const root=target(config);
    await this.verify(config);
    const branch=await this.api(root+'/branches/'+enc(config.branch));
    if(branch.name&&branch.name!==config.branch)throw Error('Ветка переименована. Проверьте подключение.');
    const head=oid(branch.commit.sha),tree=oid(branch.commit.commit.tree.sha);
    const list=await this.api(root+'/git/trees/'+tree+'?recursive=1');
    if(list.truncated||list.sha!==tree||!Array.isArray(list.tree))throw Error('GitHub вернул неполное дерево. Обмен остановлен.');
    return {head,tree,entries:list.tree};
  }
  blob(config,sha){return this.api(target(config)+'/git/blobs/'+oid(sha),'GET',undefined,true)}
  async commit(config,snapshot,changes){
    const root=target(config);
    await this.verify(config);
    const tree=await this.api(root+'/git/trees','POST',{base_tree:oid(snapshot.tree),tree:changes});
    const commit=await this.api(root+'/git/commits','POST',{message:'Второй мозг · обмен заметками',
      tree:oid(tree.sha),parents:[oid(snapshot.head)]});
    const ref=await this.api(root+'/git/refs/heads/'+config.branch.split('/').map(enc).join('/'),'PATCH',
      {sha:oid(commit.sha),force:false});
    if(ref.object?.sha!==commit.sha)throw stale();
    return commit.sha;
  }
  async history(config,path){
    await this.verify(config);
    const rows=await this.api(target(config)+'/commits?sha='+enc(config.branch)+'&per_page=15&path='+enc(path));
    return rows.map(r=>({sha:oid(r.sha),time:r.commit.author?.date||r.commit.committer.date}));
  }
  async historicalBlob(config,path,commit){
    const file=await this.api(target(config)+'/contents/'+path.split('/').map(enc).join('/')+'?ref='+oid(commit));
    if(file.path!==path||file.type!=='file'||file.size>2*1024*1024)throw Error('В этой версии нет доступного текста.');
    return this.blob(config,file.sha);
  }
}
module.exports={GitHub,DEFAULT_CLIENT,SECRET,registration,target,oid};
