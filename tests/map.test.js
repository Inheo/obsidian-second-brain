'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {graphModel,neighbors,sharedTopics,searchMap,overview,topicId,connectedOrder}=require('../src/map-model');
const {parseDoc}=require('../src/core');
const note=(title,kind,meta={},body='',folder='home/'+kind)=>({
  path:'Notes/'+folder+'/'+title+'.md',title,meta:{kind,...meta},body
});

test('Topic hubs join different kinds, legacy folders, properties and hashtags without editing files',()=>{
  const docs=[
    note('Вчера','thought',{topics:['Финансы'],created:'2020-06-02'}),
    note('Сегодня','thought',{topics:['[[Финансы]]'],created:'2020-06-05'},'#finance'),
    note('Инвестор','person',{tags:['finance']}),
    note('Ярмарка','event',{},'#finance #Торговля'),
    parseDoc('Notes/home/wiki/finance/Справочник.md','- Название: Справочник'),
    parseDoc('Notes/home/wiki/history book/Учебник.md','- Название: Учебник')
  ];
  const before=structuredClone(docs);
  const model=graphModel(docs);
  const hub=model.nodes.get(topicId('#finance'));
  assert.equal(model.first.doc,docs[1]);
  assert.equal(hub.title,'Финансы');
  assert.equal(hub.links.size,5);
  assert.equal(sharedTopics(model.first).length,4);
  assert.deepEqual(sharedTopics(hub),[]);
  assert.equal(model.edges.length,7);
  assert.deepEqual(hub.links.get(docs[1].path).reasons,['Тема записи']);
  assert.deepEqual(hub.links.get(docs[3].path).reasons,['Метка #finance']);
  assert.deepEqual(hub.links.get(docs[4].path).reasons,['Раздел книг · Финансы']);
  assert.equal(model.nodes.get(topicId('История')).links.size,1);
  assert.equal(searchMap(model,'#финансы')[0],hub);
  assert.deepEqual(docs,before);
});

test('A real topic takes precedence over a virtual one, with alias, source and author navigation',()=>{
  const topic=note('Литература','topic',{aliases:['Книги']});
  const person=note('Антон Чехов','person',{aliases:['А. Чехов']});
  const book=note('Вишнёвый сад','book',{topics:['Книги']});
  const idea=note('Мнение','assessment',{
    topics:['[[home/topic/Литература|Пьесы]]'],subjects:['Театр','Новая постановка'],
    source:'[[Вишнёвый сад]]'
  },'[[Вишнёвый сад|текст]] и [ещё](../person/Антон%20Чехов.md).');
  const model=graphModel([idea,book,person,topic],{'home/book/Вишнёвый сад.md':{author:'Антон Чехов'}});
  const n=model.nodes.get(idea.path);
  assert.equal(model.topicsByName.get(topicId('Пьесы')),topic.path);
  assert.equal(model.topicsByName.get(topicId('Книги')),topic.path);
  assert.equal(model.nodes.get(topic.path).links.size,2);
  assert.deepEqual(n.links.get(book.path).reasons,['Источник','Ссылка в тексте']);
  assert.deepEqual(n.links.get(person.path).reasons,['Ссылка в тексте']);
  assert.deepEqual(model.nodes.get(person.path).links.get(book.path).reasons,['Книга автора']);
  assert.equal(neighbors(n)[0].node.doc,topic);
  assert.equal(neighbors(n).filter(x=>x.node.group==='subject').length,2);
  assert.ok(searchMap(model,'Чехов').some(x=>x.doc===book));
  assert.equal(searchMap(model,'А. Чехов')[0].doc,person);
});

test('Ambiguous short names, hidden files, comments, examples and URLs do not become links',()=>{
  const a=note('Вера','person'),b=note('Вера','person',{},'','home/names');
  const source=note('Учебный пример','book');
  const idea=note('Наблюдение','thought',{subjects:['Вера','[[New Words]]','[[AGENTS]]']},
    'Вера, [[Вера]], [[home/names/Вера]], [[New Words]].\n'+
    '%% #secret [[Учебный пример]] %% <!-- #hidden -->\n'+
    '~~~md\n#example [[Учебный пример]]\n~~~\n'+
    '\x60#inline\x60 https://example.org/#ignored\n');
  const hidden=['New Words','home/words/Знание','AGENTS','daily/2020-01-01','tasks/План',
    'meta/second-brain/README','Второй мозг','home/note/Доска - Книги'].map(p=>parseDoc('Notes/'+p+'.md','#hidden'));
  const docs=[a,b,idea,source,...hidden,parseDoc('Notes/.obsidian/test.md','')];
  const model=graphModel(docs);
  assert.equal(model.all.length,4);
  assert.deepEqual(model.edges,[[idea.path,b.path]]);
  const full=graphModel(docs,{},true);
  assert.equal(full.all.filter(n=>n.group==='service').length,hidden.length);
  assert.deepEqual(full.edges,model.edges);
  assert.ok(!full.nodes.has(topicId('hidden')));
});

test('The same topic or subject stays shared, and resolves to its card once created',()=>{
  const a=note('Путешествие','thought',{subjects:['[[Перевал]]','Альпы']});
  const b=note('Вершины','source',{topics:['Альпы'],subjects:['Перевал']});
  const {nodes}=graphModel([a,b]);
  assert.equal(nodes.get('subject:перевал').links.size,2);
  assert.equal(nodes.get(topicId('Альпы')).links.size,2);
  const card=parseDoc('Notes/Перевал.md','');
  const next=graphModel([a,b,card]);
  assert.equal(next.nodes.get(card.path).links.size,2);
  assert.ok(!next.nodes.has('subject:перевал'));
});

test('A thousand notes form a single star with stable paging, without generating pairs',()=>{
  const docs=Array.from({length:1000},(_,i)=>note('Запись '+i,'thought',{topics:['Наука']}));
  const model=graphModel(docs);
  assert.equal(model.edges.length,1000);
  assert.equal(model.nodes.size,1001);
  assert.equal(sharedTopics(model.first).length,5);
  const sorted=connectedOrder(model.all);
  assert.equal(sorted[1].title,'Наука');
  assert.equal(new Set(sorted).size,1001);
  assert.equal(connectedOrder(docs.slice(0,2).map(d=>model.nodes.get(d.path))).length,2);
  for(const [width,height,cols] of [[794,576,6],[544,864,4]]){
    const points=overview(sorted.slice(0,36),width,height,cols);
    assert.equal(points.length,36);
    assert.equal(new Set(points.map(p=>p.x+':'+p.y)).size,36);
    assert.ok(points.every(p=>p.x>=58&&p.x<=width-58&&p.y>=24&&p.y<=height-60));
  }
  assert.equal(graphModel([]).first,undefined);
});

test('Shared themes are ranked, explained, and do not duplicate direct links',()=>{
  const one=note('Наблюдения','thought',{topics:['Природа','Море'],related:['Пролив']});
  const direct=note('Пролив','event',{topics:['Природа','Море']});
  const match=note('Остров','book',{topics:['Море','Природа']});
  const other=note('Лес','source',{topics:['Природа']});
  const model=graphModel([one,direct,other,match]);
  const similar=sharedTopics(model.first);
  assert.deepEqual(similar.map(e=>e.node.title),['Остров','Лес']);
  assert.deepEqual(similar[0].topics,['Природа','Море']);
  assert.equal(model.first.links.size,3);
});
