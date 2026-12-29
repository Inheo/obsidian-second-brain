'use strict';
const fs=require('node:fs');
const {createRequire}=require('node:module');
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseDoc,makeNote}=require('../src/core');
const path=require.resolve('../src/recall');
const env=createRequire(path),mod={};
let modal;
class Modal{
  constructor(){this.contentEl=element()}
  setTitle(){}
  open(){modal=this;this.onOpen()}
  close(){modal=null}
}
new Function('module','require',fs.readFileSync(path,'utf8'))(mod,
  n=>n==='obsidian'?{Modal,Notice:class{},setIcon(){}}:env(n));
const {renderRecall,rotation,history,weekModel,reaction,excerpt,renderWeek}=mod.exports;
const now=new Date(2027,0,3,23,50);
const make=(title,body,kind='thought',day='2026-12-29')=>({
  title,path:'Notes/home/ideas/'+title+'.md',body,meta:{kind,created:day}
});
test('Rotation changes at local midnight, favours past ideas and excludes reactions and private files',()=>{
  const past=make('Я','Мысль'),other=make('Другая','Другое мнение','assessment');
  const docs=[past,other,make('Сегодня','текст','thought','2027-01-03'),
    make('Слово','эмоция','word'),make('Дело','купить','task'),make('Мой дневник','личное','day'),
    {...past,path:'Notes/daily/1.md'}, {...past,path:'Notes/meta/template/example.md'},
    {...past,meta:{kind:'thought',recall:'add'}}];
  const cards=rotation(docs,now);
  assert.equal(cards.length,2);
  assert.equal(cards[0].doc,rotation([...docs].reverse(),now)[0].doc);
  assert.equal(cards[0].doc,rotation([past,other],new Date(2027,0,4))[1].doc);
});
test('Legacy material shows prose, without metadata, scripts or an attribution to the reader',()=>{
  const doc=parseDoc('Notes/home/wiki/book/Книга.md',
    '- Название: Книга\n- Автор: Один\n\n~~~dataview\nотладка\n~~~\n## Вопрос\nКак изменить своё суждение в свете новых данных?\n');
  const rows=rotation([doc],now);
  assert.equal(rows.length,1);
  assert.equal(rows[0].idea,false);
  assert.equal(rows[0].text,'Как изменить своё суждение в свете новых данных?');
  const thought=makeNote({kind:'thought',text:'Заметка о [[Человек|герое]]'},now);
  assert.equal(excerpt(parseDoc(thought.path,thought.content)),'Заметка о герое');
  assert.equal(excerpt(make('Пример','Мысль про #историю\n#мысль #запись')),'Мысль про #историю');
});
test('Each explicit reply is its own linked note. History follows exact origins and rejects ambiguous names',()=>{
  const original=make('Решение','Материал'),other={...original,path:'Notes/home/wiki/Решение.md'};
  const docs=[original,other];
  for(const key of ['changed','agree','add']){
    const note=reaction(original,key,'Комментарий',now);
    assert.ok(note.path.startsWith('home/ideas/'));
    const reply=parseDoc('Notes/'+note.path,note.content);docs.push(reply);
    assert.equal(reply.meta.created,'2027-01-03');
    assert.equal(reply.meta.recall,key);
    assert.equal(reply.meta.kind,key==='add'?'thought':'assessment');
    assert.ok(reply.body.includes('Комментарий'));
    assert.equal(reply.meta.source,'[[Notes/home/ideas/Решение|Решение]]');
    assert.throws(()=>reaction(reply,key,'Новая запись',now));
  }
  const short=make('Оценка','Текст');short.meta.subjects=['[[Решение]]'];docs.push(short);
  assert.equal(history(docs,original).length,3);
  assert.equal(history(docs,other).length,0);
  assert.deepEqual(history([short,original],original),[short]);
  assert.throws(()=>reaction(original,'add','  ',now));
  assert.equal(original.body,'Материал');
});
test('Review follows actual local Monday–Sunday dates, unique word-days and completed work',()=>{
  const item=make('Оценка','Мнение','assessment','2026-12-28');
  item.meta.recall='changed';item.meta.topics=['Идея','идея','План'];
  const sunday=make('Мысль','Новое','thought','2027-01-03');sunday.meta.topics=['идея'];
  const ctx={
    docs:[item,sunday,make('После','Текст','assessment','2027-01-04'),make('До','Текст','thought','2026-12-27'),
      make('Без даты','Текст','book',''),make('Приватное','Текст','day')],
    tasks:[{stage:'done',completed:'2026-12-28'}, {stage:'doing',completed:'2026-12-29'}, {stage:'done',completed:'2027-01-04'}],
    progress:{'word:один':{last:'2027-01-02',history:['2026-12-28','2027-01-02','2027-01-04','bad']},
      'word:два':{last:'2027-01-03'},'word:три':{last:'2027-01-06'},'invalid':{last:'2027-01-02'}}
  };
  const page=weekModel(ctx,now,now);
  assert.equal(page.start,'2026-12-28');assert.equal(page.end,'2027-01-03');
  assert.equal(page.notes.length,2);assert.equal(page.assessments.length,1);
  assert.deepEqual(page.changed,[item]);assert.equal(page.done.length,1);
  assert.equal(page.reviews,3);assert.equal(page.words.length,2);
  assert.deepEqual(page.topics.map(t=>t.count),[2,1]);
  assert.equal(weekModel(ctx,now,new Date(2027,0,1)).reviews,1);
});

function element(){
  return {
    children:[],classList:{add(){}},ownerDocument:{createElement:element},setAttribute(){},focus(){},
    append(node){this.children.push(node)},replaceChildren(){this.children=[]},
    find(title){return this.children.find(n=>n.children.some(c=>c.textContent===title)&&n.onclick)||
      this.children.map(n=>n.find(title)).find(Boolean)}
  };
}
test('Recall UI only saves after explicit confirmation and attaches a task without posting a reaction',async()=>{
  const root=element(),docs=[make('Книга','Полезная заметка с описанием','thought','2001-01-01')],saved=[],tasks=[];
  const ctx={docs,plugin:{app:{},base:()=> 'Notes/',read:async()=>docs,put:async n=>saved.push(n)},
    refresh(){},task:t=>tasks.push(t)};
  renderRecall(root,ctx);
  await root.find('Применить').onclick();
  assert.equal(tasks[0].source,'[[Notes/home/ideas/Книга|Книга]]');
  await root.find('Изменил мнение').onclick();
  await modal.contentEl.find('Отмена').onclick();assert.equal(saved.length,0);
  await root.find('Всё ещё согласен').onclick();
  await modal.contentEl.find('Сохранить').onclick();assert.equal(saved.length,1);
  assert.equal(parseDoc(saved[0].path,saved[0].content).meta.recall,'agree');
  docs.push(parseDoc('Notes/'+saved[0].path,saved[0].content));
  await root.find('Всё ещё согласен').onclick();
  await modal.contentEl.find('Сохранить').onclick();assert.equal(saved.length,1);
  await modal.contentEl.find('Отмена').onclick();
  renderWeek(element(),ctx);
});
