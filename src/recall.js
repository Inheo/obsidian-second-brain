'use strict';
const {Modal, Notice, setIcon} = require('obsidian');
const {iso,two,fold,list,label,unique,kinds,makeNote,parseDoc,quickKinds,isVocabulary}=require('./core');
const actions={agree:'Всё ещё согласен',changed:'Изменил мнение',add:'Дополнить'};
const state=new WeakMap();
function local(ctx){
  if(!state.has(ctx.plugin))state.set(ctx.plugin,{});
  return state.get(ctx.plugin);
}
const isDay=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const shift=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n,12);
const format=(s,year=false)=>new Date(s+'T12:00:00').toLocaleDateString('ru-RU',
  {day:'numeric',month:'short',...(year?{year:'numeric'}:{})});
const home=d=>/^(?:Notes\/)?home\/(?!words\/|note\/Доска - )/i.test(d.path) &&
  !isVocabulary(d)&&!['day','week','task'].includes(d.meta?.kind);
const name=d=>d.title.replace(/^\d{4}-\d\d-\d\d \d{4} [—–-] /,'');
const topicList=d=>unique(list(d.meta.topics).map(label).map(t=>t.replace(/^#/,'')));
const link=d=>'[['+d.path.replace(/\.md$/i,'')+'|'+name(d).replace(/[\[\]|]/g,'')+']]';
const created=d=>isDay(d.meta.created)?d.meta.created:'';
function excerpt(doc){
  const legacy=!doc.meta.kind||doc.meta.kind==='book';
  const lines=String(doc.body||'')
    .replace(/^[ \t]*(\x60{3}|~~~)[^\n]*\n[\s\S]*?(?:^\s*\1\s*$|$(?![\s\S]))/gm,'')
    .replace(/%%[\s\S]*?%%|<!--[\s\S]*?-->/g,'')
    .replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)\n]+\)/g,'')
    .replace(/^\s*\[\[(?:Notes\/)?daily\/[^\n]*\]\]\s*$/gm,'')
    .replace(/\[\[([^\]\n]+)\]\]/g,(_,s)=>label(s))
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
    .split(/\r?\n/).map(s=>s.trim())
    .filter(s=>!/^#{1,6}\s|^[-*]\s+\[[ xX]\]|^(?:#[\p{L}\d_/-]+\s*)+$|^https?:\/\/|^\|/u.test(s))
    .map(s=>s.replace(/^(?:[-*>]|\d+[.)])\s+/,'').replace(/[*_\x60]+/g,'').trim())
    .filter(s=>s&&(!legacy||(!/^[^:]{1,32}:\s*/.test(s)&&fold(s)!==fold(doc.title))));
  // A legacy card may consist entirely of fields, headings and links.
  if(!legacy)return two(lines.join(' '));
  const prose=lines.filter(s=>s.length>=26&&s.includes(' '));
  return two(prose.find(s=>s.length>=55)||prose[0]);
}
function rotation(docs,now=new Date()){
  const today=iso(now),ideas=[],materials=[];
  for(const doc of docs){
    if(!home(doc)||doc.meta.recall||(created(doc)&&created(doc)>=today))continue;
    const idea=['thought','assessment'].includes(doc.meta.kind);
    const material=['quote','book','source'].includes(doc.meta.kind)||
      (!doc.meta.kind&&/^(?:Notes\/)?home\/wiki\//i.test(doc.path));
    if(!idea&&!material)continue;
    const text=excerpt(doc);
    if(text)(idea?ideas:materials).push({doc,text,idea});
  }
  // Sorting by path avoids shuffling the card when a file is edited or the vault is reopened.
  const day=Math.floor(Date.parse(today)/86400000);
  function cycle(items){
    if(!items.length)return [];
    items.sort((a,b)=>a.doc.path.localeCompare(b.doc.path,'ru'));
    const index=day%items.length;
    return items.slice(index).concat(items.slice(0,index));
  }
  return cycle(ideas).concat(cycle(materials));
}
// Personal notes include today's entries and replies. The fragment list is
// derived from the same files as the daily card and never creates new notes.
function notebook(docs,now=new Date()){
  const groups={thought:[],assessment:[],quote:[],fragments:[]};
  for(const doc of docs){
    if(!quickKinds.includes(doc.meta.kind)||isVocabulary(doc))continue;
    groups[doc.meta.kind].push({doc,text:excerpt(doc),date:created(doc)});
  }
  for(const kind of quickKinds)groups[kind].sort((a,b)=>
    b.date.localeCompare(a.date)||b.doc.path.localeCompare(a.doc.path,'ru'));
  groups.fragments=rotation(docs,now).filter(c=>!c.idea&&c.doc.meta.kind!=='quote');
  return groups;
}
function originTitle(doc){
  return ({thought:'Ваша мысль',assessment:'Ваша оценка',quote:'Сохранённая цитата',
    book:'Из карточки книги',source:'Из источника'})[doc.meta.kind]||'Из конспекта';
}
function history(docs,original){
  const stem=s=>fold(s).replace(/^(?:notes\/)?/,'').replace(/\.md$/,'');
  const target=stem(original.path);
  const names=d=>[d.title,...list(d.meta?.aliases)].map(fold);
  const candidates=new Set(names(original));
  for(const doc of docs)if(doc.path!==original.path)for(const n of names(doc))candidates.delete(n);
  const refers=raw=>{
    const ref=raw.replace(/^\[\[|\]\]$/g,'').split(/[|#]/)[0];
    return ref.includes('/')?stem(ref)===target:candidates.has(fold(ref.replace(/\.md$/i,'')));
  };
  return docs.filter(d=>home(d)&&d.path!==original.path&&['assessment','thought'].includes(d.meta.kind)&&
    [d.meta.source,d.meta.subjects,d.meta.related].flatMap(v=>Array.isArray(v)?v:[v]).some(x=>typeof x==='string'&&refers(x)))
    .sort((a,b)=>created(b).localeCompare(created(a))||b.path.localeCompare(a.path,'ru'));
}
function reaction(doc,action,comment,now=new Date(),base='Notes'){
  if(!Object.hasOwn(actions,action)||!home(doc)||doc.meta.recall)throw Error('Выберите исходную запись.');
  const text=String(comment||'').trim();
  if(!text&&action==='add')throw Error('Напишите, что хотите добавить.');
  if(/[[\]|#^]/.test(doc.path))throw Error('Не удалось создать однозначную ссылку на эту запись.');
  const caption=action==='add'?'Дополнение':actions[action];
  const note=makeNote({
    kind:action==='add'?'thought':'assessment',title:caption+' · '+name(doc),
    text:action==='add'?text:caption+(text?'\n\n'+text:''),
    source:link(doc),topics:topicList(doc)
  },now,base);
  note.content=note.content.replace(/^---\n/,'---\nrecall: '+action+'\n');
  return note;
}

function el(root,tag,cls='',text=''){
  const node=root.ownerDocument.createElement(tag);node.className=cls;
  if(text!=='')node.textContent=String(text);root.append(node);return node;
}
function icon(root,id){
  const n=el(root,'span','rc-icon');n.setAttribute('aria-hidden','true');setIcon(n,id);
}
function button(root,title,svg,run,cls=''){
  const b=el(root,'button','rc-btn '+cls);b.type='button';
  if(svg)icon(b,svg);
  if(title)el(b,'span','',title);
  b.onclick=async()=>{try{await run()}catch(error){new Notice(error.message)}};
  return b;
}
function trim(text,n=220){
  const chars=Array.from(text);
  return chars.length>n?chars.slice(0,n).join('').trimEnd()+'…':text;
}
class ReactionModal extends Modal {
  constructor(doc,ctx,action){super(ctx.plugin.app);Object.assign(this,{originNote:doc,ctx,action})}
  onOpen(){
    const {ctx,originNote:doc,action}=this;
    const root=this.contentEl;root.classList.add('rc-modal');
    this.setTitle(actions[action]);
    el(root,'div','rc-label',name(doc));
    el(root,'div','rc-fragment',excerpt(doc));
    const input=el(root,'textarea','rc-comment');
    input.placeholder={add:'Что хочется добавить?',agree:'Что убедило вас в этом? · необязательно',
      changed:'Что изменилось и почему? · необязательно'}[action];
    input.setAttribute('aria-label',input.placeholder);
    el(root,'div','rc-label','Ответ сохранится отдельной записью со ссылкой на оригинал.');
    const err=el(root,'div','rc-error');err.setAttribute('role','alert');
    const footer=el(root,'div','rc-row rc-end');
    button(footer,'Отмена','',()=>this.close());
    const save=button(footer,'Сохранить','check',async()=>{
      if(save.disabled)return;
      save.disabled=true;
      try{
        const plugin=ctx.plugin;
        const now=new Date();
        const note=reaction(doc,action,input.value,now,plugin.base().replace(/\/$/,''));
        const docs=await plugin.read();
        const fresh=docs.find(d=>d.path===doc.path);
        if(!fresh||fresh.body!==doc.body)throw Error('Оригинал изменился. Откройте его заново перед ответом.');
        const body=parseDoc(note.path,note.content).body;
        const already=history(docs,doc)
          .some(d=>d.meta.recall===action && created(d)===iso(now) &&
            d.body.trim()===body.trim());
        if(already)throw Error('Такой ответ уже сохранён сегодня.');
        await plugin.put(note,true);
      }catch(error){err.textContent=error.message;save.disabled=false;return}
      this.close();new Notice('Ответ сохранён в истории записи.');await ctx.refresh();
    },'rc-primary');
    input.onkeydown=e=>{
      if(!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();save.click()}
    };
    input.focus();
  }
}
function showHistory(doc,ctx){
  const modal=new Modal(ctx.plugin.app);
  modal.onOpen=()=>{
    modal.setTitle('История мнений');
    const root=modal.contentEl;root.classList.add('rc-modal');
    button(root,name(doc),'file-text',()=>{modal.close();ctx.open(doc)},'rc-origin');
    const entries=history(ctx.docs,doc);
    if(!entries.length)el(root,'div','rc-label','Здесь появятся ответы и связанные с этой записью оценки и мысли.');
    for(const entry of entries){
      const item=el(root,'div','rc-event');
      const day=created(entry);
      el(item,'div','rc-label',[day&&format(day,true),kinds[entry.meta.kind]].filter(Boolean).join(' · '));
      button(item,trim(excerpt(entry)||name(entry),340),'',()=>{modal.close();ctx.open(entry)},'rc-line');
    }
    button(root,'Закрыть','',()=>modal.close(),'rc-muted');
  };
  modal.open();
}
function renderRecall(root,ctx){
  const area=el(root,'section','rc-card');
  area.setAttribute('aria-label','Вспомнить');
  const now=new Date(),cards=rotation(ctx.docs,now),session=local(ctx);
  let index=session.day===iso(now)?cards.findIndex(c=>c.doc.path===session.path):0;
  if(index<0)index=0;
  const draw=()=>{
    area.replaceChildren();
    const bar=el(area,'div','rc-row rc-head');
    icon(bar,'history');
    el(bar,'div','rc-title','Вспомнить');
    if(!cards.length){
      el(area,'div','rc-copy','Здесь каждый день будет появляться одна из прошлых записей. Сохраните мысль сегодня, чтобы завтра к ней вернуться.');
      button(area,'Записать мысль','feather',()=>ctx.write({kind:'thought'}),'rc-accent');
      return;
    }
    const {doc,text,idea}=cards[index];
    const group=idea||doc.meta.kind==='quote'?doc.meta.kind:'fragments';
    session.path=doc.path;session.day=iso(now);
    if(cards.length>1)button(bar,'Ещё','shuffle',()=>{index=(index+1)%cards.length;draw()},'rc-next');
    const info=el(area,'div','rc-row rc-info');
    el(info,'span','',originTitle(doc));
    const source=button(info,trim(name(doc),58),'arrow-up-right',()=>ctx.open(doc),'rc-origin');
    source.title=doc.path;
    if(created(doc))el(info,'span','','· '+format(created(doc),true));
    if(doc.meta.source)el(area,'div','rc-label','Источник · '+label(doc.meta.source));
    const copy=el(area,'div','rc-copy',trim(text,230));
    copy.setAttribute('aria-live','polite');
    const about=el(area,'details','rc-about');
    el(about,'summary','','Откуда этот текст?');
    el(about,'div','','Здесь только прошлые записи. Сегодняшние мысли появятся здесь с завтрашнего дня. Все свои записи можно сразу найти во вкладке «Мысли».');
    button(about,doc.path,'file-text',()=>ctx.open(doc),'rc-origin');
    button(about,({thought:'Все мои мысли',assessment:'Все мои оценки',quote:'Все цитаты',fragments:'Все фрагменты'})[group],
      'list',()=>ctx.go('ideas',group),'rc-accent');
    const entries=history(ctx.docs,doc);
    const done=entries.some(d=>d.meta.recall&&created(d)===iso(now));
    const links=el(area,'div','rc-row rc-links');
    button(links,'На карте','network',()=>ctx.go('map',doc.path),'rc-accent');
    button(links,'Связи','git-fork',()=>ctx.showConnections(doc),'rc-accent');
    button(links,'История'+(entries.length?' · '+entries.length:''),done?'check-circle-2':'clock',()=>showHistory(doc,ctx));
    const answers=el(area,'div','rc-row rc-answers');
    if(idea){
      for(const [key,caption] of Object.entries(actions)){
        button(answers,caption,'',()=>new ReactionModal(doc,ctx,key).open(),'rc-pill');
      }
    }else{
      for(const [kind,caption] of [['thought','Моя мысль'],['assessment','Дать оценку']]){
        button(answers,caption,'',()=>ctx.write({kind,source:link(doc),topics:topicList(doc)}),'rc-pill');
      }
    }
    button(answers,'Применить','',()=>ctx.task({source:link(doc),topics:topicList(doc)}),'rc-pill');
  };
  draw();
}

function weekModel({docs=[],tasks=[],progress={}},date=new Date(),now=new Date()){
  const monday=shift(date,-((date.getDay()+6)%7)), start=iso(monday), end=iso(shift(monday,6));
  const inside=v=>isDay(v)&&start<=v&&v<=end&&v<=iso(now);
  const notes=docs.filter(d=>home(d)&&inside(created(d))).sort((a,b)=>created(b).localeCompare(created(a)));
  const assessments=notes.filter(d=>d.meta.kind==='assessment');
  const changed=assessments.filter(d=>d.meta.recall==='changed');
  const done=tasks.filter(t=>t.stage==='done'&&inside(t.completed)).sort((a,b)=>b.completed.localeCompare(a.completed));
  const mentions=new Map();
  for(const doc of notes)for(const topic of topicList(doc)){
    const key=fold(topic);
    const item=mentions.get(key)||{topic,count:0};
    item.count++;mentions.set(key,item);
  }
  const topics=[...mentions.values()].sort((a,b)=>b.count-a.count||a.topic.localeCompare(b.topic,'ru'));
  const words=[];
  for(const [key,entry] of Object.entries(progress||{})){
    if(!key.startsWith('word:')||!entry)continue;
    const days=new Set([...(Array.isArray(entry.history)?entry.history:[]),entry.last].filter(inside));
    if(days.size)words.push({word:key.slice(5),count:days.size});
  }
  const reviews=words.reduce((sum,w)=>sum+w.count,0);
  const journal=docs.find(d=>d.path==='Notes/weekly/'+start+'.md'||d.path==='weekly/'+start+'.md');
  return {start,end,notes,assessments,changed,topics,done,reviews,words,journal};
}
function renderWeek(root,ctx){
  const area=el(root,'section','rc-week');
  const session=local(ctx),now=new Date();
  const current=weekModel(ctx,now,now).start;
  const draw=date=>{
    area.replaceChildren();
    const data=weekModel(ctx,date,now);
    const {start,end,notes,assessments,changed,topics,done,reviews,words,journal}=data;
    session.week=start===current?'':start;
    const bar=el(area,'div','rc-row rc-week-bar');
    const heading=el(bar,'div','rc-heading');
    el(heading,'div','rc-label',start===current?'Текущая неделя':'Обзор недели');
    el(heading,'div','rc-date',format(start,start.slice(0,4)!==end.slice(0,4))+' — '+format(end,true));
    const controls=el(bar,'div','rc-row rc-controls');
    const previous=button(controls,'','chevron-left',()=>draw(shift(date,-7)),'rc-pill');
    previous.setAttribute('aria-label','Предыдущая неделя');
    const choose=el(controls,'input','rc-date-input');choose.type='date';choose.value=start;choose.max=iso(now);
    choose.setAttribute('aria-label','Выберите день недели');
    choose.onchange=()=>{if(isDay(choose.value)&&choose.value<=iso(now))draw(new Date(choose.value+'T12:00:00'))};
    const next=button(controls,'','chevron-right',()=>draw(shift(date,7)),'rc-pill');
    next.setAttribute('aria-label','Следующая неделя');next.disabled=start===current;
    if(start!==current)button(controls,'Сегодня','',()=>draw(now),'rc-accent');
    const metrics=el(area,'div','rc-metrics');
    for(const [title,count,svg] of [['Записей',notes.length,'notebook-pen'],['Из них оценок',assessments.length,'message-square'],
      ['Завершено дел',done.length,'check-circle-2'],['Повторений слов',ctx.wordError?'—':reviews,'languages']]){
      const cell=el(metrics,'div','rc-metric');
      const row=el(cell,'div','rc-row');
      icon(row,svg);el(row,'strong','',count);
      el(cell,'div','rc-label',title);
    }
    if(ctx.wordError)el(area,'div','rc-label',ctx.wordError);
    const grid=el(area,'div','rc-columns');
    const left=el(grid,'div','rc-column'),right=el(grid,'div','rc-column');
    function group(col,title){
      const section=el(col,'section','rc-section');
      el(section,'div','rc-title',title);return section;
    }
    function rows(section,items,render){
      for(const row of items.slice(0,5))render(section,row);
      if(items.length>5){
        const more=el(section,'details','rc-more');
        el(more,'summary','','Ещё · '+(items.length-5));
        for(const row of items.slice(5))render(more,row);
      }
    }
    const topicsBlock=group(left,'Что повторялось');
    if(topics.length){
      const list=el(topicsBlock,'div','rc-row');
      for(const {topic,count} of topics)button(list,topic+' · '+count,'',()=>ctx.find('#'+topic),'rc-pill');
    }else el(topicsBlock,'div','rc-label','У записей этой недели пока нет тем.');
    const entries=group(left,'Записи недели');
    const note=(section,d)=>{
      const row=el(section,'div','rc-event');
      const kind=Object.hasOwn(kinds,d.meta.kind)?kinds[d.meta.kind]:d.meta.kind==='article'?'Статья':'Заметка';
      el(row,'div','rc-label',format(created(d))+' · '+kind);
      button(row,trim(name(d),105),'',()=>ctx.open(d),'rc-line');
    };
    rows(entries,notes,note);
    if(!notes.length){
      el(entries,'div','rc-label','За эту неделю нет записей с датой создания.');
      if(start===current)button(entries,'Записать мысль','feather',()=>ctx.write({kind:'thought'}),'rc-accent');
    }
    const views=group(right,'Где изменилось мнение');
    if(changed.length)rows(views,changed,note);
    else el(views,'div','rc-label','За неделю нет ответов «Изменил мнение».');
    const tasks=group(right,'Что сделано');
    rows(tasks,done,(section,t)=>{
      const row=el(section,'div','rc-event');
      el(row,'div','rc-label',format(t.completed));
      button(row,t.title,'check',()=>ctx.open(t),'rc-line');
    });
    if(!done.length)el(tasks,'div','rc-label','Нет задач с датой завершения за неделю.');
    if(reviews){
      const vocab=group(right,'Повторения по словам');
      rows(vocab,words,(section,w)=>el(section,'div','rc-vocab',w.word+' · '+w.count));
    }
    const foot=el(area,'div','rc-row rc-week-foot');
    if(journal||start===current){
      button(foot,'Открыть дневник недели','calendar-days',()=>journal?ctx.open(journal):ctx.journal('week'),'rc-primary');
    }
    button(foot,'Что попробую дальше?','plus',()=>ctx.task({stage:'todo'}),'rc-accent');
    el(area,'div','rc-label','Обзор обновляется по датам записей, завершения дел и сохранённых повторений. Для старых слов может быть известен только последний ответ.');
  };
  draw(session.week&&session.week<=current?new Date(session.week+'T12:00:00'):now);
}
module.exports={renderRecall,renderWeek,showHistory,rotation,history,reaction,weekModel,excerpt,notebook,originTitle};
