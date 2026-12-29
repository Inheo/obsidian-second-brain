'use strict';

const groups = [
  ['Хронология', []],
  ['Люди', ['person']],
  ['Персонажи', ['character']],
  ['События, ситуации и периоды', ['event', 'situation', 'period']],
  ['Темы', ['topic']],
  ['Мои оценки', ['assessment']],
  ['Мысли', ['thought']],
  ['Цитаты', ['quote']],
  ['Книги и источники', ['book', 'source']],
  ['Другие статьи', ['article']],
  ['Другие записи', []]
];

const line = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
const items = value => (Array.isArray(value) ? value : [value]).map(line).filter(Boolean);
const plain = value => line(value).replace(/[\\\x60*_[\]<>#|~]/g, '\\$&');

// Сравниваем даты событий, не дату создания файла. Исходная подпись остаётся без изменений.
function dateOrder(label) {
  const date = label.replace(/^(?:ок\.?|около)\s*/i, '');
  const dmy = /^(\d{1,2})[./-](\d{1,2})[./-](\d{3,4})\b/.exec(date);
  const ymd = /^([−-]?\d{1,4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?!\d)/.exec(date);
  const russian = /^(?:(\d{1,2})\s+)?([а-яё]{3})[а-яё]*\.?\s+(\d{1,4})(?!\d)/i.exec(date);
  const month = russian && 'янв фев мар апр май июн июл авг сен окт ноя дек'.split(' ')
    .indexOf(russian[2].toLowerCase().replace(/^мая$/, 'май')) + 1;
  const bce = /до\s*(?:н\.?\s*э|нашей эры)|\bbc(?:e)?\b/i.test(label);
  const key = (y, m, d) => {
    const year = Number(y.replace('−', '-'));
    return (bce ? -Math.abs(year) : year) * 10000 + Number(m || 0) * 100 + Number(d || 0);
  };
  if (dmy) return key(dmy[3], dmy[2], dmy[1]);
  if (month) return key(russian[3], month, russian[1]);
  if (ymd) return key(ymd[1], ymd[2], ymd[3]);
  return Infinity;
}

function documentLink(path, title) {
  const label = line(title) || path.split('/').pop();
  if (/[\[\]#|^]/.test(path)) {
    const url = path.split('/').map(encodeURIComponent).join('/').replace(/\(/g, '%28').replace(/\)/g, '%29');
    return '[' + plain(label) + '](' + url + '.md)';
  }
  return '[[' + path + '|' + label.replace(/[\[\]|]/g, '') + ']]';
}

function sourceLink(source) {
  if (/^\[\[[^[\]]+\]\]$/.test(source)) return source;
  if (/^https?:\/\/[^\s<>]+$/i.test(source)) return '<' + source + '>';
  return plain(source);
}

function excerpt(hit) {
  const doc = hit.doc;
  // Дневник цитируем только по фрагменту, отобранному поиском.
  const raw = typeof hit.snippet === 'string' ? line(hit.snippet) : (/^daily\/|\/daily\//i.test(doc.path) ? '' : line(doc.body));
  if (!raw || raw === line(doc.title)) return '';
  const chars = Array.from(raw);
  return plain(chars.length <= 220 ? raw : chars.slice(0, 219).join('').trimEnd() + '…');
}

function articleBody(title, hits, question = '') {
  const lines = ['# ' + plain(title), ''];
  if (line(question)) lines.push('> ' + plain(question), '');
  lines.push('## Тезис', '', '', '## Текст', '');
  const buckets = groups.map(() => []);
  const paths = new Set();
  for (const hit of hits) {
    const doc = hit.doc;
    const path = String(doc?.path || '').replace(/\\/g, '/').replace(/\.md$/i, '');
    if (!path || paths.has(path)) continue;
    paths.add(path);
    const meta = doc.meta || {};
    const start = items(meta.start)[0], end = items(meta.end)[0];
    let group = groups.findIndex(([, kinds]) => kinds.includes(meta.kind));
    if (group < 0) group = groups.length - 1;
    const event = ['event', 'situation', 'period'].includes(meta.kind);
    const dated = event && (start || end);
    if (dated) group = 0;
    const when = start ? [start, end !== start && end].filter(Boolean).join(' — ') : end && 'по ' + end;
    const entry = ['- ' + (dated ? '**' + plain(when) + '** · ' : '') + documentLink(path, doc.title)];
    const fragment = excerpt(hit);
    if (fragment) entry.push('  ' + fragment);
    const sources = [...new Set(items(meta.source))].map(sourceLink);
    if (sources.length) entry.push('  ' + (sources.length === 1 ? 'Источник' : 'Источники') + ' · ' + sources.join(' · '));
    buckets[group].push({ order: dated ? dateOrder(start || end) : 0, text: entry.join('  \n') });
  }
  if (paths.size) lines.push('', '## Материалы');
  for (const [index, entries] of buckets.entries()) {
    if (!entries.length) continue;
    if (index === 0) entries.sort((a, b) => a.order - b.order);
    lines.push('', '### ' + groups[index][0], '', ...entries.map(entry => entry.text));
  }
  return lines.join('\n') + '\n';
}

module.exports = { articleBody };
