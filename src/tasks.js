'use strict';
const {iso,fold,unique,cleanName}=require('./core');

const lanes=Object.freeze({inbox:'Входящие',todo:'В планах',doing:'В работе',done:'Готово'});
const fields=['title','stage','due','priority','topics','source','details','rank'];
const keys=['kind','stage','created','completed','due','priority','rank','topics','source'];

function line(s){
  if(typeof s!=='string'||/[\x00-\x08\x0a-\x1f\u2028\u2029]/.test(s))throw new Error('Ожидается одна строка.');
  return s.trim();
}
function day(s){
  if(s==='')return '';
  if(typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&!s.startsWith('0000')){
    const d=new Date(s+'T00:00:00Z');
    if(Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s)return s;
  }
  throw new Error('Укажите существующую дату в формате ГГГГ-ММ-ДД.');
}
function link(value){
  const s=line(value);
  if(!s||/^\[\[[^[\]]+\]\]$/.test(s)&&s.slice(2,-2).trim())return s;
  if(/^https?:\/\/[^\s<>]+$/i.test(s)){
    try{if(new URL(s).hostname)return s}catch{}
  }
  if(/[[\]]|^[a-z][a-z0-9+.-]*:\/\//i.test(s))throw new Error('Укажите заметку, ссылку [[…]] или адрес http(s).');
  return '[['+s+']]';
}
function validate(t){
  const title=line(t.title);
  if(!title)throw new Error('Введите название задачи.');
  if(typeof t.stage!=='string'||!Object.hasOwn(lanes,t.stage))throw new Error('Неизвестная колонка задачи.');
  if(!['high','normal','low'].includes(t.priority))throw new Error('Неизвестный приоритет задачи.');
  if(!Number.isFinite(t.rank))throw new Error('Неверная позиция карточки.');
  if(!Array.isArray(t.topics))throw new Error('Темы должны быть списком.');
  if(typeof t.details!=='string')throw new Error('Описание должно быть текстом.');
  return {...t,title,due:day(t.due),source:link(t.source),topics:unique(t.topics.map(v=>line(v).replace(/^#/,'').trim()))};
}
function property(key,value){
  if(key==='topics')return value.length?['topics:',...value.map(x=>'  - '+JSON.stringify(x))]:[];
  if(value==='')return [];
  return [key+': '+(key==='source'?JSON.stringify(value):value)];
}
function tail(text,nl){
  return text?nl+nl+text.replace(/\r\n?/g,'\n').replace(/\n/g,nl)+(text.endsWith('\n')?'':nl):nl;
}
function makeTask(input,now=new Date()){
  if(!input||typeof input!=='object'||(input.kind!==undefined&&input.kind!=='task'))throw new Error('Ожидается задача.');
  const {title,stage='inbox',due='',priority='normal',topics=[],source='',details='',rank=-now.getTime()}=input;
  const t=validate({title,stage,due,priority,topics,source,details,rank});
  const done=stage==='done',created=day(iso(now));
  const meta={...t,kind:'task',created,completed:done?created:''};
  const header=['---',...keys.flatMap(k=>property(k,meta[k])),'---',''].join('\n');
  // Keep the title verbatim on the checkbox, even when it is unsuitable as a filename.
  let stem;
  try{stem=Array.from(cleanName(t.title)).slice(0,58).join('').replace(/[ .]+$/,'')}catch{stem='Задача'}
  if(/^(?:con|nul|aux|prn|clock\$|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(?:\.|$)/i.test(stem))stem='_'+stem;
  return {path:'tasks/'+stem+'.md',content:header+'\n- ['+(done?'x':' ')+'] '+t.title+tail(details,'\n')};
}

// Obsidian may change quotes, order, indentation or turn a YAML sequence into an inline list.
// Keep the original lines so a move never reserializes unrelated metadata.
function scalar(raw){
  const s=raw.trim();
  if(/^"(?:[^"\\]|\\.)*"$/.test(s))return JSON.parse(s);
  if(/^'(?:[^']|'')*'$/.test(s))return s.slice(1,-1).replace(/''/g,"'");
  if(/^['"]/.test(s))throw new Error('Незакрытые кавычки.');
  return /^(?:null|~)$/i.test(s)?'':s;
}
function inlineList(s){
  if(!s||s==='[]')return [];
  if(!s.startsWith('[')||s.startsWith('[['))return [scalar(s)];
  if(!s.endsWith(']'))throw new Error('Незавершённый список тем.');
  const result=[];
  let rest=s.slice(1,-1).trim();
  while(rest){
    const m=/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,'"][^,]*?)\s*(?:,|$)/.exec(rest);
    if(!m)throw new Error('Неверный список тем.');
    result.push(scalar(m[1]));
    rest=rest.slice(m[0].length).trimStart();
  }
  return result;
}
function splitField(raw){
  if(raw.startsWith('#'))return {value:'',comment:' '+raw};
  const m=/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|\[.*\]|.*?)((?:[ \t]+#.*)?)$/.exec(raw);
  return {value:m[1].trim(),comment:m[2]};
}
function decode(path,raw){
  if(typeof raw!=='string'||/^(?:<{7} |>{7} )/m.test(raw))return null;
  const head=/^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*\r?\n)/m.exec(raw);
  if(!head||head.index!==0)return null;
  const body=/^((?:[ \t]*\r?\n)*[ \t]*-[ \t]+\[)([ xX])(\][ \t]+)([^\r\n]+)([\s\S]*)$/.exec(raw.slice(head[0].length));
  if(!body)return null;
  const nl=head[1].endsWith('\r\n')?'\r\n':'\n';
  const lines=head[2].split(/\r?\n/);lines.pop();
  const slots=new Map(),meta=Object.create(null);
  let active;
  for(let i=0;i<lines.length;i++){
    const row=lines[i];
    if(!row.trim()||/^\s*#/.test(row))continue;
    const key=/^([A-Za-z][\w-]*):(?:[ \t]+(.*)|)$/.exec(row);
    if(key&&keys.includes(key[1])){
      active=key[1];
      if(slots.has(active))return null;
      const {value,comment}=splitField(key[2]||'');
      slots.set(active,{i,comment,items:[]});
      meta[active]=active==='topics'?inlineList(value):scalar(value);
    }else if(active==='topics'&&/^\s*-\s+/.test(row)){
      const item=splitField(row.replace(/^\s*-\s+/,''));
      meta.topics.push(scalar(item.value));
      slots.get(active).items.push(i);
    }else{
      if(active&&/^\s/.test(row))return null;
      active=null;
    }
  }
  if(meta.kind!=='task')return null;
  const savedStage=meta.stage??'inbox';
  if(!Object.hasOwn(lanes,savedStage))return null;
  const done=body[2]!==' ';
  const stage=done?'done':savedStage==='done'?'todo':savedStage;
  const created=day(meta.created??''),completed=day(meta.completed??'');
  const rank=meta.rank??'0';
  if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(rank))return null;
  const task=validate({path,raw,title:body[4],stage,priority:meta.priority??'normal',due:meta.due??'',
    topics:meta.topics||[],source:meta.source??'',created,completed:done?completed:'',rank:Number(rank),
    details:body[5].replace(/^(?:\r?\n){1,2}/,'').replace(/\r?\n$/,'')});
  return {task,lines,slots,head,nl,body};
}
function parse(path,raw){
  try{return decode(path,raw)}catch{return null}
}
function readTask(path,raw){
  return parse(path,raw)?.task??null;
}
function changeTask(raw,patch,now=new Date()){
  const data=parse('',raw);
  if(!data)throw new Error('Не удалось прочитать задачу. Исходная запись не изменена.');
  if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!fields.includes(k))){
    throw new Error('Неизвестное поле задачи.');
  }
  const {task,lines,slots,head,nl,body}=data;
  const next=validate({...task,...patch});
  const changes=Object.keys(patch).filter(k=>keys.includes(k)&&JSON.stringify(next[k])!==JSON.stringify(task[k]));
  if(Object.hasOwn(patch,'stage')){
    next.completed=next.stage==='done'?(task.completed||day(iso(now))):'';
    if(!changes.includes('stage'))changes.push('stage');
    changes.push('completed');
    body[2]=next.stage==='done'?'x':' ';
  }
  for(const key of changes){
    const replacement=property(key,next[key]),slot=slots.get(key);
    if(!slot){lines.push(...replacement);continue}
    for(const i of slot.items)lines[i]=null;
    if(slot.comment)replacement[0]=(replacement[0]||key+':')+slot.comment;
    lines[slot.i]=replacement.length?replacement.join(nl):null;
  }
  if(next.title!==task.title)body[4]=next.title;
  if(next.details.replace(/\r\n/g,'\n')!==task.details.replace(/\r\n/g,'\n'))body[5]=tail(next.details,nl);
  return head[1]+lines.filter(row=>row!==null).join(nl)+nl+head[3]+body.slice(1).join('');
}
function rankBetween(before,after){
  if(before==null&&after==null)return 0;
  if((before!=null&&!Number.isFinite(before))||(after!=null&&!Number.isFinite(after)))return null;
  const n=before==null?after-1024:after==null?before+1024:before/2+after/2;
  return Number.isFinite(n)&&(before==null||before<n)&&(after==null||n<after)?n:null;
}
function byRank(a,b){
  return a.rank-b.rank||(a.path<b.path?-1:a.path>b.path?1:0);
}
function duplicates(tasks,title,exceptPath=''){
  const key=fold(title);
  return tasks.filter(t=>t.stage!=='done'&&t.path!==exceptPath&&fold(t.title)===key);
}
module.exports={lanes,makeTask,readTask,changeTask,rankBetween,duplicates,byRank};
