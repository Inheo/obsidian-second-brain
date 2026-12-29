'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { articleBody } = require('../src/draft');

function hit(title, kind, meta = {}, snippet = '', body = '') {
  return { doc: { path: 'Notes/home/' + title + '.md', title, body, meta: { kind, ...meta } }, snippet };
}

test('Draft has room for writing and omits unused groups', () => {
  const empty = articleBody('Статья', []);
  assert.equal(empty, '# Статья\n\n## Тезис\n\n\n## Текст\n\n');
  const text = articleBody('Статья', [hit('Человек', 'person')], 'Как изменились взгляды?');
  assert.match(text, /^# Статья\n\n> Как изменились взгляды\?/);
  assert.match(text, /### Люди\n\n- \[\[Notes\/home\/Человек\|Человек\]\]/);
  assert.doesNotMatch(text, /Хронология|оценки|undefined|null/);
});

test('Russian month names, an open-ended range and no duplicated material in the timeline', () => {
  const text = articleBody('Весна', [
    hit('Май', 'event', { start: '1 мая 1900' }),
    hit('Лето', 'period', { end: 'июль 1900' }),
    hit('Апрель', 'event', { start: '1900-04-30' }),
    hit('Февраль', 'event', { start: '28 февраля 1900' })
  ]);
  const labels = Array.from(text.matchAll(/- \*\*(.+?)\*\* · /g), match => match[1]);
  assert.deepEqual(labels, ['28 февраля 1900', '1900-04-30', '1 мая 1900', 'по июль 1900']);
  assert.equal(text.match(/\[\[Notes/g).length, 4);
});

test('Dated events are ordered by historical date, never by creation date', () => {
  const text = articleBody('История', [
    hit('Встреча', 'situation', { start: '2022-10-15', created: '2020-01-01' }),
    hit('Реформы', 'period', { start: ['336 до н. э.'], end: '323 до н. э.' }),
    hit('Рождение', 'event', { start: '356 до н. э.' }),
    hit('Звонок', 'event', { start: '14.10.2022' }),
    hit('Без даты', 'event', { created: '1900-03-01' }),
    hit('Республика', 'period', { start: 1900, end: 1918 })
  ]);
  const labels = Array.from(text.matchAll(/- \*\*(.+?)\*\* · /g), match => match[1]);
  assert.deepEqual(labels, ['356 до н. э.', '336 до н. э. — 323 до н. э.', '1900 — 1918', '14.10.2022', '2022-10-15']);
  assert.match(text, /### События, ситуации и периоды\n\n- \[\[Notes\/home\/Без даты/);
  assert.doesNotMatch(text, /1900-03-01|2020-01-01/);
});

test('Opinions, quotations and old notes stay distinct, with stable links and sources', () => {
  const opinion = hit('Решение', 'assessment', { source: ['[[Книга]]', '[[Книга]]', 'https://example.org/a'] }, 'Я бы поступил иначе.');
  const text = articleBody('Разбор', [
    hit('Разговор', 'quote', { source: '[[Книга другая|Автор]]' }, 'О прошлом'),
    opinion, opinion,
    { doc: { path: 'Notes/old/Решение.md', title: 'Решение', body: 'Старая заметка' } }
  ]);
  assert.equal(text.match(/\[\[Notes\/home\/Решение\|Решение\]\]/g).length, 1);
  assert.equal(text.match(/\[\[Книга\]\]/g).length, 1);
  assert.match(text, /### Мои оценки[^#]*Я бы поступил иначе\.[^#]*<https:\/\/example.org\/a>/);
  assert.match(text, /### Цитаты[^#]*Источник · \[\[Книга другая\|Автор\]\]/);
  assert.match(text, /### Другие записи[^#]*\[\[Notes\/old\/Решение\|Решение\]\][^#]*Старая заметка/);
});

test('Keep only short plain excerpts and do not copy unrelated diary entries', () => {
  const diary = { doc: { path: 'Notes/daily/05-04-2031.md', title: '05-04-2031', body: 'Личные записи' } };
  const text = articleBody('Избранное', [
    diary, hit('Тема', 'thought', {}, '![[картинка]]\n## Заголовок ' + 'а'.repeat(300) + 'Хвост', 'Не брать')
  ]);
  assert.doesNotMatch(text, /Личные записи|!\[\[картинка\]\]|\n## Заголовок|Хвост|Не брать/);
  assert.match(text, /…/);
  assert.match(text, /\[\[Notes\/daily\/05-04-2031\|05-04-2031\]\]/);
});
