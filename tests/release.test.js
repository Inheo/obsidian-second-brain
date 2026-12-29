'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const {build,install}=require('../install');
const manifest=require('../manifest.json');
const {prepare,base,locate}=require('../src/storage');

function fake(paths=[]){
  const entries=new Map(paths.map(p=>[p,{}]));
  const writes=[];
  function write(p,value){
    assert.ok(!entries.has(p));
    entries.set(p,value);writes.push(p);
  }
  return {
    entries,writes,getAbstractFileByPath:p=>entries.get(p),
    adapter:{exists:async p=>entries.has(p)},
    createFolder:async p=>write(p,{}),
    create:async (p,text)=>write(p,{text,extension:'json'})
  };
}
test('Existing layouts keep their location and never receive startup writes',async()=>{
  for(const root of ['Notes/','']){
    const vault=fake([root+'home',root+'meta/template']);
    assert.equal(base(vault),root);
    assert.equal(await prepare(vault),root);
    assert.deepEqual(vault.writes,[]);
  }
  assert.equal(base(fake(['home','meta/template','Notes/home','Notes/meta/template'])),'Notes/');
});
test('An incomplete sync or a separate Notes directory is never taken over',async()=>{
  for(const indexed of [true,false]){
    const vault=fake(indexed?['Notes','Notes/home']:[]);
    vault.adapter.exists=async p=>p==='Notes';
    assert.equal(locate(vault),null);
    assert.throws(()=>base(vault),{code:'BRAIN_NOT_READY'});
    await assert.rejects(prepare(vault),/уже есть/);
    assert.deepEqual(vault.writes,[]);
  }
});
test('Explicit new setup is repeatable and survives a clone without empty folders',async()=>{
  const vault=fake();
  assert.equal(locate(vault),null);
  await prepare(vault);await prepare(vault);
  assert.equal(base(vault),'Notes/');
  const copy=fake(['Notes','Notes/meta']);
  const marker='Notes/meta/second-brain.json';
  copy.entries.set(marker,vault.entries.get(marker));
  assert.equal(base(copy),'Notes/');
  assert.equal(JSON.parse(copy.entries.get(marker).text).format,1);
});
test('Release matches the desktop installation and runs with Obsidian alone',t=>{
  const tmp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(tmp,'second-brain-release-'));
  t.after(()=>{if(path.dirname(dir)===tmp&&path.basename(dir).startsWith('second-brain-release-'))fs.rmSync(dir,{recursive:true,force:true})});
  const out=path.join(dir,'dist');
  assert.throws(()=>build(out,'0.0.0'),/tag/);
  build(out);build(out);
  const assets=['main.js','manifest.json','styles.css'];
  assert.deepEqual(fs.readdirSync(out).sort(),assets);
  assert.equal(manifest.isDesktopOnly,false);
  fs.mkdirSync(path.join(dir,'.obsidian'));
  const dest=install(dir,false);
  for(const name of assets)assert.deepEqual(fs.readFileSync(path.join(out,name)),fs.readFileSync(path.join(dest,name)));
  const api={Plugin:class{},ItemView:class{},Modal:class{},MarkdownRenderChild:class{}};
  const mod={};
  const source=fs.readFileSync(path.join(out,'main.js'),'utf8');
  vm.runInNewContext(source,{module:mod,require:id=>{assert.equal(id,'obsidian');return api}});
  const plugin=new mod.exports();
  plugin.app={vault:fake(['Notes/home','Notes/meta/template'])};
  assert.equal(plugin.base(),'Notes/');
  const styles=fs.readFileSync(path.join(out,'styles.css'),'utf8');
  assert.match(styles,/ib-touch-stage/);
  assert.match(styles,/hm-welcome/);
  assert.doesNotMatch(source,/\b(?:fetch|XMLHttpRequest|process\.env|child_process)\b/);
  assert.match(source,/requestUrl/);
  assert.match(styles,/gs-sync/);
});
