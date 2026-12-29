'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {enrich,connections}=require('../src/connections');
const {makeNote,parseDoc}=require('../src/core');
const note=(title,kind,body='',meta={},dir='home/'+kind)=>({
  title,meta:{kind,...meta},path:'Notes/'+dir+'/'+title+'.md',body
});
const wiki=d=>'[['+d.path.slice(0,-3)+'|'+d.title+']]';
const person=note('Наполеон Бонапарт','person','',{aliases:['Наполеон'],topics:['История']});
const book=note('Учебный капитал','book','#finance #trading');
const project=note('Изучить историю Рима','project');
const topic=note('Психология','topic');
const peter=note('Пётр I','person','',{aliases:['Пётр Великий']});
const docs=[book,person,project,topic,peter];

test('Link an unambiguous declined name, alias, book, project and topic without changing the user text',()=>{
  const text='О Наполеоне и Петре Великом. Идея из «Учебного капитала». Изучить историю Рима. #Психология';
  for(const kind of ['thought','assessment','quote']){
    const input={kind,text,topics:['Работа'],related:['Другое']};
    const before=structuredClone([input,docs]);
    const v=enrich(docs,input);
    assert.deepEqual(v.related,['Другое',wiki(person),wiki(peter),wiki(book),wiki(project),wiki(topic)]);
    assert.deepEqual(v.topics,['Работа','Психология','История','Финансы','Трейдинг']);
    assert.equal(v.text,text);
    const saved=makeNote(v);
    const doc=parseDoc('Notes/'+saved.path,saved.content);
    assert.deepEqual(doc.meta.related,['[[Другое]]',...v.related.slice(1)]);
    assert.ok(doc.body.includes(text));
    assert.deepEqual(enrich(docs,v),v);
    assert.deepEqual([input,docs],before);
  }
  for(const kind of ['task','person','word','book','project']){
    const v={kind,title:'Наполеон',text:'Учебный капитал'};
    assert.deepEqual(enrich(docs,v),v);
  }
});
test('Do not add links already present in related, subjects, source or Markdown, or infer roles',()=>{
  const input={text:'Сравнить Наполеона и Петра I. Учебный капитал, [[Изучить историю Рима]].',
    subjects:['Наполеон'],source:'Учебный капитал',related:[wiki(peter)],topics:['история']};
  const v=enrich(docs,input);
  assert.deepEqual(v.related,[wiki(peter)]);
  assert.deepEqual(v.topics,['история','Финансы','Трейдинг']);
  assert.deepEqual(v.subjects,input.subjects);
  assert.equal(v.source,input.source);
  assert.deepEqual(enrich(docs,{text:'[Наполеон](Notes/home/person/Наполеон%20Бонапарт.md) и Наполеон.'}).related,[]);
});
test('Skip common nouns, date-only titles, code, URL, namesakes, fragments, and another ruler',()=>{
  const cake=note('Наполеон','book');
  const unknown=note('Александра','character');
  const a=note('Александр','person');
  const b=note('Преступление','book');
  const c=note('1812','event');
  const idea=note('Надежда','thought');
  const text='Александр, Александра и Наполеон. Случилось преступление в 1812 году. Надежда. '+
    'Пётр II. Петр Иванович. Пётр IIX. Учебный капитальный отчёт. https://example.com/Наполеон\n'+
    '\x60\x60\x60js\nНаполеон. Учебный капитал. #Лишнее\n\x60\x60\x60\n\x60Пётр I\x60';
  assert.deepEqual(enrich([...docs,a,b,c,unknown,cake,idea],{text}).related,[]);
  assert.deepEqual(enrich([...docs,a,b,c,unknown,cake,idea],{text}).topics,[]);
  assert.deepEqual(enrich(docs,{text:'Наполеон III'}).related,[]);
  assert.deepEqual(enrich([b],{text:'Прочитал «Преступление».'}).related,[wiki(b)]);
});
test('Recommendations include both link directions, legacy links and tags with visible reasons',()=>{
  const quote=note('Отрывок','quote','Очень важно',{source:wiki(book)});
  const legacy=note('Прочитано',undefined,'[источник](../book/Учебный%20капитал.md)',{},'home/legacy');
  const manual=note('Вывод','assessment','Моя оценка Учебного капитала.');
  const tagged=note('Вопрос','thought','Моя запись',{topics:['Трейдинг']});
  const all=[book,quote,legacy,manual,tagged,quote];
  const before=structuredClone(all);
  const hits=connections(all,book);
  assert.equal(hits.length,4);
  assert.deepEqual(new Set(hits.slice(0,2).map(h=>h.doc)),new Set([quote,legacy]));
  assert.equal(hits[2].doc,manual);
  assert.equal(hits[3].doc,tagged);
  assert.match(hits[3].reason,/Трейдинг/);
  assert.equal(connections(all,quote,1)[0].doc,book);
  assert.deepEqual(connections(all,quote,0),[]);
  assert.deepEqual(all,before);
});
test('Distinct paths with ё and е block a short-name guess but an explicit path still works',()=>{
  const first=note('Фёдор','person');
  const second=note('Федор','person');
  const docs=[first,second];
  assert.deepEqual(enrich(docs,{text:'О Фёдоре'}).related,[]);
  assert.deepEqual(connections(docs,note('Мысль','thought','[[Федор]]')),[]);
  assert.deepEqual(connections(docs,note('Мысль','thought',wiki(second))).map(h=>h.doc),[second]);
});
test('Old book author hashtags and blank template fields are not topics or evidence for a connection',()=>{
  const body='- Название: **Книга**\n- Автор: #Имя_Фамилия\n- Начато: -\n- Закончено: -';
  const a=note('Название книги','book',body,{},'home/wiki/finance');
  const b=note('Вторая книга','book',body,{},'home/wiki/book');
  assert.deepEqual(enrich([a,b],{text:'Название книги'}).topics,['Финансы']);
  assert.deepEqual(connections([a,b],a),[]);
});
test('An absent shared subject can suggest a note but never invents or writes an entity',()=>{
  const first=note('Старая мысль','thought','Потери подсказывают направление.',{subjects:['[[Сократ]]']});
  const other=note('Позднее','assessment','',{subjects:['[[Сократ]]']});
  const similar=note('Размышления','thought','Что подсказывают потери?');
  const docs=[first,other,similar];
  const related=connections(docs,first);
  assert.deepEqual(related.map(h=>h.doc),[other,similar]);
  assert.match(related[0].reason,/Сократ/);
  assert.match(related[1].reason,/слова/);
  assert.deepEqual(enrich(docs,{text:'Об отношении Сократа к потерям.'}).related,[]);
});
test('No journal, template, control page, task, word, or book board can appear through shared links',()=>{
  const prior=note('Йота','thought','[[Наполеон]]');
  const hidden=[
    note('Май','thought','[[Наполеон]]',{},'daily'),note('Июнь','week'),
    note('AGENTS',undefined,'',{},'meta'),note('Доска - Книги',undefined),
    note('Задача','task'),note('Слово','word'),note('Скрыто','thought','',{},'.hidden'),
    note('New Words',undefined,'',{},'root')
  ];
  for(const d of hidden)d.body='[[Наполеон]]';
  assert.deepEqual(connections([...hidden,person],prior).map(h=>h.doc),[person]);
  assert.deepEqual(connections([...hidden,person],hidden[0]),[]);
});
