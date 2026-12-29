'use strict';
const { articleBody } = require('./draft');

const kinds = {
  thought: 'Мысль', assessment: 'Моя оценка', quote: 'Цитата',
  person: 'Человек', character: 'Персонаж', event: 'Событие', situation: 'Ситуация',
  period: 'Период', topic: 'Тема', book: 'Книга', source: 'Источник', project:'Проект', word:'Слово'
};
const quickKinds = ['thought', 'assessment', 'quote'];
const folders = {
  person:'people', character:'characters', event:'events', situation:'situations',
  period:'periods', topic:'topics', book:'wiki/book', source:'sources', project:'projects'
};
const baseTopics = ['История', 'Психология', 'Финансы', 'Литература', 'Разработка', 'Работа', 'Личное'];
const pad = n => String(n).padStart(2, '0');
const iso = d => [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
const dayLabel = d => iso(d).split('-').reverse().join('-');
const two = s => String(s ?? '').replace(/\s+/gu,' ').trim();
const fold = s => two(s).toLowerCase().replace(/ё/g,'е');
const unique = vals => {
  const seen = new Set();
  return vals.map(two).filter(v => v && !seen.has(fold(v)) && seen.add(fold(v)));
};
function list(raw) {
  if (Array.isArray(raw)) return unique(raw);
  if (!raw) return [];
  return unique(String(raw).split(/[,;\n]/u));
}
function label(link) {
  const raw = two(link);
  if (/^https?:\/\//i.test(raw)) return raw;
  return raw.replace(/^\[\[|\]\]$/g,'').split('|').pop().split('/').pop().replace(/\.md$/i,'');
}
function cleanName(value) {
  const s = Array.from(two(value).replace(/[<>:"/\\|?*#^[\]\x00-\x1f]/gu,' ').replace(/ +/g,' ')
    .replace(/^[. ]+/,'')).slice(0,86).join('').replace(/[ .]+$/,'');
  if (!s) throw new Error('В заголовке нужны буквы или цифры.');
  return /^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(s) ? '_'+s : s;
}
function asLink(v) {
  const s = two(v);
  if (/^https?:\/\/\S+$/i.test(s) || /^\[\[[^[\]]+\]\]$/.test(s)) return s;
  if (!s) return '';
  const name = cleanName(s);
  return '[['+name+(s===name?'':'|'+s.replace(/[\[\]|]/g,''))+']]';
}
function yaml(meta,body) {
  const lines = ['---'];
  for (const [k,v] of Object.entries(meta)) {
    if (!v || (Array.isArray(v) && !v.length)) continue;
    if (Array.isArray(v)) {
      lines.push(k+':');
      for (const x of v) lines.push('  - '+JSON.stringify(x));
    } else lines.push(k+': '+ (k==='created'?v:JSON.stringify(v)));
  }
  return lines.concat(['---','',body.trimEnd(),'']).join('\n');
}
function makeNote(input,now=new Date(),base='Notes') {
  const {kind='thought'}=input;
  if (!Object.hasOwn(kinds,kind)) throw new Error('Неизвестный вид записи.');
  const quick=quickKinds.includes(kind);
  const text=String(input.text||'').trim();
  if(kind==='word'){
    const term=two(input.term)||two(input.title);
    if(!term||!text)throw new Error('Впишите слово и его значение.');
    const name=cleanName(term);
    const example=two(input.example);
    const body=text+(example?'\n\n> Пример · '+example:'');
    return {path:'home/words/'+name+'.md',
      content:yaml({kind,created:iso(now),term,aliases:name===term?[]:[term],source:asLink(input.source)},body)};
  }
  if (quick&&!text) throw new Error('Сначала запишите мысль.');
  if (!quick&&!two(input.title)) throw new Error('Укажите название карточки.');
  const short=Array.from(two(text).replace(/[\x60_*#[\]>]/g,'')).slice(0,55).join('').replace(/[ .,!?;:—-]+$/g,'');
  const name=cleanName(two(input.title)||(short||kinds[kind]));
  const prefix=quick?iso(now)+' '+pad(now.getHours())+pad(now.getMinutes())+' — ':'';
  const aliases=list(input.aliases);
  if (two(input.title)&&name!==two(input.title)) aliases.unshift(two(input.title));
  const meta={
    kind, created:iso(now), aliases:unique(aliases), topics:list(input.topics).map(v=>v.replace(/^#/,'')).filter(Boolean),
    ...(kind==='book'&&two(input.author)?{author:two(input.author)}:{}),
    ...(kind==='project'&&two(input.goal)?{goal:two(input.goal)}:{}),
    subjects:unique(list(input.subjects).map(asLink)),
    related:unique(list(input.related).map(asLink)),
    source:asLink(input.source), start:two(input.start), end:two(input.end)
  };
  const main=kind==='quote'?text.split(/\r?\n/).map(s=>'> '+s).join('\n'):text;
  const body=(main?main+'\n\n':'')+'[['+(base?base+'/':'')+'daily/'+dayLabel(now)+'|'+dayLabel(now)+']]';
  return {path:'home/'+(quick?'ideas':folders[kind])+'/'+prefix+name+'.md',content:yaml(meta,body)};
}
function makeArticle({title,question,query},hits,now=new Date()) {
  if (!two(title)) throw new Error('Укажите название статьи.');
  if (!hits?.length) throw new Error('Выберите материалы.');
  return {path:'home/articles/'+cleanName(title)+'.md',
    content:yaml({kind:'article',created:iso(now),query:two(query),status:'Черновик'},articleBody(title,hits,question))};
}
// The original vocabulary is a plain Markdown file with no frontmatter.
function isVocabulary(doc) {
  return doc?.meta?.kind==='word'||/^(?:Notes\/)?(?:New Words\.md$|home\/words\/)/i.test(doc?.path||'');
}
function allowedPath(path) {
  return typeof path==='string' && !path.includes('\\') && !path.startsWith('/') &&
    path.split('/').every(bit=>bit&&!bit.startsWith('.')) &&
    !/^(?:meta\/|AGENTS\.md$|Второй мозг\.md$)/iu.test(path) && /\.md$/i.test(path);
}
// Поддерживаем YAML, создаваемый здесь и редактором свойств Obsidian. Не исполняем содержимое заметки.
function scalar(s) {
  const v=two(s);
  if (v.startsWith('"')||v.startsWith('[')) {
    try {const x=JSON.parse(v); if (typeof x==='string'||Array.isArray(x)) return x;} catch {}
  }
  if (v.startsWith("'")&&v.endsWith("'")) return v.slice(1,-1).replace(/''/g,"'");
  if (v.startsWith('[')&&v.endsWith(']')&&!v.startsWith('[[')) return list(v.slice(1,-1)).map(scalar);
  return v;
}
function parseDoc(path,raw) {
  let body=raw.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const title=path.split('/').pop().replace(/\.md$/i,'');
  const fm=/^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(body);
  const meta={};
  if (fm?.index===0) {
    body=body.slice(fm[0].length).trimStart();
    let key='';
    for (const line of fm[1].split('\n')) {
      const field=/^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
      if (field) {
        key=field[1]; meta[key]=field[2]?scalar(field[2]):[];
      } else if (key && Array.isArray(meta[key]) && /^\s*-\s+/.test(line)) {
        meta[key].push(scalar(line.replace(/^\s*-\s+/,'')));
      }
    }
  }
  if (!meta.kind) {
    if (/(?:^|\/)home\/wiki\//i.test(path)&&/^\s*-\s*Название:/imu.test(body)) meta.kind='book';
    if (/(?:^|\/)daily\//i.test(path)) meta.kind='day';
    if (/(?:^|\/)weekly\//i.test(path)) meta.kind='week';
  }
  if (!list(meta.topics).length) {
    const m=/^-[ \t]*Темы:[ \t]*([^\n]*)/imu.exec(body);
    if (m && m[1].trim()!=='-') meta.topics=list(m[1]);
  }
  return {path,title,body,meta};
}
function journal(type,now=new Date(),base='Notes') {
  const weekly=type==='week';
  const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-(weekly?(now.getDay()+6)%7:0),12);
  const stop=new Date(start);stop.setDate(start.getDate()+(weekly?7:1));
  const end=new Date(stop);end.setDate(end.getDate()-1);
  const section=weekly?'Неделя · '+dayLabel(start)+' — '+dayLabel(end):dayLabel(start);
  const path=weekly?'weekly/'+iso(start)+'.md':'daily/'+dayLabel(start)+'.md';
  const before=weekly?'## Что повторялось в моих записях?\n\n\n## Где изменилось моё мнение?\n\n\n## Что попробую дальше?':'## Задачи\n\n\n## Личное\n\n\n## Работа';
  const fence=String.fromCharCode(96).repeat(3);
  const board=[fence+'second-brain-plan',iso(start)+' '+iso(stop),fence].join('\n');
  const query=[fence+'dataview','LIST FROM '+JSON.stringify(base?base+'/home':'home'),
    'WHERE date(created) >= date('+iso(start)+') AND date(created) < date('+iso(stop)+')','SORT file.name ASC',fence];
  const plan=weekly?'## Задачи недели\n\n'+board+'\n\n'+before:before.replace('## Задачи','## Задачи\n\n'+board);
  return {path,content:yaml({kind:type,created:iso(now)},'# '+section+'\n\n'+plan+'\n\n## Записи '+(weekly?'недели':'дня')+'\n\n'+query.join('\n'))};
}
module.exports={kinds,quickKinds,baseTopics,iso,dayLabel,two,fold,unique,list,label,cleanName,
  makeNote,makeArticle,allowedPath,isVocabulary,parseDoc,journal};
