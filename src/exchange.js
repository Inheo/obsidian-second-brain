'use strict';
const {oid}=require('./github');
const {locate}=require('./storage');

const LIMIT=2*1024*1024;
const ROOT='Notes/';
const localChanged=()=>Error('Файл изменился в процессе обмена. Повторите синхронизацию.');
function kind(path){
  if(typeof path!=='string'||path.length>800||/[<>:"\\|?*\x00-\x1f\x7f]/u.test(path)||
    path.split('/').some(s=>!s||s.startsWith('.')||/[. ]$/.test(s)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)))return '';
  if(/(?:^|\/)(?:node_modules|plugins)(?:\/|$)|(?:^|\/)AGENTS\.md$/i.test(path))return '';
  if(/^(?:meta\/(?:word-review|book-progress|research|second-brain)\.json|meta\/template\/.+\.md)$/.test(path))return 'text';
  if(/^meta(?:\/|$)/i.test(path))return '';
  if(/\.md$/i.test(path))return 'text';
  if(/\.(pdf|jpg|jpeg|webp|png|gif|avif)$/i.test(path))return 'attachment';
  return '';
}
function validate(path,text){
  if(kind(path)!=='text'||text.includes('\0')||new TextEncoder().encode(text).length>LIMIT)
    throw Error('Неподдерживаемый формат или размер больше 2 МБ · '+path);
  if(path.endsWith('.json')){
    try{
      const data=JSON.parse(text.replace(/^\uFEFF/,''));
      if(data&&typeof data==='object')return text;
    }catch{}
    throw Error('Проверьте JSON · '+path);
  }
  return text;
}
function decode(path,bytes){
  if(bytes.byteLength>LIMIT)throw Error('Файл больше 2 МБ · '+path);
  return validate(path,new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
}
// Git blob IDs are used only for comparing versions of the same file.
async function blobId(text){
  if(!globalThis.crypto?.subtle)throw Error('На устройстве недоступен Web Crypto. Обновите Obsidian и систему.');
  const enc=new TextEncoder(),data=enc.encode(text),prefix=enc.encode('blob '+data.byteLength+'\0');
  const bytes=new Uint8Array(prefix.length+data.length);
  bytes.set(prefix);bytes.set(data,prefix.length);
  const digest=await globalThis.crypto.subtle.digest('SHA-1',bytes);
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
async function versions(raw){
  const lf=raw.replace(/\r\n/g,'\n');
  const sha=await blobId(lf);
  return {sha,exact:raw===lf?sha:await blobId(raw)};
}
function mode(local,remote,base){
  const same=sha=>local&&sha&&(local.sha===sha||local.exact===sha);
  if(!local&&!remote)return 'gone';
  if(same(remote))return 'same';
  if(!base)return local?(remote?'conflict':'push'):'pull';
  // Deletions require an explicit choice. An incomplete sync must not erase a file.
  if(!local||!remote)return 'conflict';
  if(same(base))return 'pull';
  if(remote===base)return 'push';
  return 'conflict';
}
async function folders(vault,path){
  let dir='';
  for(const name of path.split('/').slice(0,-1)){
    dir=dir?dir+'/'+name:name;
    const existing=vault.getAbstractFileByPath(dir);
    if(existing?.extension!=null)throw Error('Вместо папки найден файл · '+dir);
    if(!existing){
      if(await vault.adapter.exists(dir))throw localChanged();
      await vault.createFolder(dir);
    }
  }
}
async function backup(vault,path,raw){
  const p='Второй мозг — копии/'+new Date().toISOString().replace(/[:.]/g,'-')+'/'+path;
  await folders(vault,p);
  return vault.create(p,raw);
}
async function replace(vault,path,expected,next,copy=false){
  const full=ROOT+path;
  validate(path,next);
  if(expected==null){
    await folders(vault,full);
    if(await vault.adapter.exists(full))throw localChanged();
    return vault.create(full,next);
  }
  const file=vault.getAbstractFileByPath(full);
  if(!file||file.extension==null)throw localChanged();
  if(copy)await backup(vault,path,expected);
  await vault.process(file,prior=>{
    if(prior!==expected||file.path!==full)throw localChanged();
    return next;
  });
}
async function present(vault,path){
  const full=ROOT+path,file=vault.getAbstractFileByPath(full);
  if(!file){
    if(await vault.adapter.exists(full))throw localChanged();
    return null;
  }
  if(file.extension==null||file.stat.size>LIMIT)throw Error('Проверьте размер или тип файла · '+path);
  return validate(path,await vault.read(file));
}
async function guard(vault){
  if(locate(vault)==='')throw Error('База открыта из корня. Для обмена откройте родительское хранилище с папкой Notes.');
  const plugins=vault.configDir+'/community-plugins.json';
  if(await vault.adapter.exists(plugins)){
    const enabled=JSON.parse((await vault.adapter.read(plugins)).replace(/^\uFEFF/,''));
    if(!Array.isArray(enabled)||enabled.includes('obsidian-git'))
      throw Error('Сначала завершите обмен в Obsidian Git и выключите плагин Git на этом устройстве. Два клиента могут перезаписать правки.');
  }
}
function checkPaths(paths){
  const files=new Map(),dirs=new Set();
  for(const path of paths){
    const lower=path.normalize('NFC').toLowerCase();
    if(files.has(lower)&&files.get(lower)!==path)throw Error('Совпадают имена · '+path+' и '+files.get(lower));
    files.set(lower,path);
    const parts=lower.split('/');
    for(let i=1;i<parts.length;i++)dirs.add(parts.slice(0,i).join('/'));
  }
  for(const [key,path] of files)if(dirs.has(key))throw Error('Файл совпадает с папкой · '+path);
}
async function inspect(vault,client,config,base={}){
  await guard(vault);
  const snap=await client.snapshot(config);
  const remote=new Map(),local=new Map(),attachments=[];
  for(const e of snap.entries){
    const type=kind(e.path);
    if(!type||e.type==='tree')continue;
    if(e.type!=='blob'||!['100644','100755'].includes(e.mode))throw Error('Неподдерживаемая ссылка · '+e.path);
    oid(e.sha);
    if(type==='attachment'){attachments.push(e);continue}
    if(e.size>LIMIT)throw Error('Файл больше 2 МБ · '+e.path);
    remote.set(e.path,e.sha);
  }
  for(const file of vault.getFiles()){
    if(!file.path.startsWith(ROOT))continue;
    const path=file.path.slice(ROOT.length);
    if(kind(path)==='text')local.set(path,file);
  }
  const paths=new Set([...remote.keys(),...local.keys(),...Object.keys(base)]);
  checkPaths([...paths,...attachments.map(e=>e.path)]);
  const actions=[];
  for(const path of paths){
    if(kind(path)!=='text')throw Error('Повреждён индекс синхронизации.');
    const prev=Object.hasOwn(base,path)?oid(base[path]):null;
    const r=remote.get(path)||null;
    const raw=await present(vault,path);
    if(local.has(path)!==(raw!==null))throw localChanged();
    const l=raw===null?null:await versions(raw);
    const op=mode(l,r,prev);
    actions.push({path,op,r,l,raw});
  }
  return {snap,actions,attachments};
}
function conflict(item){
  return {path:item.path,remote:item.r,local:item.l?.exact||null};
}
async function getText(client,config,path,sha){
  const text=decode(path,await client.blob(config,sha));
  if(await blobId(text)!==sha)throw Error('Не удалось проверить содержимое · '+path);
  return text;
}
function fingerprint(plan){
  return JSON.stringify([plan.snap.head,plan.actions.map(a=>[a.path,a.l?.exact,a.r]).sort((a,b)=>a[0]<b[0]?-1:1)]);
}
async function exchange(vault,client,config,base,options={}){
  const plan=await inspect(vault,client,config,base);
  if(options.preview&&options.preview!==fingerprint(plan))throw Error('Файлы изменились после проверки. Проверьте их ещё раз.');
  const choice=options.choice;
  if(choice&&!['local','remote'].includes(choice.take))throw Error('Выберите версию файла.');
  if(choice&&!plan.actions.some(a=>a.op==='conflict'&&a.path===choice.path&&a.r===choice.remote&&(a.l?.exact||null)===choice.local))
    throw localChanged();
  const next={...base},changes=[],conflicts=[];
  const total=plan.actions.filter(a=>a.op==='pull'||(choice?.take==='remote'&&choice.path===a.path)).length;
  let pulled=0;
  const active=()=>{if(options.stopped?.())throw Error('Обмен отменён.')};
  for(const item of plan.actions){
    active();
    const {path,l,raw,r}=item;
    let op=item.op;
    const resolving=op==='conflict'&&choice?.path===path;
    if(resolving)op=choice.take==='local'?'push':'pull';
    if(op==='conflict'){conflicts.push(conflict(item));continue}
    if(op==='gone'){delete next[path];continue}
    if(op==='same'){next[path]=r;continue}
    if(op==='pull'){
      if(!r){
        // Only reached when the user explicitly accepts a deletion from GitHub.
        const f=vault.getAbstractFileByPath(ROOT+path);
        await backup(vault,path,raw);
        active();
        if(!f||f.path!==ROOT+path||await vault.read(f)!==raw)throw localChanged();
        await vault.trash(f,false);
        delete next[path];
      }else{
        const text=await getText(client,config,path,r);
        active();
        await replace(vault,path,raw,text,resolving);
        next[path]=r;
      }
      pulled++;
      options.progress?.(pulled,total);
    }else if(op==='push'){
      if(resolving&&r)await backup(vault,path,await getText(client,config,path,r));
      if(!l){
        changes.push({path,type:'blob',mode:'100644',sha:null});
        delete next[path];
      }else{
        changes.push({path,type:'blob',mode:'100644',content:raw.replace(/\r\n/g,'\n')});
        next[path]=l.sha;
      }
    }
  }
  let head=plan.snap.head;
  if(changes.length){
    await guard(vault);
    const originals=new Map(plan.actions.map(a=>[a.path,a.raw]));
    for(const entry of changes)if(await present(vault,entry.path)!==originals.get(entry.path))throw localChanged();
    active();
    head=await client.commit(config,plan.snap,changes);
  }
  return {base:next,head,pulled,pushed:changes.length,conflicts,attachments:plan.attachments};
}
async function download(vault,client,config,entry){
  if(kind(entry.path)!=='attachment'||entry.size>60*1024*1024)throw Error('Поддерживаются вложения до 60 МБ.');
  const full=ROOT+entry.path;
  if(await vault.adapter.exists(full))throw Error('Файл уже есть на устройстве.');
  await client.verify(config);
  const data=await client.blob(config,oid(entry.sha));
  if(data.byteLength!==entry.size)throw Error('Вложение загрузилось не полностью.');
  await folders(vault,full);
  if(await vault.adapter.exists(full))throw localChanged();
  return vault.createBinary(full,data);
}
module.exports={ROOT,kind,mode,guard,blobId,decode,present,replace,inspect,exchange,download,fingerprint,getText};
