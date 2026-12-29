'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {makeTask,readTask,changeTask,rankBetween,duplicates,byRank,lanes}=require('../src/tasks');
const now=new Date(2028,1,29,23,59);
const tomorrow=new Date(2028,2,1,0,1);
const path='Notes/tasks/Пример.md';
const read=raw=>readTask(path,raw);

test('Task fields round-trip with the local date, markdown details and readable checkbox',()=>{
  assert.deepEqual(Object.keys(lanes),['inbox','todo','doing','done']);
  const {content}=makeTask({title:'  Выписать тезисы  '},now);
  assert.deepEqual(read(content),{path,title:'Выписать тезисы',stage:'inbox',due:'',priority:'normal',topics:[],
    source:'',details:'',created:'2028-02-29',completed:'',rank:-now.getTime(),raw:content});
  const patch={title:'Проверить «Мир» #1',details:'См. [[Книга]]\n\n- [ ] Подзадача\n- [x] Согласовано',
    topics:['#История','история','Тема, с запятой','Оценка "А"'],source:'Notes/home/Книга#Автор|Источник',
    stage:'doing',due:'2028-03-01',priority:'high',rank:0};
  const updated=changeTask(content,patch,now);
  assert.deepEqual(read(updated),{...read(content),...patch,raw:updated,source:'[[Notes/home/Книга#Автор|Источник]]',
    topics:['История','Тема, с запятой','Оценка "А"']});
  const cleared=read(changeTask(updated,{topics:[],due:'',source:'',details:''},now));
  assert.deepEqual(cleared.topics,[]);assert.equal(cleared.source+cleared.due+cleared.details,'');
  assert.equal(read(makeTask({title:'URL',source:'https://example.org/a?b=1#c'}).content).source,'https://example.org/a?b=1#c');
});

test('Moving a card preserves custom properties, CRLF, inline comments and nested tasks',()=>{
  const raw=['\uFEFF---',"kind: 'task'",'status: "проверить"','stage: doing # текущая колонка','rank: "0"',
    'topics: [Книги, "Пункт, первый", \'день\']','source: "[[Путь/Заметка|Дело #1]]"',
    'custom:','  stage: ничего не менять','  nested:','    - один','    - два','---','','- [ ] Уже готово?',
    '', '  - [ ] Сверить оригинал  ', '---', '## Текст  ', 'Новая строка'].join('\r\n');
  const task=read(raw);
  assert.equal(task.raw,raw);
  assert.equal(task.source,'[[Путь/Заметка|Дело #1]]');
  assert.deepEqual(task.topics,['Книги','Пункт, первый','день']);
  assert.equal(changeTask(raw,{},now),raw);
  const moved=changeTask(raw,{stage:'todo',rank:12.5},now);
  assert.equal(moved,raw.replace('stage: doing','stage: todo').replace('rank: "0"','rank: 12.5'));
  const yaml=raw.replace(/topics:.+\r\n/,'topics:\r\n  - Первое\r\n  - "Другое"\r\n');
  assert.deepEqual(read(yaml).topics,['Первое','Другое']);
  const newTags=changeTask(yaml,{topics:['Дело']});
  assert.ok(newTags.includes('  - "Дело"\r\nsource:'));
  assert.ok(!newTags.includes('Другое'));
  const withDue=raw.replace('rank: "0"','due: 2028-03-21 # возможно раньше\r\nrank: "0"');
  const cleared=changeTask(withDue,{due:'',details:task.details.replace(/\r\n/g,'\n')});
  assert.equal(cleared,withDue.replace('due: 2028-03-21','due:'));
  assert.equal(read(cleared).due,'');
});

test('Task checkbox is canonical even after a manual edit, completion tracks explicit moves',()=>{
  const card=makeTask({title:'Тест',stage:'doing',details:'- [ ] Не изменять'},now);
  const ticked=card.content.replace('[ ]','[X]');
  assert.equal(read(ticked).stage,'done');assert.equal(read(ticked).completed,'');
  const done=changeTask(ticked,{stage:'done'},now);
  assert.equal(read(done).completed,'2028-02-29');
  assert.ok(done.includes('- [x] Тест\n\n- [ ] Не изменять'));
  assert.equal(read(changeTask(done,{stage:'done',rank:13},tomorrow)).completed,'2028-02-29');
  const unticked=done.replace('[x]','[ ]');
  assert.equal(read(unticked).stage,'todo');assert.equal(read(unticked).completed,'');
  const reopened=changeTask(unticked,{stage:'doing'},tomorrow);
  assert.ok(!reopened.includes('completed:'));
  assert.equal(read(changeTask(reopened,{stage:'done'},tomorrow)).completed,'2028-03-01');
  assert.equal(read(makeTask({title:'Завершено',stage:'done'},now).content).completed,'2028-02-29');
});

test('Invalid fields, foreign notes, conflicts and broken frontmatter cannot be rewritten',()=>{
  const card=makeTask({title:'Задача'},now);
  for(const raw of ['текст','- [ ] заметка',card.content.replace('task','person'),card.content.replace('[ ]','[?]'),
    card.content.replace('inbox','bad'),card.content.replace('inbox','inbox\nstage: todo'),
    card.content.replace(/rank: .+/,'rank: NaN'),card.content.replace('2028','2027'),card.content+'\n<<<<<<< HEAD\n']){
    assert.equal(read(raw),null);assert.throws(()=>changeTask(raw,{stage:'done'}));
  }
  for(const patch of [{stage:'constructor'},{stage:'x'},{rank:Infinity},{rank:'99'},{title:'   '},
    {title:'Два\nряда'},{source:'[[сломано'},{topics:'История'},{priority:'urgent'},
    {due:'2027-02-29'},{due:'2028-2-29'},{due:'2027-11-31'},{due:'завтра'}]){
    assert.throws(()=>makeTask({title:'Проверка',...patch},now));
    assert.throws(()=>changeTask(card.content,patch,now));
  }
  assert.throws(()=>changeTask(card.content,{created:'2028-03-01'}));
});

test('Windows-safe flat filenames never change the actual task title',()=>{
  for(const title of ['..\\..\\x:/y *?<> [вход]','AUX','Con.txt','nul','..','LPT²','.hidden','😀'.repeat(100)]){
    const note=makeTask({title});
    assert.equal(read(note.content).title,title);
    assert.match(note.path,/^tasks\/[^.<>:"/\\|?*#^[\]]+[^<>:"/\\|?*#^[\]]*\.md$/);
    assert.doesNotMatch(note.path,/\/(aux|con|nul|lpt²)\./i);
    assert.ok(Buffer.byteLength(note.path)<250);
  }
});

test('Ranking handles an exhausted gap, equal ranks and placement at either edge',()=>{
  assert.equal(rankBetween(null,null),0);
  assert.ok(rankBetween(null,-1)<-1);assert.ok(rankBetween(3,null)>3);
  assert.equal(rankBetween(-4,8),2);
  assert.equal(rankBetween(1,1+Number.EPSILON),null);
  assert.equal(rankBetween(1,1),null);assert.equal(rankBetween(7,4),null);
  assert.equal(rankBetween(Number.MAX_VALUE,null),null);
  assert.deepEqual([{path:'b',rank:0},{path:'a',rank:0},{path:'c',rank:-3}].sort(byRank).map(t=>t.path),['c','a','b']);
});

test('Duplicate check ignores case, repeated spaces and ё, skipped card and closed tasks',()=>{
  const task=read(makeTask({title:'Проверить отчёт'}).content);
  const tasks=[task,{...task,path:'b',stage:'done'},{...task,path:'c',title:'Другой отчёт'}];
  assert.deepEqual(duplicates(tasks,' ПРОВЕРИТЬ  отчет '),[task]);
  assert.deepEqual(duplicates(tasks,'Проверить отчет',task.path),[]);
});
