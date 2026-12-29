'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {loadResearch,saveResearch,update,insights,restore,materials}=require('../src/research');
const note=(title,kind,body='')=>({path:'Notes/home/'+kind+'/'+title+'.md',title,body,meta:{kind}});
const book=note('Книга о маяках','book','Маяк у берега.');
const own=note('О маршруте','assessment','Маяк виден с моря.');
const later=note('Причал','thought','Маяк около пристани.');
const docs=[book,own];
const now=new Date(2027,0,2,10,5);
const form={title:'  Путь к берегу  ',query:'Маяк',question:'Где находится берег?',related:false,picks:[[book.path,'Маяк']]};

function vault(){
  const path='Notes/meta/research.json';
  const file={path};
  const data={raw:null,visible:true};
  const store={
    adapter:{
      exists:async p=>{assert.equal(p,path);return data.raw!==null},
      read:async p=>{assert.equal(p,path);return data.raw}
    },
    getAbstractFileByPath:p=>p===path&&data.visible&&data.raw!==null?file:null,
    create:async(p,raw)=>{assert.equal(p,path);assert.equal(data.raw,null);data.raw=raw},
    process:async(f,fn)=>{assert.equal(f,file);data.raw=fn(data.raw)}
  };
  return {data,plugin:{base:()=>'Notes/',app:{vault:store}}};
}

test('Research reopens, keeps unrelated sets, and rejects duplicate titles and stale revisions',async()=>{
  const {plugin,data}=vault();
  assert.deepEqual(await loadResearch(plugin),[]);
  const saved=await saveResearch(plugin,docs,form);
  assert.equal(saved.title,'Путь к берегу');
  assert.equal(saved.rev,1);
  data.raw='\uFEFF'+data.raw;
  assert.deepEqual(await loadResearch(plugin),[saved]);
  await assert.rejects(saveResearch(plugin,docs,{...form,title:'ПУТЬ   К БЕРЕГУ'}));
  const other=update([],docs,{...form,title:'Север'},now)[0];
  data.raw=JSON.stringify([other,saved]);
  const edited=await saveResearch(plugin,docs,{...saved,title:'Побережье'});
  assert.equal(edited.rev,2);
  assert.equal(edited.id,saved.id);
  const bytes=data.raw;
  await assert.rejects(saveResearch(plugin,docs,saved),/изменилась/);
  assert.equal(data.raw,bytes);
  assert.deepEqual(await loadResearch(plugin),[edited,other]);
});

test('Corrupt, conflicted or not-yet-indexed collections are never overwritten',async()=>{
  const {plugin,data}=vault();
  const valid=update([],docs,form,now)[0];
  for(const raw of ['<<<< conflict','{}','[null]',JSON.stringify([valid,valid]),
      ...[{id:{}},{rev:0},{question:5},{related:'true'},{picks:['a']},{picks:[[book.path,4]]},
        {seen:[null]},{seen:'a'}].map(patch=>JSON.stringify([{...valid,...patch}]))]){
    data.raw=raw;
    await assert.rejects(loadResearch(plugin));
    await assert.rejects(saveResearch(plugin,docs,form));
    assert.equal(data.raw,raw);
  }
  data.raw=null;
  await assert.rejects(saveResearch(plugin,docs,{...form,picks:[[book.path]]}));
  assert.equal(data.raw,null);
  data.raw='[]';data.visible=false;
  await assert.rejects(saveResearch(plugin,docs,form),/Дождитесь/);
  assert.equal(data.raw,'[]');
  assert.throws(()=>update([],docs,{...form,query:' ',question:'',title:''},now));
});

test('Study files stay out of new material lists and follow-up suggestions without changing saved picks',()=>{
  const {wordSet}=require('../src/words');
  const legacy={path:'Notes/New Words.md',meta:{},title:'New Words',body:'Beacon\n  Маяк'};
  const card=note('Light','word','Маяк');
  const reminder={...card,path:'home/words/extra.md',meta:{}};
  const article={...book,path:'Notes/home/articles/New Words.md'};
  const mixed=[legacy,card,reminder,article,book];
  assert.deepEqual(materials(mixed),[article,book]);
  assert.equal(materials([{...legacy,path:'New Words.md'}]).length,0);
  assert.equal(wordSet(mixed).length,2);
  const [row]=update([],docs,form,now);
  assert.deepEqual(insights([...docs,legacy,card,reminder],row).added,[]);
  assert.equal(restore(mixed,[[legacy.path,'']])[0].hit.doc,legacy);
  assert.equal(wordSet(mixed).length,2);
});

test('Only unseen materials from the current and saved queries appear in new matches',()=>{
  const extra=note('Остров','source','Бухта');
  const topics={...form,picks:[...form.picks,[extra.path,'Бухта']]};
  const [row]=update([],[...docs,extra],topics,now);
  assert.equal(row.saved,'2027-01-02');
  assert.deepEqual(new Set(row.seen),new Set([...docs,extra].map(d=>d.path)));
  const hidden=['day','week','word','task'].map(k=>note(k,k,'Маяк'));
  const cross=note('Новые материалы','source','Бухта и маяк');
  const all=[...docs,extra,later,cross,...hidden];
  const before=structuredClone([row,all]);
  const info=insights(all,row);
  assert.deepEqual(new Set(info.added.map(h=>h.doc)),new Set([later,cross]));
  assert.equal(info.added.length,2);
  assert.deepEqual(info.picks,[book,extra]);
  assert.deepEqual(info.sources,[book,extra]);
  assert.deepEqual(info.own,[]);
  assert.ok(info.hints.some(text=>text.includes('комментарий')));
  assert.deepEqual([row,all],before);
  const [edited]=update([row],all,row,now);
  assert.deepEqual(insights(all,edited).added,[]);
});

test('Explicit picks survive changed content, missing paths are signalled and never opened',()=>{
  const [row]=update([],docs,{...form,question:'',picks:[[book.path,'Маяк'],[own.path,'Маяк']]},now);
  const edited={...own,body:'Другой текст'};
  const visible=[edited,later];
  const picks=[...row.picks,['../private.md',''],['Notes/home/book/Новая.md','Маяк']];
  const restored=restore(visible,picks);
  assert.equal(restored.length,1);
  assert.equal(restored[0].hit.doc,edited);
  assert.equal(restored[0].term,'Маяк');
  const info=insights(visible,row);
  assert.deepEqual(info.picks,[edited]);
  assert.deepEqual(info.own,[edited]);
  assert.deepEqual(info.sources,[]);
  assert.match(info.hints.join(' '),/вопрос/);
  assert.match(info.hints.join(' '),/источников/);
  assert.match(info.hints.join(' '),/перемещена/);
});
