'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {kind,blobId,inspect,fingerprint,exchange,download}=require('../src/exchange');
const {Sync}=require('../src/sync');

const config={repo:'example/notes',id:1234,branch:'main'};
const bytes=text=>new TextEncoder().encode(text).buffer;
const path='home/ideas/Мысль.md';
function fakeVault(start={}){
  const files=new Map(),plugins=[];
  const mkdir=p=>files.set(p,{path:p,children:[]});
  const put=(p,text)=>{
    const parts=p.split('/');parts.pop();
    while(parts.length){if(!files.has(parts.join('/')))mkdir(parts.join('/'));parts.pop()}
    const f={path:p,text,extension:p.split('.').pop(),stat:{size:text.length}};
    files.set(p,f);
    return f;
  };
  for(const [p,text] of Object.entries(start))put(p,text);
  return {files,plugins,put,configDir:'.obsidian',getAbstractFileByPath:p=>files.get(p),
    getFiles:()=>[...files.values()].filter(f=>f.extension),
    adapter:{
      exists:async p=>files.has(p)||p==='.obsidian/community-plugins.json',
      read:async p=>p==='.obsidian/community-plugins.json'?JSON.stringify(plugins):files.get(p).text
    },
    read:async f=>f.text,
    create:async (p,t)=>{assert.ok(!files.has(p));return put(p,t)},
    createBinary:async(p,b)=>{assert.ok(!files.has(p));return put(p,b)},
    createFolder:async p=>{assert.ok(!files.has(p));mkdir(p)},
    process:async(f,cb)=>{f.text=cb(f.text)},
    trash:async f=>files.delete(f.path)
  };
}
function fakeGit(data={}){
  const files=new Map(Object.entries(data)),blobs=new Map(),changes=[];
  return {
    files,changes,verify:async()=>{},
    async snapshot(){
      const entries=[];
      for(const [path,text] of files){
        const sha=await blobId(text);blobs.set(sha,text);
        entries.push({path,mode:'100644',type:'blob',sha,size:bytes(text).byteLength});
      }
      return {head:String(changes.length),entries};
    },
    async blob(config,sha){return bytes(blobs.get(sha))},
    async commit(config,snap,items){
      if(snap.head!==String(changes.length))throw Error('Branch changed');
      for(const item of items){
        if(item.sha===null)files.delete(item.path);
        else files.set(item.path,item.content);
      }
      changes.push(items);return String(changes.length);
    }
  };
}
test('Only user content and specific JSON files are exchanged',async()=>{
  for(const p of ['.git/HEAD','.obsidian/a.md','../escape.md','home/../file.md','/x.md','home/a\\b.md',
    'AGENTS.md','meta/template/AGENTS.md','home/node_modules/a.md','meta/secret.json','meta/second-brain/README.md','meta/second-brain/src/main.js','home/AUX.md',
    'home/.token.md','home/.trash/x.md','home/keys.env','plugins/some/data.json','a/b. /c.md','C:/x.md'])assert.equal(kind(p),'',p);
  for(const p of [path,'New Words.md','tasks/Task.md','meta/research.json','meta/word-review.json',
    'meta/book-progress.json','meta/template/Template.md','daily/01-01-2027.md','weekly/2027-01-01.md'])assert.equal(kind(p),'text');
  assert.equal(kind('home/book/guide.pdf'),'attachment');
  assert.equal(await blobId('test\n'),'9daeafb9864cf43055ae93beb0afd6c7d144bfa4');
});
test('Two devices exchange Markdown, tasks and progress, without touching unrelated files or CRLF',async()=>{
  const laptop=fakeVault();
  const phone=fakeVault({'Other/secret.md':'unrelated'});
  const git=fakeGit({[path]:'Текст\n','meta/word-review.json':'{}','home/book.pdf':'binary','meta/private.md':'hidden'});
  laptop.put('Notes/'+path,'Текст\r\n');
  laptop.put('Notes/tasks/Урок.md','- [ ] Урок');
  laptop.put('Notes/.obsidian/workspace.md','hidden');
  const first=await exchange(laptop,git,config,{});
  assert.equal(first.pushed,1);
  assert.equal(first.pulled,1);
  assert.equal(first.attachments.length,1);
  assert.deepEqual(first.conflicts,[]);
  assert.deepEqual(git.changes[0].map(x=>x.path),['tasks/Урок.md']);
  const progress=[];
  const loaded=await exchange(phone,git,config,{},{progress:(n,total)=>progress.push([n,total])});
  assert.deepEqual(progress,[[1,3],[2,3],[3,3]]);
  assert.equal(loaded.pulled,3);
  assert.equal(phone.files.has('Notes/home/book.pdf'),false);
  assert.equal(phone.files.has('Notes/meta/private.md'),false);
  phone.put('Notes/'+path,'Новая идея');
  phone.put('Notes/meta/word-review.json','{"example":2}');
  const sent=await exchange(phone,git,config,loaded.base);
  assert.equal(sent.pushed,2);
  assert.equal(git.changes.length,2);
  const updated=await exchange(laptop,git,config,first.base);
  assert.equal(updated.pulled,2);
  assert.equal(laptop.files.get('Notes/'+path).text,'Новая идея');
  assert.equal(laptop.files.get('Notes/meta/word-review.json').text,'{"example":2}');
  assert.equal(git.files.has('Other/secret.md'),false);
  const last=await exchange(laptop,git,config,updated.base);
  assert.equal(last.pulled+last.pushed,0);
  assert.equal(git.changes.length,2);
});
test('Desktop and phone add to a single dictionary and never replace concurrent entries',async()=>{
  const {wordEntry,appendWord,wordSet}=require('../src/words');
  const full='Notes/New Words.md',git=fakeGit({'New Words.md':'Один\n  Первый'});
  const a=fakeVault(),b=fakeVault();
  const add=(vault,s)=>vault.put(full,appendWord(vault.files.get(full).text,wordEntry(s,'Текст','Фраза','[[Книга]]')));
  const terms=v=>wordSet([{path:full,body:v.files.get(full).text}]).map(w=>w.term);
  const initial=await exchange(a,git,config,{});
  add(a,'Два');
  const sent=await exchange(a,git,config,initial.base);
  const loaded=await exchange(b,git,config,{});
  add(b,'Три');
  const back=await exchange(b,git,config,loaded.base);
  const updated=await exchange(a,git,config,sent.base);
  assert.deepEqual(terms(a),['Один','Два','Три']);
  assert.deepEqual([...git.files.keys()],['New Words.md']);
  add(a,'Четыре');add(b,'Пять');
  await exchange(b,git,config,back.base);
  const conflict=await exchange(a,git,config,updated.base);
  assert.deepEqual(conflict.conflicts.map(c=>c.path),['New Words.md']);
  assert.equal(terms(a).at(-1),'Четыре');
  assert.equal(git.files.get('New Words.md'),b.files.get(full).text);
});
test('Concurrent edits are not overwritten. Resolution keeps the other copy outside Notes',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'до'});
  const {base}=await exchange(vault,git,config,{});
  vault.put('Notes/'+path,'здесь');git.files.set(path,'там');
  git.files.set('home/ещё.md','получить');
  const result=await exchange(vault,git,config,base);
  assert.equal(result.conflicts.length,1);
  assert.equal(result.pulled,1);
  assert.equal(git.files.get(path),'там');
  assert.equal(vault.files.get('Notes/'+path).text,'здесь');
  const choice={...result.conflicts[0],take:'remote'};
  const done=await exchange(vault,git,config,result.base,{choice});
  assert.deepEqual(done.conflicts,[]);
  assert.equal(vault.files.get('Notes/'+path).text,'там');
  assert.ok(vault.getFiles().some(f=>!f.path.startsWith('Notes/')&&f.text==='здесь'));
  assert.equal((await exchange(vault,git,config,done.base)).pushed,0);
});
test('A changed conflict cannot be resolved with an out-of-date click',async()=>{
  const vault=fakeVault({['Notes/'+path]:'здесь'}),git=fakeGit({[path]:'там'});
  const {conflicts}=await exchange(vault,git,config,{});
  const choice={...conflicts[0],take:'local'};
  git.files.set(path,'новая версия');
  await assert.rejects(exchange(vault,git,config,{},{choice}),/изменился/);
  assert.equal(git.files.get(path),'новая версия');
  assert.equal(git.changes.length,0);
});
test('Remote and local deletions stay pending until confirmed and leave a recoverable copy',async()=>{
  for(const take of ['local','remote']){
    const vault=fakeVault(),git=fakeGit({[path]:'copy'});
    const {base}=await exchange(vault,git,config,{});
    if(take==='local')vault.files.delete('Notes/'+path);else git.files.delete(path);
    const a=await exchange(vault,git,config,base);
    assert.equal(a.conflicts.length,1);
    assert.equal(a.pushed+a.pulled,0);
    const b=await exchange(vault,git,config,a.base,{choice:{...a.conflicts[0],take}});
    assert.deepEqual(b.base,{});
    assert.ok(!vault.files.has('Notes/'+path)&&!git.files.has(path));
    assert.equal(vault.getFiles().filter(f=>f.text==='copy').length,1);
  }
});
test('Preview expires on changes, Git client guard, case collisions and malformed JSON fail closed',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'one'});
  const preview=fingerprint(await inspect(vault,git,config));
  vault.put('Notes/Another.md','new');
  await assert.rejects(exchange(vault,git,config,{},{preview}),/после проверки/);
  vault.plugins.push('obsidian-git');
  await assert.rejects(exchange(vault,git,config,{}),/Obsidian Git/);
  vault.plugins.pop();
  git.files.set('another.md','different');
  await assert.rejects(exchange(vault,git,config,{}),/Совпадают/);
  git.files.delete('another.md');
  vault.put('Notes/meta/research.json','<<<<');
  await assert.rejects(exchange(vault,git,config,{}),/JSON/);
  assert.equal(git.changes.length,0);
});
test('An edit between download and vault.process is protected',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'old'});
  const {base}=await exchange(vault,git,config,{});
  git.files.set(path,'new');
  vault.process=async(f,change)=>{f.text='typing';f.text=change(f.text)};
  await assert.rejects(exchange(vault,git,config,base),/изменился/);
  assert.equal(vault.files.get('Notes/'+path).text,'typing');
});
test('Attachments are on demand, guarded by size and never replace a file',async()=>{
  const vault=fakeVault(),git=fakeGit({'home/book.pdf':'file'});
  const [entry]=(await inspect(vault,git,config)).attachments;
  assert.equal(vault.files.size,0);
  await assert.rejects(download(vault,git,config,{...entry,size:70*1024*1024}));
  await download(vault,git,config,entry);
  assert.ok(vault.files.has('Notes/home/book.pdf'));
  await assert.rejects(download(vault,git,config,entry));
});
test('A failed push does not advance device state and can be retried after restart',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'начало'});
  const storage=new Map();
  const plugin={app:{vault,loadLocalStorage:k=>storage.get(k),saveLocalStorage:(k,v)=>storage.set(k,structuredClone(v))},
    home:{notify(){}}};
  const s=new Sync(plugin);s.client=git;
  await s.run({initial:await s.preview(config)});
  const old=structuredClone(s.state);
  vault.put('Notes/'+path,'offline');
  const commit=git.commit;git.commit=async()=>{throw Error('offline')};
  await assert.rejects(s.run(),/offline/);
  assert.deepEqual(s.state,old);
  const next=new Sync(plugin);
  git.commit=commit;next.client=git;
  assert.equal((await next.run()).pushed,1);
  assert.equal(git.files.get(path),'offline');
  assert.ok(!JSON.stringify([...storage]).includes('offline'));
});
test('Dirty indicator stays active through edits and clears only after exchange',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'исходное'});
  const plugin={app:{vault,loadLocalStorage:()=>null,saveLocalStorage(){}},home:{notify(){}}};
  const s=new Sync(plugin);s.client=git;
  const events=[];
  const stop=s.watch(()=>events.push(s.status));
  s.changed();
  assert.equal(events.length,0);
  await s.run({initial:await s.preview(config)});
  vault.put('Notes/'+path,'первое изменение');s.changed();
  assert.ok(s.dirty);assert.match(events.at(-1),/ждут/);
  const commit=git.commit;
  git.commit=async(...args)=>{
    vault.put('Notes/'+path,'второе изменение');s.changed();
    return commit(...args);
  };
  await s.run();
  assert.equal(git.files.get(path),'первое изменение');
  assert.ok(s.dirty);assert.match(events.at(-1),/Проверяю/);
  git.commit=commit;
  await s.run();
  assert.equal(git.files.get(path),'второе изменение');
  assert.equal(s.dirty,false);
  assert.equal(events.at(-1),'Синхронизировано');
  s.auto(false);s.changed();
  assert.match(events.at(-1),/выключен/);assert.equal(s.timer,null);
  stop();assert.equal(s.listeners.size,0);
});
test('A repository that changes during upload cannot advance local sync state',async()=>{
  const vault=fakeVault(),git=fakeGit({[path]:'исходное'});
  const before=await exchange(vault,git,config,{});
  vault.put('Notes/'+path,'моё');
  const commit=git.commit;
  git.commit=async(...args)=>{
    git.files.set(path,'другое устройство');git.changes.push([]);
    return commit(...args);
  };
  await assert.rejects(exchange(vault,git,config,before.base),/Branch changed/);
  const retry=await exchange(vault,git,config,before.base);
  assert.equal(retry.conflicts.length,1);assert.equal(retry.pushed+retry.pulled,0);
  assert.equal(vault.files.get('Notes/'+path).text,'моё');
  assert.equal(git.files.get(path),'другое устройство');
});
