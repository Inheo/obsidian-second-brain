'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {bundle,install}=require('../install');
const {makeNote,makeArticle,journal,parseDoc,kinds,quickKinds,allowedPath}=require('../src/core');
const {search}=require('../src/search');

function fakeVault(){
  const files=new Map([['Notes/home',{}],['Notes/meta/template',{}],['Notes/daily',{}]]);
  const vault={
    on:()=>({}),
    getAbstractFileByPath:p=>files.get(p),getMarkdownFiles:()=>[...files.values()].filter(x=>x.path),
    cachedRead:async f=>f.text,adapter:{exists:async p=>files.has(p),read:async p=>files.get(p).text},
    process:async (f,fn)=>{f.text=fn(f.text)},
    createFolder:async p=>{assert(!files.has(p));files.set(p,{})},
    create:async (p,t)=>{assert(!files.has(p));const f={path:p,stat:{mtime:1},text:t};files.set(p,f);return f}
  };
  const mod={};
  const api={Plugin:class{},Modal:class{},ItemView:class{},MarkdownRenderChild:class{}};
  new Function('module','require','window',bundle())(mod,id=>{assert.equal(id,'obsidian');return api},{setInterval:()=>1});
  const plugin=new mod.exports();
  plugin.registerInterval=plugin.registerEvent=plugin.register=()=>{};
  plugin.app={vault};
  return plugin;
}
const date=new Date(2026,11,27,9,7);
test('Obsidian appends words at the latest file revision and jumps to a term in the dictionary',async()=>{
  const plugin=fakeVault(),vault=plugin.app.vault;
  const {wordSet}=require('../src/words');
  const note=term=>makeNote({kind:'word',term,text:'Место',example:'Встретимся там.',source:'Книга'});
  const first=await plugin.saveWord(note('Берег'));
  assert.equal(wordSet(first)[0].path,'Notes/New Words.md');
  const file=vault.getAbstractFileByPath('Notes/New Words.md');
  const process=vault.process;
  vault.process=async(f,fn)=>{f.text+='\nЛес\n  Деревья\n';return process(f,fn)};
  const docs=await plugin.saveWord(note('Город'));
  vault.process=process;
  assert.deepEqual(wordSet(docs).map(c=>c.term),['Берег','Лес','Город']);
  assert.equal(vault.getMarkdownFiles().length,1);
  const before=file.text;
  await assert.rejects(plugin.saveWord(note('  ГОРОД ')),/уже есть/);
  assert.equal(file.text,before);
  await vault.create('Notes/home/words/river.md','---\nkind: word\nterm: "Река"\n---\nПоток');
  await assert.rejects(plugin.saveWord(note('река')),/уже есть/);
  assert.equal(file.text,before);
  plugin.app.workspace={getLeaf:()=>({openFile:(f,state)=>f.text.split('\n')[state.eState.line]})};
  assert.equal(await plugin.openWord(file,'город'),'**Город**');
  assert.deepEqual(await plugin.wordProgress(),{});
});
test('Review saves both grades, resists double scoring and leaves invalid data untouched',async()=>{
  const plugin=fakeVault();
  const a={term:'А'},b={term:'Б'};
  assert.deepEqual(await plugin.wordProgress(),{});
  const first=await plugin.recordWord(a,'good');
  await plugin.recordWord(a,'easy');
  assert.deepEqual(await plugin.wordProgress(),first);
  await plugin.recordWord(b,'again');
  assert.equal(Object.keys(await plugin.wordProgress()).length,2);
  const file=plugin.app.vault.getAbstractFileByPath('Notes/meta/word-review.json');
  file.text='<<<< conflict';
  await assert.rejects(plugin.recordWord(b,'good'));
  assert.equal(file.text,'<<<< conflict');
});
test('All note types round-trip as ordinary markdown, including aliases, historical dates and links',()=>{
  for(const kind of Object.keys(kinds)){
    if(kind==='word')continue;
    const card=makeNote({kind,title:'Карточка',text:'«Проверка»\nДругая строка',source:'Название книги',subjects:['Событие'],
      aliases:['Тест: 1','Имя'],topics:['История','история'],start:'330 до н. э.'},date);
    const d=parseDoc('Notes/'+card.path,card.content);
    assert.equal(d.meta.kind,kind); assert.equal(d.meta.start,'330 до н. э.');
    assert.deepEqual(d.meta.topics,['История']);
    assert.deepEqual(d.meta.aliases,['Тест: 1','Имя']);
    assert.equal(d.meta.source,'[[Название книги]]');
    assert.deepEqual(d.meta.subjects,['[[Событие]]']);
    assert.ok(d.body.includes('[[Notes/daily/27-12-2026|27-12-2026]]'));
    if(quickKinds.includes(kind))assert.ok(card.path.startsWith('home/ideas/2026-12-27 0907 — '));
    if(kind==='quote')assert.ok(d.body.includes('> «Проверка»\n> Другая строка'));
  }
  assert.throws(()=>makeNote({kind:'person',text:'Без названия'}));
  assert.throws(()=>makeNote({text:' '}));
  assert.throws(()=>makeNote({kind:'__proto__'}));
  assert.equal(allowedPath('meta/template/example.md'),false);
  assert.equal(allowedPath('home/../file.md'),false);
  assert.equal(allowedPath('Второй мозг.md'),false);
});
test('Week starts on Monday, crosses New Year and uses the actual Notes subfolder',()=>{
  const week=journal('week',new Date(2027,0,1));
  assert.equal(week.path,'weekly/2026-12-28.md');
  assert.match(week.content,/FROM "Notes\/home"/);
  assert.match(week.content,/< date\(2027-01-04\)/);
  assert.equal(journal('week',date).path,'weekly/2026-12-21.md');
  assert.equal(journal('day',date).path,'daily/27-12-2026.md');
  assert.match(week.content,/second-brain-plan\n2026-12-28 2027-01-04/);
  assert.match(journal('day',date).content,/second-brain-plan\n2026-12-27 2026-12-28/);
});
test('Bundled Obsidian commands, capture → aliases → selection → article; no overwrites',async()=>{
  const plugin=fakeVault(),commands=[],processors=[];
  plugin.addRibbonIcon=()=>{};plugin.addCommand=c=>commands.push(c.id);
  const views=[];
  plugin.registerView=(name,create)=>{views.push(name);assert.equal(typeof create,'function')};
  plugin.registerMarkdownCodeBlockProcessor=(lang,render)=>{
    processors.push(lang);assert.equal(typeof render,'function');
  };
  plugin.onload();
  assert.deepEqual(processors.sort(),['second-brain','second-brain-plan']);
  assert.deepEqual(views.sort(),['inheo-home','inheo-tasks']);
  assert.equal(commands.length,15);
  assert.ok(commands.includes('map'));
  for(const name of ['home','ideas','connections','selected-quote'])assert.ok(commands.includes(name));
  for(const name of ['add-task','linked-task','tasks'])assert.ok(commands.includes(name));
  const task=await plugin.board.store.add({title:'Собрать материалы',stage:'doing'});
  assert.equal(task.path,'Notes/tasks/Собрать материалы.md');
  await plugin.board.store.move(task,'done');
  assert.equal((await plugin.board.store.list())[0].stage,'done');
  assert.match(plugin.app.vault.getAbstractFileByPath(task.path).text,/- \[x\] Собрать материалы/);
  const c=makeNote({kind:'character',title:'Путник',aliases:['Странник']},date);
  await plugin.put(c,false);
  await assert.rejects(plugin.put(c,false));
  const idea=makeNote({kind:'assessment',subjects:['Путник'],text:'Его решение мне понятно.'},date);
  await plugin.put(idea,true);
  await plugin.put(idea,true);
  const first=await plugin.journal('day');
  assert.equal(await plugin.journal('day'),first);
  await plugin.journal('week');
  const docs=await plugin.read();
  const hits=search(docs,'Странник');
  assert.equal(hits.length,3);
  assert.equal(new Set(hits.map(x=>x.doc.path)).size,3);
  const result=await plugin.put(makeArticle({title:'Дорога',question:'Почему?'},hits.slice(0,2),date),false);
  assert.match(result.text,/## Тезис/);
  assert.match(result.text,/### Мои оценки/);
  assert.match(result.text,/### Персонажи/);
  assert.ok(!result.text.includes('daily/'));
  assert.ok(!result.text.includes(hits[2].doc.path.slice(0,-3)));
});
test('Install preserves old plugin selection and can be repeated',t=>{
  const tmp=fs.realpathSync.native(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(tmp,'notes-bundle-'));
  t.after(()=>{if(path.dirname(dir)===tmp&&path.basename(dir).startsWith('notes-bundle-'))fs.rmSync(dir,{recursive:true,force:true})});
  fs.mkdirSync(path.join(dir,'.obsidian/plugins'),{recursive:true});
  const f=path.join(dir,'.obsidian/community-plugins.json');
  fs.writeFileSync(f,'["dataview"]');
  const out=install(dir,true);install(dir,true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f)),['dataview','inheo-second-brain']);
  assert.equal(fs.readFileSync(path.join(out,'main.js'),'utf8'),bundle());
  assert.equal(fs.readFileSync(path.join(out,'community-plugins.before.json'),'utf8'),'["dataview"]');
});
