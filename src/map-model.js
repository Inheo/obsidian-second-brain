'use strict';
const {fold, two, list, kinds, isVocabulary} = require('./core');
const {catalog, visible, topicSources, tagName, skipCode} = require('./connections');
const {linkInfo} = require('./search');
const {bookAuthor} = require('./shelves');

// IDs of real files are their vault paths. A topic or a named subject can exist
// without a file. Browsing the map never writes to the vault.
const groups = {
  idea:['Мысли','lightbulb'], book:['Книги','book-open'], person:['Люди','users'],
  event:['События','calendar-days'], topic:['Темы','hash'], subject:['Предметы','at-sign'],
  other:['Материалы','files'], service:['Служебные','folder-cog']
};
const byKind = {
  thought:'idea', assessment:'idea', quote:'idea', book:'book', topic:'topic',
  person:'person', character:'person', event:'event', situation:'event', period:'event'
};
const names={...kinds,article:'Статья',task:'Задача',day:'Дневник',week:'Неделя',subject:'Предмет записи'};
const cleanTitle = d => d.title.replace(/^\d{4}-\d\d-\d\d \d{4} [—–-] /,'');
const topicId = name => 'topic:'+fold(tagName(name)).normalize('NFC');
const byTitle=(a,b)=>a.title.localeCompare(b.title,'ru')||a.id.localeCompare(b.id,'ru');
const dateKey=n=>two(n.doc?.meta.created)||n.doc?.title.match(/^\d{4}-\d\d-\d\d/)?.[0]||'';
const byDate=(a,b)=>dateKey(b).localeCompare(dateKey(a))||b.id.localeCompare(a.id,'ru');
const useful=d=>visible(d)&&!isVocabulary(d)&&!/^README\.md$/i.test(d.path.split('/').pop());
function graphModel(docs,progress={},includeService=false){
  const nodes=new Map(),edges=[],aliases=new Map(),topicsByName=new Map();
  const rows=docs.filter(useful);
  const hidden=new Set(docs.filter(d=>!useful(d)).map(d=>fold(d.title)));
  const index=catalog(rows);
  function put(id,title,group,type,doc,extra=''){
    if(nodes.has(id))return nodes.get(id);
    const n={id,title,group,type,doc,extra,links:new Map()};
    nodes.set(id,n);
    return n;
  }
  function connect(a,b,from,to=from){
    if(!a||!b||a===b)return;
    const prev=a.links.get(b.id);
    if(prev){
      if(!prev.reasons.includes(from))prev.reasons.push(from);
      const inverse=b.links.get(a.id);
      if(!inverse.reasons.includes(to))inverse.reasons.push(to);
      return;
    }
    a.links.set(b.id,{node:b,reasons:[from]});
    b.links.set(a.id,{node:a,reasons:[to]});
    edges.push([a.id,b.id]);
  }
  for(const d of rows){
    const kind=d.meta.kind, group=Object.hasOwn(byKind,kind)?byKind[kind]:'other';
    const author=kind==='book'?bookAuthor(d,progress[d.path.replace(/^Notes\//,'')]):'';
    const n=put(d.path,cleanTitle(d),group,Object.hasOwn(names,kind)?names[kind]:'Заметка',d,author);
    if(group==='topic'){
      for(const name of [d.title,...list(d.meta.aliases)]){
        const id=topicId(name);
        aliases.set(id,aliases.has(id)&&aliases.get(id)!==n?null:n);
      }
    }
  }
  const real=ref=>ref&&nodes.get(ref.path);
  function topic(name,raw=name){
    const id=topicId(name);
    const resolved=raw.startsWith('[[')&&real(index.resolve(linkInfo(raw).path));
    const n=resolved?.group==='topic'?resolved:aliases.get(id)||put(id,name,'topic','Тема');
    topicsByName.set(id,n.id);
    return n;
  }
  // One hub per topic, not a quadratic set of links between all its members.
  for(const d of rows){
    const n=nodes.get(d.path);
    for(const t of topicSources(d))connect(n,topic(t.name,t.raw),t.reason,t.reason);
  }
  for(const d of rows){
    const n=nodes.get(d.path);
    const link=(raw,reason,inverse,subject=false)=>{
      if(!raw||/^[a-z][\w+.-]*:\/\//i.test(raw))return;
      const info=linkInfo(raw);
      if(!info.path||/\.(?:pdf|png|jpe?g|gif|webp|svg|mp3|wav)$/i.test(info.path))return;
      const target=index.resolve(info.path,d.path);
      if(target===null)return; // A short name with multiple matches is not a link.
      let other=real(target);
      if(!other&&subject&&!info.path.includes('/')&&!/^\d\d-\d\d-\d{4}$/.test(info.name)){
        if(hidden.has(fold(info.name))||!useful({path:info.name+'.md',title:info.name,meta:{}}))return;
        const id=topicId(info.name);
        other=nodes.get(topicsByName.get(id))||aliases.get(id)||
          put('subject:'+fold(info.name).normalize('NFC'),info.name,'subject','Предмет записи');
      }
      connect(n,other,reason,inverse);
    };
    for(const ref of list(d.meta.subjects))link(ref,'О ком или о чём','Об этом в записи',true);
    for(const ref of list(d.meta.related))link(ref,'Связанная запись','Связанная запись');
    if(d.meta.source)link(two(d.meta.source),'Источник','Использовано в записи');
    // Keep literal links distinct from inferred mentions. Ignore code, comments,
    // unrelated URLs and links to diary entries or internal files.
    const body=skipCode(d.body);
    for(const [,ref] of body.matchAll(/!?\[\[([^\[\]\n]+)\]\]/g))link(ref,'Ссылка в тексте','Ссылается сюда');
    for(const [,url] of body.matchAll(/!?\[[^\[\]\n]*\]\(([^()\n]+)\)/g)){
      try{link(decodeURIComponent(url),'Ссылка в тексте','Ссылается сюда')}catch{}
    }
    if(n.extra){
      const author=real(index.resolve(n.extra));
      if(author?.group==='person')connect(n,author,'Автор книги','Книга автора');
    }
    for(const other of index.mentions(n.title+'\n'+body)){
      if(!n.links.has(other.path))connect(n,real(other),'Упоминание в тексте','Упоминает эту карточку');
    }
  }
  if(includeService)for(const d of docs){
    if(nodes.has(d.path)||!d.title||d.path.split('/').some(s=>s.startsWith('.')))continue;
    put(d.path,d.title,'service',isVocabulary(d)?'Словарь':Object.hasOwn(names,d.meta?.kind)?names[d.meta.kind]:'Служебный файл',d);
  }
  const all=[...nodes.values()];
  const thoughts=all.filter(n=>n.group==='idea'&&n.doc.meta.kind==='thought').sort(byDate);
  const important=all.filter(n=>n.group!=='service').sort((a,b)=>b.links.size-a.links.size||byTitle(a,b));
  const first=thoughts[0]||important[0]||all[0];
  return {nodes,edges,all,first,topicsByName};
}

function neighbors(n){
  const priority={topic:0,subject:1,idea:2,book:3};
  return [...n.links.values()].sort(({node:a},{node:b})=>
    (priority[a.group]??4)-(priority[b.group]??4)||
    (a.group==='idea'&&b.group==='idea'?byDate(a,b):byTitle(a,b)));
}
// Only inspect the active note's topics. Do not store all pairs of related files.
function sharedTopics(n,limit=5){
  if(n.group==='topic'||!n.doc)return [];
  const found=new Map();
  for(const {node:topic} of n.links.values()){
    if(topic.group!=='topic')continue;
    for(const {node} of topic.links.values()){
      if(node===n||!node.doc||node.group==='topic'||n.links.has(node.id))continue;
      if(!found.has(node.id))found.set(node.id,{node,topics:[]});
      found.get(node.id).topics.push(topic.title);
    }
  }
  return [...found.values()].sort((a,b)=>b.topics.length-a.topics.length||
    byDate(a.node,b.node)||byTitle(a.node,b.node)).slice(0,limit);
}
function searchMap(model,query){
  const needle=fold(query).replace(/^#/,'');
  if(!needle)return [];
  const found=[];
  for(const n of model.all){
    const name=fold(n.title);
    const alias=list(n.doc?.meta.aliases).some(a=>fold(a).includes(needle));
    const rank=name===needle?0:name.startsWith(needle)?1:name.includes(needle)||alias?2:
      fold(n.extra).includes(needle)?3:
      [...n.links.values()].some(e=>e.node.group==='topic'&&fold(e.node.title).includes(needle))?4:
      n.doc&&n.group!=='service'&&fold(n.doc.body).includes(needle)?5:-1;
    if(rank>=0)found.push({node:n,rank});
  }
  return found.sort((a,b)=>a.rank-b.rank||byTitle(a.node,b.node)).map(x=>x.node);
}

// Keep linked records on the same page where possible, including on mobile.
function connectedOrder(items){
  const pending=new Map(items.map(n=>[n.id,n]));
  const order=[];
  for(const start of items){
    if(!pending.delete(start.id))continue;
    const queue=[start];
    for(let i=0;i<queue.length;i++){
      const current=queue[i];
      order.push(current);
      for(const {node} of current.links.values())if(pending.delete(node.id))queue.push(node);
    }
  }
  return order;
}

// A compact staggered grid for the overview. Place adjacent records together,
// then start the next component in the largest remaining gap. Bounded by page size.
function overview(items,width,height,columns){
  if(!items.length)return [];
  const count=items.length;
  const cols=Math.min(count,columns||Math.max(1,Math.round(Math.sqrt(count*width/height*.8))));
  const rows=Math.ceil(count/cols);
  const spots=[];
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    const gap=(width-44)/cols;
    const x=22+(c+.5)*gap+(cols===1?0:(r%2?1:-1)*Math.min(17,gap*.14));
    spots.push({x,y:(r+.5)*height/rows-16});
  }
  const result=[],placed=new Map(),pending=new Map(items.map(n=>[n.id,n]));
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const center={x:width/2,y:height/2};
  for(let i=0;i<count;i++){
    let best,score=-Infinity;
    for(const n of pending.values()){
      let adjacent=0,degree=0;
      for(const id of n.links.keys()){
        if(placed.has(id))adjacent++;
        if(pending.has(id))degree++;
      }
      const s=adjacent*(count+1)+degree;
      if(s>score){best=n;score=s}
    }
    const near=[...best.links.keys()].map(id=>placed.get(id)).filter(Boolean);
    let at,cost=Infinity;
    for(const spot of spots){
      const value=near.length?near.reduce((sum,p)=>sum+dist(p,spot),0):
        result.length?-Math.min(...result.map(p=>dist(p,spot))):dist(spot,center);
      if(value<cost){at=spot;cost=value}
    }
    spots.splice(spots.indexOf(at),1);
    const point={...at,node:best};
    result.push(point);placed.set(best.id,point);pending.delete(best.id);
  }
  return result;
}
module.exports={graphModel,neighbors,sharedTopics,searchMap,overview,groups,topicId,cleanTitle,connectedOrder};
