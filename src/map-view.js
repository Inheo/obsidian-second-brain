'use strict';
const {setIcon,Notice}=require('obsidian');
const {graphModel,neighbors,sharedTopics,searchMap,overview,groups,connectedOrder}=require('./map-model');
const {excerpt}=require('./recall');
const {two}=require('./core');

function el(parent,tag,cls='',text){
  const n=parent.ownerDocument.createElement(tag);
  n.className=cls;
  if(text!=null)n.textContent=text;
  parent.append(n);return n;
}
function icon(parent,name){
  const i=el(parent,'span','hm-icon');
  i.setAttribute('aria-hidden','true');setIcon(i,name);return i;
}
function btn(parent,title,svg,action,cls='',hint=title){
  const b=el(parent,'button','hm-btn '+cls);b.type='button';
  if(svg)icon(b,svg);
  if(title)el(b,'span','',title);
  if(hint){b.setAttribute('aria-label',hint);b.title=hint}
  b.onclick=async()=>{try{await action()}catch(e){new Notice(e.message)}};
  return b;
}
const glyph=n=>groups[n.group][1];
const typeClass=n=>' km-'+n.group;
const count=(n,a,b,c)=>n+' '+(n%100>=11&&n%100<=14?c:n%10===1?a:n%10>=2&&n%10<=4?b:c);
const edgeCount=n=>count(n,'связь','связи','связей');
const noteCount=n=>count(n,'запись','записи','записей');
function row(parent,n,why,open){
  const b=btn(parent,'','',open,'km-result'+typeClass(n),'В центр · '+n.title);
  icon(b,glyph(n));
  const body=el(b,'span','km-result-copy');
  el(body,'strong','',n.title);
  el(body,'small','',why);
  icon(b,'chevron-right');
  return b;
}

// The focus view keeps text upright, even on a narrow phone. No physics loop.
function orbit(width,height,items){
  const size=items.length;
  const wide=[
    [],[[0,-.96]],[[-1,0],[1,0]],
    [[-.78,-.77],[.78,-.77],[0,.91]],
    [[-.8,-.72],[.8,-.72],[-.8,.72],[.8,.72]],
    [[0,-.98],[-1,-.25],[1,-.25],[-.69,.84],[.69,.84]],
    [[-.65,-.94],[.65,-.94],[-1,0],[1,0],[-.65,.94],[.65,.94]]
  ];
  const narrow=[
    [],[[0,-.84]],[[0,-.84],[0,.84]],
    [[-1,-.77],[1,-.77],[0,.77]],
    [[-1,-.77],[1,-.77],[-1,.77],[1,.77]],
    [[0,-1],[-1,-.56],[1,-.56],[-1,.78],[1,.78]],
    [[0,-1],[-1,-.56],[1,-.56],[-1,.56],[1,.56],[0,1]]
  ];
  const phone=width<570;
  const w=phone?Math.min(164,Math.floor(width/2)-14):Math.min(182,Math.floor(width*.287));
  const rx=phone?Math.min(width*.25,102):(width-w)/2-18;
  return items.map((node,i)=>{
    const [x,y]=(phone?narrow:wide)[size][i];
    return {node,x:width/2+x*rx,y:height/2+y*(height/2-46),w};
  });
}
function wireLayer(parent,width,height){
  const doc=parent.ownerDocument;
  const make=tag=>doc.createElementNS?doc.createElementNS('http://www.w3.org/2000/svg',tag):doc.createElement(tag);
  const svg=make('svg');svg.setAttribute('class','km-wires');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 '+width+' '+height);parent.append(svg);
  return (a,b,active=false,dashed=false)=>{
    const path=make('path');
    const dx=b.x-a.x,dy=b.y-a.y;
    const d='M'+a.x+' '+a.y+' C'+(a.x+dx*.53)+' '+(a.y+dy*.08)+' '+(a.x+dx*.47)+' '+(a.y+dy*.92)+' '+b.x+' '+b.y;
    path.setAttribute('d',d);
    path.setAttribute('class','km-wire'+(active?' km-active':'')+(dashed?' km-inferred':'')+typeClass(b.node));
    svg.append(path);
    if(active){
      const dot=make('circle');
      dot.setAttribute('class','km-dot'+typeClass(b.node));
      dot.setAttribute('cx',String((a.x+b.x)/2));dot.setAttribute('cy',String((a.y+b.y)/2));
      dot.setAttribute('r','3.5');svg.append(dot);
    }
    return path;
  };
}
function place(parent,p,style,onSelect,hint){
  const n=p.node;
  const b=btn(parent,'','',onSelect,'km-node '+style+typeClass(n),hint);
  const css=b.style||{};
  css.left=p.x+'px';css.top=p.y+'px';
  if(p.w)css.width=p.w+'px';
  const face=el(b,'span','km-face');
  icon(face,glyph(n));
  if(style==='km-center')el(face,'span','',n.type);
  el(b,'span','km-name',n.title);
  return b;
}
function dragSurface(viewport){
  let drag;
  viewport.onpointerdown=e=>{
    if(e.pointerType!=='mouse'||e.button!==0||e.target.closest?.('button'))return;
    if(viewport.scrollWidth<=viewport.clientWidth&&viewport.scrollHeight<=viewport.clientHeight)return;
    drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
    viewport.setPointerCapture?.(e.pointerId);
  };
  viewport.onpointermove=e=>{
    if(!drag)return;
    viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY;
  };
  viewport.onpointerup=viewport.onlostpointercapture=viewport.onpointercancel=()=>{drag=null};
}

function renderMap(root,ctx,session){
  const state=session.mapState??={};
  state.back??=[];state.group??='all';state.page??=0;
  let model,selected,observer;
  const box=el(root,'section','km-root');
  const head=el(box,'div','km-heading');
  const title=el(head,'div','hm-grow');
  el(title,'h2','hm-sub','Карта знаний');
  const summary=el(title,'div','hm-info');
  const search=el(head,'div','km-search');
  icon(search,'search');
  const field=el(search,'input','km-input');field.type='search';field.autocomplete='off';
  field.placeholder='Найти запись, тему или автора';field.setAttribute('aria-label','Поиск по карте');
  field.value=state.query||'';
  const results=el(search,'div','km-results');results.hidden=true;
  const panel=el(box,'div','km-panel');
  const bar=el(panel,'div','km-bar');
  const filters=el(panel,'div','km-filters');
  const main=el(panel,'div','km-body');
  function rebuild(){
    const docs=ctx.docs.slice();
    if(state.service){
      // These utility files are outside the ordinary reading index. List names only.
      const base=ctx.plugin.base();
      const seen=new Set(docs.map(d=>d.path));
      for(const file of ctx.plugin.app.vault.getMarkdownFiles?.()||[]){
        if(!file.path.startsWith(base)||seen.has(file.path))continue;
        const rel=file.path.slice(base.length);
        if(!/^(?:AGENTS\.md|Второй мозг\.md|meta\/(?:second-brain\/README\.md|template\/[^/]+\.md))$/i.test(rel))continue;
        docs.push({path:file.path,title:file.basename||rel,meta:{},body:''});
      }
    }
    model=graphModel(docs,ctx.bookProgress,state.service);
    const requested=model.nodes.get(state.id)||model.nodes.get(model.topicsByName.get(state.id));
    selected=requested||model.first;
    if(!requested)state.page=0;
    state.id=selected?.id;
    const files=model.all.filter(n=>n.doc&&n.group!=='service').length;
    const topics=model.all.filter(n=>n.group==='topic').length;
    summary.textContent=[noteCount(files),count(topics,'тема','темы','тем'),edgeCount(model.edges.length)].join(' · ');
  }
  function hideSearch(){
    field.value=state.query='';results.hidden=true;field.blur?.();
  }
  let matches=[];
  function suggest(){
    state.query=field.value;
    matches=searchMap(model,field.value);
    results.replaceChildren();results.hidden=!two(field.value);
    if(results.hidden)return;
    if(!matches.length)el(results,'div','hm-info','Ничего не найдено. Проверьте название или тему.');
    for(const n of matches.slice(0,30))row(results,n,n.type+' · '+(n.extra||n.doc?.path||edgeCount(n.links.size)),()=>select(n));
    if(matches.length>30)el(results,'div','hm-info','Первые 30 совпадений. Уточните запрос.');
  }
  field.oninput=suggest;
  field.onfocus=suggest;
  field.onkeydown=e=>{
    if(e.key==='Escape'){hideSearch();e.stopPropagation()}
    if(e.key==='Enter'&&!e.isComposing&&matches[0]){e.preventDefault();select(matches[0])}
    if(e.key==='ArrowDown'&&!results.hidden){e.preventDefault();results.querySelector('button')?.focus()}
  };
  search.onfocusout=e=>{if(!search.contains?.(e.relatedTarget))results.hidden=true};
  results.onmousedown=e=>e.preventDefault();
  search.onkeydown=e=>{if(e.key==='Escape'){hideSearch();e.stopPropagation()}};
  function remember(){
    const {id,group,page,all}=state;
    state.back.push({id,group,page,all});
    if(state.back.length>32)state.back.shift();
  }
  function move(patch){
    hideSearch();Object.assign(state,{page:0,zoom:1},patch);draw();
  }
  function select(n){
    if(n!==selected||state.all)remember();
    selected=n;move({id:n.id,all:false,group:'all',filters:false});
  }
  function goBack(){
    while(state.back.length){
      const prev=state.back.pop();
      if(model.nodes.has(prev.id)){
        selected=model.nodes.get(prev.id);move({...prev,filters:false});return;
      }
    }
    draw();
  }
  function toggleMode(all){
    if(!!state.all===all)return;
    remember();move({all,group:'all',filters:false});
  }
  function toolbar(){
    bar.replaceChildren();
    const back=btn(bar,'','arrow-left',goBack,'km-back','Назад по карте');
    back.disabled=!state.back.length;
    const tabs=el(bar,'div','km-switch');
    for(const [caption,all,svg] of [['В центре',false,'focus'],['Вся карта',true,'network']]){
      const b=btn(tabs,caption,svg,()=>toggleMode(all));
      b.setAttribute('aria-pressed',String(!!state.all===all));
    }
    const show=btn(bar,'Фильтры','sliders-horizontal',()=>{state.filters=!state.filters;toolbar()},'km-filter-button');
    show.setAttribute('aria-expanded',String(!!state.filters));
    show.setAttribute('aria-pressed',String(!!state.filters||state.group!=='all'||!!state.service));
    filters.replaceChildren();filters.hidden=!state.filters&&!state.all;
    if(filters.hidden)return;
    const counts=new Map();
    for(const n of model.all)counts.set(n.group,(counts.get(n.group)||0)+1);
    const pills=el(filters,'div','km-pills');
    for(const [key,[caption,svg]] of Object.entries({all:['Все','layers'],...groups})){
      if(key==='service'&&!state.service)continue;
      const total=key==='all'?model.all.length:counts.get(key)||0;
      const b=btn(pills,caption,svg,()=>{
        remember();move({group:key,all:true});
      },'km-pill km-'+key,caption+' · '+total);
      el(b,'small','',total);
      b.setAttribute('aria-pressed',String(state.group===key));
      b.disabled=!total;
    }
    if(state.filters){
      const cb=el(filters,'label','km-services');
      const check=el(cb,'input');check.type='checkbox';check.checked=!!state.service;
      el(cb,'span','','Показать служебные файлы, дневники, задачи и словарь');
      check.onchange=()=>{
        state.service=check.checked;rebuild();
        move({group:'all',all:true,filters:true});
      };
    }
  }
  function details(side,n,links){
    const type=el(side,'div','km-type'+typeClass(n));
    icon(type,glyph(n));el(type,'span','',n.type);
    if(n.doc?.meta.created)el(type,'time','',String(n.doc.meta.created).split('-').reverse().join('.'));
    el(side,'h3','km-title',n.title);
    if(n.extra)el(side,'div','hm-info',n.extra);
    if(n.doc){
      if(n.group!=='service'){
        const preview=excerpt(n.doc);
        if(preview)el(side,'div','km-preview',preview.slice(0,450));
      }
      const open=btn(side,'Открыть запись','arrow-up-right',()=>ctx.open(n.doc),'hm-accent');
      open.title=n.doc.path;
    }else{
      el(side,'div','hm-info',n.group==='topic'?'Здесь собираются записи с этой темой. Отдельный файл не нужен.':
        'Этот предмет указан в записях. У него пока нет отдельной карточки.');
    }
    if(n.group==='topic'||n.group==='subject'){
      const topic=n.group==='topic';
      btn(side,topic?'Мысль по теме':'Добавить мысль','plus',
        ()=>ctx.write({kind:'thought',[topic?'topics':'subjects']:[n.title]}),n.doc?'hm-link':'hm-accent');
    }
    const head=el(side,'div','km-side-title');
    el(head,'strong','',links.length?'Связи · '+links.length:'Пока нет связей');
    if(!links.length){
      el(side,'div','hm-info',n.group==='service'?'Служебные файлы показаны отдельно.':'Укажите тему или ссылку в записи, и она появится на карте.');
    }
    for(const {node,reasons} of links)row(side,node,reasons.join(' · '),()=>select(node));
    const similar=sharedTopics(n);
    if(similar.length){
      el(side,'div','km-side-title','Ещё по этим темам');
      for(const {node,topics} of similar)row(side,node,topics.join(' · '),()=>select(node));
    }
  }
  function draw(){
    observer?.disconnect();observer=null;
    toolbar();main.replaceChildren();
    const pageSize=state.all?36:6;
    const filtered=model.all.filter(n=>state.group==='all'||n.group===state.group);
    const items=state.all&&filtered.length>pageSize?connectedOrder(filtered):filtered;
    if(!selected||!items.length){
      const empty=el(main,'div','km-empty');
      icon(empty,'network');el(empty,'strong','','Начните с одной записи');
      el(empty,'p','','Добавьте мысль и выберите тему. Здесь появится их первая связь.');
      btn(empty,'Записать мысль','plus',()=>ctx.write({kind:'thought'}),'hm-accent');
      if(state.group!=='all')btn(empty,'Все типы','layers',()=>move({group:'all'}),'hm-link');
      return;
    }
    const art=el(main,'div','km-art');
    const viewport=el(art,'div','km-viewport');
    viewport.setAttribute('aria-label','Область карты');viewport.setAttribute('role','group');
    dragSurface(viewport);
    const foot=el(art,'div','km-foot');
    const side=el(main,'aside','km-side');
    side.setAttribute('aria-label',state.all?'Список объектов':'Выбранная запись');
    const adjacent=neighbors(selected);
    let lastSize='';
    function paint(){
      const width=viewport.clientWidth||700,height=viewport.clientHeight||454;
      const key=width+':'+height;
      if(key===lastSize)return;
      lastSize=key;
      viewport.replaceChildren();foot.replaceChildren();side.replaceChildren();
      const total=state.all?items.length:adjacent.length;
      const pages=Math.max(1,Math.ceil(total/pageSize));
      state.page=Math.max(0,Math.min(pages-1,state.page));
      const begin=state.page*pageSize,end=Math.min(total,begin+pageSize);
      const subset=state.all?items.slice(begin,end):adjacent.slice(begin,end).map(e=>e.node);
      const cols=Math.max(1,Math.min(subset.length,Math.round(Math.sqrt(subset.length*width/height*.8))));
      const w=state.all?Math.max(width,cols*125+44):width;
      const h=state.all?Math.max(height,Math.ceil(subset.length/cols)*96):height;
      const scale=(state.zoom||1)*(state.all?Math.min(1,width/w,height/h):1);
      const frame=el(viewport,'div','km-frame');
      const paper=el(frame,'div',state.all?'km-paper km-overview':'km-paper km-focus');
      if(frame.style){
        frame.style.width=w*scale+'px';frame.style.height=h*scale+'px';
        paper.style.width=w+'px';paper.style.height=h+'px';paper.style.transform='scale('+scale+')';
      }
      const line=wireLayer(paper,w,h);
      if(state.all){
        const points=overview(subset,w,h,cols);
        const pos=new Map(points.map(p=>[p.node.id,p]));
        const drawn=[];
        for(const [a,b] of model.edges){
          if(pos.has(a)&&pos.has(b))drawn.push({a,b,path:line(pos.get(a),pos.get(b))});
        }
        const marks=new Map();
        const hover=n=>{
          for(const [id,b] of marks)b.classList.toggle('km-dim',!!n&&n.id!==id&&!n.links.has(id));
          for(const {a,b,path} of drawn)path.classList?.toggle('km-lit',!!n&&(a===n.id||b===n.id));
        };
        for(const p of points){
          const n=p.node;
          const b=place(paper,{...p,y:p.y+18},'km-point',()=>select(n),n.type+' · '+n.title+' · '+edgeCount(n.links.size));
          b.setAttribute('aria-current',String(n===selected));
          b.onmouseenter=b.onfocus=()=>hover(n);b.onmouseleave=b.onblur=()=>hover(null);
          marks.set(n.id,b);
        }
        el(side,'h3','km-title',groups[state.group]?.[0]||'Все объекты');
        el(side,'div','hm-info','Выберите объект, чтобы увидеть его связи.');
        for(const n of subset)row(side,n,n.type+' · '+edgeCount(n.links.size),()=>select(n));
      }else{
        const center={node:selected,x:w/2,y:h/2,w:Math.min(224,w<570?w*.66:w*.34)};
        const around=orbit(w,h,subset);
        for(const p of around)line(center,p,true,p.node.group==='subject');
        place(paper,center,'km-center',()=>selected.doc?ctx.open(selected.doc):toggleMode(true),
          (selected.doc?'Открыть · ':'Вся карта · ')+selected.title);
        for(const p of around){
          const n=p.node;
          place(paper,p,'km-leaf',()=>select(n),n.title+' · '+selected.links.get(n.id).reasons.join(' · '));
        }
        details(side,selected,adjacent.slice(begin,end));
      }
      viewport.scrollLeft=Math.max(0,(w*scale-width)/2);
      viewport.scrollTop=Math.max(0,(h*scale-height)/2);
      const pager=el(foot,'div','km-pager');
      if(pages>1){
        const prev=btn(pager,'','chevron-left',()=>move({page:state.page-1}),'','Предыдущая страница');
        prev.disabled=!state.page;
        el(pager,'span','',String(begin+1)+'–'+end+' из '+total);
        const next=btn(pager,'','chevron-right',()=>move({page:state.page+1}),'','Следующая страница');
        next.disabled=state.page+1===pages;
      }else el(pager,'span','',state.all?'Выберите точку на карте':total?'Нажмите на карточку для перехода':'Добавьте тему или ссылку');
      const tools=el(foot,'div','km-tools');
      for(const [svg,hint,delta] of [['minus','Уменьшить',-.25],['scan','Вписать карту',0],['plus','Увеличить',.25]]){
        const zoom=state.zoom||1;
        const b=btn(tools,'',svg,()=>{state.zoom=delta?zoom+delta:1;lastSize='';paint()},'',hint);
        b.disabled=delta<0&&zoom<=.5||delta>0&&zoom>=2.5;
      }
    }
    paint();
    const Observer=root.ownerDocument.defaultView?.ResizeObserver;
    if(Observer){observer=new Observer(paint);observer.observe(viewport)}
  }
  rebuild();draw();
  session.stopMap=()=>observer?.disconnect();
}
module.exports={renderMap,orbit};
