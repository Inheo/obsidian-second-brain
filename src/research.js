'use strict';
const {fold,iso,two,unique,isVocabulary}=require('./core');
const {search}=require('./search');

function parse(raw){
  const data=JSON.parse(raw.replace(/^\uFEFF/,''));
  if(!Array.isArray(data)||data.some(r=>!r||!r.id||typeof r.id!=='string'||typeof r.title!=='string'||typeof r.query!=='string'||
    typeof r.question!=='string'||!Number.isSafeInteger(r.rev)||r.rev<1||typeof r.related!=='boolean'||
    !Array.isArray(r.picks)||r.picks.some(p=>!Array.isArray(p)||p.length!==2||typeof p[0]!=='string'||typeof p[1]!=='string')||
    !Array.isArray(r.seen)||r.seen.some(p=>typeof p!=='string'))||new Set(data.map(r=>r.id)).size!==data.length)
    throw Error('Проверьте файл подборок. Он не был изменён.');
  return data;
}
async function loadResearch(plugin){
  const a=plugin.app.vault.adapter,path=plugin.base()+'meta/research.json';
  return await a.exists(path)?parse(await a.read(path)):[];
}
function materials(docs){
  return docs.filter(d=>!isVocabulary(d));
}
function matchesFor(docs,r){
  const candidates=materials(docs);
  const terms=unique([r.query,...r.picks.map(p=>p[1])]);
  const hits=new Map();
  for(const term of terms){
    for(const h of search(candidates,term,{related:r.related})){
      if(!['day','week','word','task'].includes(h.doc.meta.kind)&&!hits.has(h.doc.path))
        hits.set(h.doc.path,{...h,term});
    }
  }
  return [...hits.values()];
}
function update(rows,docs,form,now=new Date()){
  const title=two(form.title)||two(form.question)||two(form.query);
  if(!title)throw Error('Дайте подборке название или введите вопрос.');
  const old=rows.find(r=>r.id===form.id);
  if(form.id&&(!old||old.rev!==form.rev))throw Error('Подборка изменилась. Откройте свежую версию в разделе «Статьи».');
  if(rows.some(r=>r.id!==form.id&&fold(r.title)===fold(title)))throw Error('Такое название уже есть. Уточните его или откройте существующую подборку.');
  const row={...old,id:form.id||'set-'+now.getTime().toString(36),rev:(old?.rev||0)+1,title,
    question:two(form.question),query:two(form.query),related:form.related!==false,picks:form.picks,
    saved:iso(now),open:true};
  if(!form.id&&rows.some(r=>r.id===row.id))throw Error('Повторите сохранение.');
  row.seen=[];
  parse(JSON.stringify([row]));
  row.seen=matchesFor(docs,row).map(h=>h.doc.path);
  return [row,...rows.filter(r=>r.id!==row.id)];
}
async function saveResearch(plugin,docs,form){
  const vault=plugin.app.vault,path=plugin.base()+'meta/research.json';
  let saved;
  const change=raw=>{
    const next=update(parse(raw),docs,form);
    saved=next[0];
    return JSON.stringify(next,null,2)+'\n';
  };
  const existing=vault.getAbstractFileByPath(path);
  if(existing)await vault.process(existing,change);
  else if(await vault.adapter.exists(path))throw Error('Дождитесь обновления подборок и повторите.');
  else await vault.create(path,change('[]'));
  return saved;
}
function insights(docs,row){
  const map=new Map(docs.map(d=>[d.path,d]));
  const known=new Set([...row.seen,...row.picks.map(p=>p[0])]);
  const added=matchesFor(docs,row).filter(h=>!known.has(h.doc.path));
  const picks=row.picks.map(p=>map.get(p[0])).filter(Boolean);
  const own=picks.filter(d=>['assessment','thought'].includes(d.meta.kind));
  const sources=picks.filter(d=>['quote','book','source'].includes(d.meta.kind)||d.meta.source);
  const hints=[];
  if(!row.question)hints.push('Какой вопрос вы хотите разобрать?');
  if(picks.length&&!sources.length)hints.push('Что подтверждает тезис? В подборке пока нет отмеченных источников.');
  if(picks.length&&!own.length)hints.push('Как вы оцениваете эти материалы? Добавьте свой комментарий.');
  if(picks.length<row.picks.length)hints.push('Часть записей перемещена. Проверьте состав подборки.');
  return {added,picks,hints,own,sources};
}
// Retain earlier explicit picks in the basket, including a deliberately selected
// vocabulary file. It can be removed there and will not be suggested again.
function restore(docs,picks){
  const all=new Map(search(docs,'').map(h=>[h.doc.path,h]));
  const hits=new Map(),restored=[];
  for(const [path,term] of picks){
    if(!hits.has(term))hits.set(term,new Map(search(docs,term).map(h=>[h.doc.path,h])));
    const hit=hits.get(term).get(path)||all.get(path);
    if(hit)restored.push({term,hit});
  }
  return restored;
}
module.exports={loadResearch,saveResearch,update,insights,restore,materials};
