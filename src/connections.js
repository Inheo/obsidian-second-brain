'use strict';
const {allowedPath, quickKinds, list, fold, two, unique} = require('./core');
const {parse, stem, linkInfo} = require('./search');

const entities = new Set(['person','character','book','source','topic','event','situation','period','project']);
const legacy = new Map([['finance','Финансы'],['trading','Трейдинг']]);
// Obsidian files can differ by ё/е even when their names are ambiguous for search.
const pathKey = s => s.trim().replace(/\\/g,'/').replace(/\.md$/i,'').replace(/^\/?(?:Notes\/)?/i,'').toLowerCase();
const visible = d => !!d?.title && allowedPath(d.path) &&
  !/(?:^|\/)(?:daily|weekly|meta|tasks|words|templates?)\/|(?:^|\/)(?:AGENTS|Второй мозг|New Words|\d\d-\d\d-\d{4}|Доска - .+)\.md$/iu.test(d.path) &&
  !['word','day','week','task','kanban'].includes(d.meta?.kind) && !d.meta?.['kanban-plugin'];
const words = s => (fold(s).normalize('NFC').match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu)||[]).map(stem);
const skipCode = s => String(s||'').replace(/^[ \t]*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|(?![\s\S]))/gm,' ')
  .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->/g,' ')
  .replace(/\x60[^\x60\n]*\x60|https?:\/\/\S+/gi,' ');
const prose = s => skipCode(s).replace(/!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)/g,'\n');
const tagName = value => {
  const name=linkInfo(value.replace(/^#/,'')).label;
  return legacy.get(fold(name))||name;
};
function content(doc){
  return prose(doc.body).replace(/^\s*[-*]\s*(?:Автор[ы]?|Название|Начато|Закончено|Оценка|Издательство|Страниц|Статус)\s*:.*$/gim,'');
}
function topicSources(doc){
  const found=new Map();
  function add(raw,reason){
    const name=tagName(raw);
    if(!/\p{L}/u.test(name)||name.length>60||found.has(fold(name)))return;
    found.set(fold(name),{name,reason,raw});
  }
  for(const name of list(doc.meta?.topics))add(name,'Тема записи');
  for(const tag of list(doc.meta?.tags))add(tag,'Метка #'+tag.replace(/^#/,''));
  for(const [,tag] of content(doc).matchAll(/(?:^|\s)#([\p{L}][\p{L}\p{N}_/-]*)/gu))add(tag,'Метка #'+tag);
  if(/\/wiki\/finance\//i.test(doc.path||''))add('Финансы','Раздел книг · Финансы');
  if(/\/wiki\/history book\//i.test(doc.path||''))add('История','Раздел книг · История');
  return [...found.values()];
}
const topics=doc=>topicSources(doc).map(t=>t.name);

// Both the literal name and its inflected form must refer to one card.
// A collision stays ambiguous even if one of the files appears later in the vault.
function remember(map,key,value){
  if(key)map.set(key,map.has(key)&&map.get(key)!==value?null:value);
}
function catalog(docs){
  const files=new Map(), names=new Map(), phrases=new Map(), firstNames=new Map();
  for(const doc of docs){
    if(!visible(doc))continue;
    const path=pathKey(doc.path);
    if(files.has(path))continue;
    files.set(path,doc);
    for(const name of unique([doc.title,...list(doc.meta?.aliases)])){
      remember(names,fold(name),doc);
      if(!entities.has(doc.meta?.kind)||!/\p{L}/u.test(name))continue;
      const keys=words(name);
      if(!keys.length||keys.length>24)continue;
      if(['person','character'].includes(doc.meta.kind))remember(firstNames,keys[0],doc);
      remember(phrases,keys.join(' '),doc);
    }
  }
  function resolve(ref,from=''){
    const key=pathKey(ref);
    if(!key.includes('/'))return names.get(fold(key));
    if(files.has(key))return files.get(key);
    const parts=pathKey(from).split('/').slice(0,-1);
    for(const part of key.split('/')){
      if(part==='..')parts.pop();
      else if(part!=='.')parts.push(part);
    }
    return files.get(parts.join('/'));
  }
  const starts=new Map();
  for(const [phrase,doc] of phrases){
    const keys=phrase.split(' '), head=keys[0];
    if(!starts.has(head))starts.set(head,[]);
    starts.get(head).push({keys,doc});
  }
  for(const group of starts.values())group.sort((a,b)=>b.keys.length-a.keys.length);
  function mentions(s){
    const found=new Set();
    for(const chunk of prose(s).split(/[.!?;:,\n]/)){
      const text=chunk.normalize('NFC');
      const raw=Array.from(text.matchAll(/[\p{L}\p{N}]+(?:\+\+|#)?/gu));
      const keys=raw.map(m=>stem(fold(m[0])));
      for(let i=0;i<keys.length;i++){
        const match=starts.get(keys[i])?.find(item=>item.keys.every((key,j)=>keys[i+j]===key));
        if(!match)continue;
        const {doc,keys:parts}=match;
        const n=i;i+=parts.length-1;
        if(!doc)continue;
        // Don't confuse a short name with a different ruler or an ordinary noun with a book.
        if(/^(?:[IVXLCDM]+|\d+)$/i.test(raw[i+1]?.[0]||'')&&['person','character'].includes(doc.meta.kind))continue;
        if(parts.length===1){
          const word=raw[n][0], before=text.slice(0,raw[n].index).trimEnd();
          const quoted=/[«“„"']$/.test(before);
          if([...word].length<4&&!quoted)continue;
          if(['person','character'].includes(doc.meta.kind)){
            if(firstNames.get(parts[0])===null||!/^\p{Lu}/u.test(word))continue;
          }else if(!quoted){
            if(['book','source'].includes(doc.meta.kind)&&!/(?:книг[аеуи]|роман[аеу]?|читаю)$/i.test(before))continue;
            if(!/^\p{Lu}/u.test(word)&&doc.meta.kind!=='topic')continue;
          }
        }
        found.add(doc);
      }
    }
    return found;
  }
  return {files,resolve,mentions};
}

function enrich(docs,input){
  if(!quickKinds.includes(input.kind??'thought'))return {...input};
  const {resolve,mentions}=catalog(docs);
  const related=list(input.related);
  const current={title:input.title||'',body:skipCode(input.text),meta:{
    ...input,related,subjects:list(input.subjects),topics:list(input.topics)
  }};
  const added=new Set();
  for(const ref of parse(current).links){
    const doc=resolve(ref);
    if(doc&&entities.has(doc.meta?.kind))added.add(doc);
  }
  let count=0;
  for(const doc of mentions(current.title+'\n'+current.body)){
    if(added.has(doc)||/[\[\]#|^\n]/.test(doc.path+doc.title))continue;
    added.add(doc);
    related.push('[['+doc.path.replace(/\.md$/i,'')+'|'+doc.title+']]');
    if(++count===6)break;
  }
  const own=list(input.topics);
  const seen=new Set(own.map(t=>fold(tagName(t))));
  const extra=unique([...topics(current),...Array.from(added).flatMap(d=>[
    ...(d.meta.kind==='topic'?[d.title]:[]),...topics(d)
  ])]).filter(t=>!seen.has(fold(t))).slice(0,5);
  return {...input,related,topics:[...own,...extra]};
}

function describe(doc,index){
  const row=parse(doc);
  const links=new Map(), mentioned=index.mentions(doc.title+'\n'+doc.body);
  for(const ref of row.links){
    const target=index.resolve(ref,doc.path);
    if(target)links.set(target,target.title);
    else if(target===undefined&&!ref.includes('/')&&!/^\d\d-\d\d-\d{4}$/.test(ref))links.set(fold(ref),ref);
  }
  if(/^https?:\/\//i.test(doc.meta?.source))links.set(doc.meta.source,'общий источник');
  for(const d of mentioned)if(d!==doc)links.set(d,d.title);
  const terms=new Set(words(content(doc)).filter(k=>k.length>=5&&!/^(?:котор|потом|своих|кажд|всегда|ничего|можно|чтобы|будет|нужно|только|книг|текст|мысл)/.test(k)));
  return {links,mentioned,terms,tags:new Map(topics(doc).map(t=>[fold(t),t])),row};
}
function common(a,b){for(const key of a.keys())if(b.has(key))return a.get(key)}

// Recommendations are calculated while reading. They never become stored links by themselves.
function connections(docs,doc,limit=5){
  if(!visible(doc)||!(limit>0))return [];
  const index=catalog([doc,...docs]);
  const base=describe(doc,index), matches=[];
  for(const candidate of index.files.values()){
    if(candidate===doc)continue;
    const other=describe(candidate,index);
    const direct=(from,to)=>from.row.links.some(ref=>index.resolve(ref,from.row.doc.path)===to);
    const shared=common(base.links,other.links), topic=common(base.tags,other.tags);
    let score,reason;
    if(direct(base,candidate)){score=100;reason='Ссылка из этой записи'}
    else if(direct(other,doc)){score=95;reason='Ссылается на эту запись'}
    else if(base.mentioned.has(candidate)){score=85;reason='Упоминается в тексте'}
    else if(other.mentioned.has(doc)){score=80;reason='Упоминает эту карточку'}
    else if(shared){score=70;reason=shared==='общий источник'?'Общий источник':'Связаны через «'+shared+'»'}
    else if(topic){score=55;reason='Общая тема · '+topic}
    else{
      let count=0;
      for(const term of base.terms)if(other.terms.has(term))count++;
      if(count<2||count<Math.min(base.terms.size,other.terms.size)*.12)continue;
      score=30+Math.min(count,20);
      reason='Похожие слова в тексте';
    }
    matches.push({doc:candidate,reason,score});
  }
  return matches.sort((a,b)=>b.score-a.score||
    String(b.doc.meta?.created||'').localeCompare(String(a.doc.meta?.created||''))||
    a.doc.path.localeCompare(b.doc.path,'ru')).slice(0,limit).map(({doc,reason})=>({doc,reason}));
}
module.exports={enrich,connections,visible,catalog,topicSources,topics,tagName,skipCode};
