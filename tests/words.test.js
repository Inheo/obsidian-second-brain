'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {legacyWords, wordKey, wordSet, dueWords, rate, progressOf} = require('../src/words');

const body = '\uFEFFПолёт\u00a0\r\n\t**Раз**\r\n\t**Два**\r\n\r\nГолос\n  Звук';
const card = {term: 'Полёт'};
const now = new Date(2026, 11, 31, 23, 58);

test('A mixed dictionary preserves old text, sources, examples, progress and normalized duplicates',()=>{
  const {wordEntry,appendWord,wordLine}=require('../src/words');
  const previous='\uFEFFПервое\r\n\t**Раз**';
  const extra=wordEntry('Полёт','Строка 1\nСтрока 2','Лёгкий полёт.','[[Путешествие|Книга]]');
  const raw=appendWord(previous,extra);
  assert.ok(raw.startsWith(previous+'\r\n\r\n'));
  assert.ok(!raw.replace(/\r\n/g,'').includes('\n'));
  assert.equal(wordLine(raw,'полет'),3);
  assert.equal(wordLine(raw,'забыто'),-1);
  assert.throws(()=>appendWord(raw,wordEntry('  ПОЛЕТ ','test')),/уже есть/);
  const cards=wordSet([{path:'New Words.md',body:raw}]);
  assert.deepEqual(cards[1],{path:'New Words.md',term:'Полёт',meaning:'Строка 1\nСтрока 2',
    example:'Лёгкий полёт.',source:'[[Путешествие|Книга]]'});
  const grades=rate(card,{},'good',now);
  assert.deepEqual(dueWords(cards,grades,now).map(c=>c.term),['Первое']);
  assert.equal(progressOf(cards[1],grades),progressOf(card,grades));
});

test('A thousand terms share a single Markdown file and keep a five-card review batch',()=>{
  const {wordEntry,appendWord}=require('../src/words');
  const make=i=>wordEntry('Термин '+i,'Смысл '+i,'Пример '+i,'https://example.org/'+i);
  const raw=Array.from({length:999},(_,i)=>make(i).content).join('\n');
  const cards=wordSet([{path:'Notes/New Words.md',body:appendWord(raw,make(999))}]);
  assert.equal(cards.length,1000);
  assert.equal(new Set(cards.map(c=>c.path)).size,1);
  assert.equal(cards.at(-1).source,'https://example.org/999');
  assert.equal(dueWords(cards,{}).length,5);
});

test('Old words preserve definitions, spaces, CRLF and Unicode variants', () => {
  assert.deepEqual(legacyWords(body), [
    {term:'Полёт', meaning:'Раз\nДва', example:''},
    {term:'Голос', meaning:'Звук', example:''}
  ]);
  assert.equal(wordKey('  ПОЛЕ\u0308Т\u00a0  вниз'), wordKey('полет вниз'));
  assert.notEqual(wordKey('__proto__'), '__proto__');
});

test('New cards override legacy definitions in any order, with sources and multiline examples', () => {
  const old = Object.freeze({path:'Notes/New Words.md',body});
  const newCard = {path:'Notes/home/words/Полёт.md', title:'Файл', meta:{kind:'word',term:'Полет',source:'[[Книга]]'},
    body:'Новое\nзначение\n\n> Пример · Строка\n> Пример продолжается\n'};
  const extra = {path:'home/words/X.md', title:'X', meta:{kind:'word'}, body:'Символ'};
  const unrelated = {path:'Notes/home/New Words.md',body:'Другое\n\tОставить'};
  for (const docs of [[old, newCard, extra, unrelated], [newCard, old, extra]]) {
    const cards = wordSet(docs);
    assert.equal(cards.length, 3);
    assert.deepEqual(cards[0], {term:'Полет',meaning:'Новое\nзначение',example:'Строка\nПример продолжается',
      path:newCard.path,source:'[[Книга]]'});
    assert.equal(cards[2].term, 'X');
  }
  assert.equal(wordSet([{path:'New Words.md',body:body+'\nГолос\n\tРечь'}])[1].meaning,'Звук\nРечь');
});

test('Good answers cross the year and advance through the full schedule without mutations', () => {
  let progress = Object.freeze({});
  assert.equal(progressOf(card,progress),null);
  for (const [i,n] of [1,3,7,14,30,60,90,90].entries()) {
    const previous = progress;
    progress = rate(card,progress,'good',now);
    assert.notEqual(previous,progress);
    const entry = Object.freeze(progressOf(card,progress));
    assert.equal(entry.last,'2026-12-31');
    assert.equal(entry.due, new Date(Date.UTC(2026,11,31+n)).toISOString().slice(0,10));
    assert.equal(entry.step,Math.min(i+1,7));
  }
  assert.equal(progressOf(card, rate(card,progress,'again',now)).step,0);
  assert.equal(progressOf(card, rate(card,progress,'again',now)).due,'2027-01-01');
  assert.equal(progressOf(card,rate(card,{},'easy',now)).due,'2027-01-03');
  assert.equal(progressOf(card,rate(card,{},'good',new Date(2028,1,28,0,1))).due,'2028-02-29');
  assert.throws(()=>rate(card,{},'invalid',now));
});

test('Review history retains the last legacy day and never records a day twice',()=>{
  const p={[wordKey(card.term)]:{due:'2026-12-30',last:'2026-12-29',step:2}};
  const a=rate(card,p,'good',now);
  const b=rate(card,a,'easy',now);
  assert.deepEqual(progressOf(card,b).history,['2026-12-29','2026-12-31']);
  assert.equal(progressOf(card,p).history,undefined);
});

test('Due reviews precede unseen words, excluding future reviews and limiting the batch', () => {
  const cards = Array.from('ABCDEFGH',term=>({term}));
  const p = {
    [wordKey('B')]:{due:'2026-12-31',step:1},
    [wordKey('C')]:{due:'2027-01-01',step:2},
    [wordKey('D')]:{due:'2026-12-29',step:1}
  };
  assert.equal(dueWords(cards,p,now).map(x=>x.term).join(''),'DBAEF');
  assert.deepEqual(dueWords(cards,p,now,0),[]);
  assert.deepEqual(dueWords(cards,p,now,1),[cards[3]]);
  assert.equal(progressOf(cards[2], rate(card,p,'good',now)),p[wordKey('C')]);
});
