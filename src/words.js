'use strict';

const intervals = [1, 3, 7, 14, 30, 60, 90];
const clean = s => String(s ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');
const wordKey = term => 'word:' + clean(term).toLowerCase().replace(/ё/g, 'е');
const lines = body => String(body ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const unbold = value => value.trim().replace(/^\*\*(.+)\*\*$/, '$1').trim();

function legacyWords(body) {
  const cards = [];
  let term = '', definitions = [];
  function flush() {
    if (term && definitions.length) cards.push({term, meaning: definitions.join('\n'), example: ''});
    definitions = [];
  }
  for (const raw of lines(body).split('\n')) {
    if (!raw.trim()) continue;
    if (/^\s/u.test(raw)) {
      const meaning = unbold(raw);
      if (meaning) definitions.push(meaning);
    } else {
      flush();
      term = clean(unbold(raw));
    }
  }
  flush();
  return cards;
}

function wordSet(docs) {
  const cards = new Map();
  for (const doc of docs) {
    if (!/^(?:Notes[\\/])?New Words\.md$/i.test(doc.path)) continue;
    for (const word of legacyWords(doc.body)) {
      const key = wordKey(word.term);
      const prior = cards.get(key);
      if (prior) {
        prior.meaning = [...new Set((prior.meaning + '\n' + word.meaning).split('\n'))].join('\n');
      } else cards.set(key, {...word, path: doc.path, source: ''});
    }
  }
  // Отдельная карточка заменяет старое определение в колоде без изменения исходника.
  const seen = new Set();
  for (const {meta, title, body, path} of docs) {
    if (meta?.kind !== 'word') continue;
    const term = clean(meta.term) || clean(title);
    const key = wordKey(term);
    const text = lines(body).trim();
    const marker = /^>[ \t]*Пример[ \t]*·[ \t]*/m.exec(text);
    const meaning = marker ? text.slice(0, marker.index).trim() : text;
    const example = marker ? text.slice(marker.index + marker[0].length).replace(/^>[ \t]?/gm, '').trim() : '';
    if (!term || !meaning || seen.has(key)) continue;
    seen.add(key);
    cards.set(key, {term, meaning, example, path, source: meta.source || ''});
  }
  return Array.from(cards.values());
}

function localDay(now, delta = 0) {
  // Работать с календарными днями даже при переходе на летнее время.
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta, 12);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function progressOf(card, progress) {
  const key = wordKey(card.term);
  const entry = progress && Object.hasOwn(progress, key) && progress[key];
  return entry && typeof entry === 'object' && typeof entry.due === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(entry.due) ? entry : null;
}

function dueWords(cards, progress, now = new Date(), limit = 5) {
  const today = localDay(now);
  const reviews = [], fresh = [];
  for (const card of cards) {
    const entry = progressOf(card, progress);
    if (!entry) fresh.push(card);
    else if (entry.due <= today) reviews.push({card, due: entry.due});
  }
  reviews.sort((a, b) => a.due.localeCompare(b.due));
  return reviews.map(r => r.card).concat(fresh).slice(0, Math.max(0, limit));
}

function rate(card, progress, grade, now = new Date()) {
  if (!['again', 'good', 'easy'].includes(grade)) throw new Error('Неизвестная оценка слова.');
  if (!clean(card.term)) throw new Error('Укажите слово.');
  const old = progressOf(card, progress);
  const prev = Number.isInteger(old?.step) && old.step >= 0 ? old.step : 0;
  const step = grade === 'again' ? 0 : Math.min(intervals.length, prev + (grade === 'easy' ? 2 : 1));
  const due = localDay(now, intervals[step - 1] || 1);
  const last=localDay(now);
  const history=[...new Set([...(Array.isArray(old?.history)?old.history:[]),old?.last,last].filter(Boolean))];
  return {...progress, [wordKey(card.term)]: {...old, step, due, last, history}};
}

module.exports = {legacyWords, wordKey, wordSet, dueWords, rate, progressOf};
