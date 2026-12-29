'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createRequire} = require('node:module');

// Only stub the Obsidian shell. The board and its Markdown store are loaded unchanged.
const script = require.resolve('../src/board');
const local = createRequire(script);
const notices = [];
class ItemView {
  constructor() { this.contentEl = element(); }
}
const obsidian = {
  ItemView, Modal: class {}, Menu: class {}, MarkdownRenderChild: class {}, setIcon() {},
  Notice: class {constructor(text) { notices.push(text); }}
};
const mod = {};
new Function('module','require',fs.readFileSync(script,'utf8'))(mod,
  name => name === 'obsidian' ? obsidian : local(name));
const {matches, agenda, examples, TaskView} = mod.exports;
const {BoardStore} = require('../src/board-store');

// Minimal tree for the actual view lifecycle, drop targets and checkbox handlers.
function element() {
  const classes = new Set();
  const node = {
    ownerDocument: {createElement: element,addEventListener(){},removeEventListener(){}},
    style: {}, remove(){}, setPointerCapture(id){this.pointer=id},
    hasPointerCapture(id){return this.pointer===id},releasePointerCapture(){delete this.pointer},
    children: [], dataset: {}, attrs: {}, value: '', scrollLeft: 0, scrollTop: 0,
    append(child) { this.children.push(child); },
    replaceChildren() { this.children.length = 0; },
    addEventListener() {}, scrollIntoView() {}, focus() {},
    setAttribute(k,v) { this.attrs[k] = v; },
    get lastChild() { return this.children.at(-1); },
    set className(value) { classes.clear(); for (const c of value.split(' ')) classes.add(c); },
    classList: {
      add: c => classes.add(c), remove: c => classes.delete(c),
      toggle: (c,v) => v ? classes.add(c) : classes.delete(c), contains: c => classes.has(c)
    },
    querySelectorAll(selector) {
      const lane = /^\[data-lane="(.+)"\]$/.exec(selector);
      const [, cls, omit] = /^\.(\S+?)(?::not\(\.(.+)\))?$/.exec(selector) || [];
      return this.children.flatMap(n => {
        const ok = lane ? n.dataset.lane === lane[1] : n.classList.contains(cls) && !n.classList.contains(omit);
        return [...(ok ? [n] : []), ...n.querySelectorAll(selector)];
      });
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0]; },
    getBoundingClientRect() { return {top: 10, bottom: 110, left: 10, right: 200, height: 100}; }
  };
  return node;
}

const today = '2027-01-01';
const make = (title, overrides = {}) => ({
  title, stage:'todo', topics:[], priority:'normal', due:'', completed:'', rank:0, path:title+'.md',
  ...overrides
});

test('Board filters combine matching topics, search words, dates and priority', () => {
  const t = make('Прочитать об орлах', {
    source:'[[Птицы]]', topics:['Природа'], details:'Полёт над вершиной', due:today, priority:'high'
  });
  const visible = (filter, patch={}) => matches({...t,...patch}, {filter}, today);
  assert.ok(matches(t,{topic:'ПРИРОДА', query:' птицы    полет ОРЛАХ '},today));
  assert.equal(matches(t,{topic:'При',query:'полёт'},today),false);
  assert.equal(matches(t,{query:'полёт море'},today),false);
  assert.ok(visible('important'));
  assert.ok(visible('today'));
  assert.ok(visible('late',{due:'2026-12-31'}));
  assert.equal(visible('today',{due:'2026-12-31'}),false);
  assert.equal(visible('late'),false);
  assert.equal(visible('late',{due:''}),false);
  assert.ok(visible('all',{stage:'done'}));
  for (const filter of ['important','today','late']) {
    assert.equal(visible(filter,{stage:'done',due:filter==='late'?'2026-12-31':today}),false);
  }
});

test('Agenda keeps the day and week half-open, and only carries overdue work into current periods', () => {
  const tasks = [
    make('Выполнена',{stage:'done',due:'2026-12-29',completed:today}),
    make('В работе',{stage:'doing'}), make('Без срока'),
    make('К пятнице',{due:'2027-01-01'}),
    make('Давно',{due:'2026-12-16'}),
    make('Вчера',{due:'2026-12-31'}),
    make('Важная',{due:today,priority:'high'}),
    make('Завтра',{due:'2027-01-02'}),
    make('Следующая неделя',{due:'2027-01-04'}),
    make('Досрочно',{stage:'done',due:today,completed:'2026-12-31'})
  ];
  const before = structuredClone(tasks);
  const titles = (start,stop,home=false)=>agenda(tasks,start,stop,home,today).map(t=>t.title);
  assert.deepEqual(titles(today,'2027-01-02',true),['Давно','Вчера','Важная','К пятнице','В работе']);
  assert.deepEqual(titles(today,'2027-01-02'),['Давно','Вчера','Важная','К пятнице','Выполнена']);
  assert.deepEqual(titles('2026-12-31',today),['Вчера','Досрочно']);
  assert.deepEqual(titles('2026-12-28','2027-01-04'),['Давно','Вчера','Важная','К пятнице','Завтра','Выполнена','Досрочно']);
  assert.deepEqual(titles('2027-01-02','2027-01-03'),['Завтра']);
  assert.deepEqual(tasks,before);
});

test('Examples populate all lanes and each preview receives a fresh in-memory store', async () => {
  const store = await examples();
  assert.ok(store instanceof BoardStore && store.demo);
  const rows = await store.list();
  assert.deepEqual(new Set(rows.map(t=>t.stage)),new Set(['inbox','todo','doing','done']));
  assert.ok(rows.some(t=>matches(t,{filter:'important'})));
  await store.add({title:'Локальный пример'});
  const another = await examples();
  assert.equal((await another.list()).length,rows.length);
});

test('Touch swipes scroll without dragging and a native picker moves the card',async()=>{
  const store=new BoardStore(null,{demo:true});
  const item=await store.add({title:'Передвинуть на телефоне'});
  const view=new TaskView({},{store,changed(){},watch(){return ()=>{}}});
  await view.onOpen();
  const card=view.grid.querySelector('.ib-task');
  card.onpointerdown({button:0,isPrimary:true,pointerType:'touch'});
  assert.ok(!view.pick);
  const picker=card.querySelector('.ib-touch-stage');
  assert.equal(picker.value,'inbox');
  assert.equal(picker.children.length,4);
  picker.value='doing';
  await picker.onchange();
  assert.deepEqual((await store.list()).map(r=>[r.path,r.stage]),[[item.path,'doing']]);
  assert.match(notices.pop(),/В работе/);
  await view.onClose();
});

test('TaskView handles actual drops, completion, stale changes and leaving demo without touching user data',async () => {
  const original = new BoardStore(null,{demo:true});
  const real = await original.add({title:'Не менять'});
  let published = 0, disposed = false;
  const view = new TaskView({},{
    store:original, changed(){published++}, watch(){return ()=>{disposed=true}}
  });
  await view.onOpen();
  view.entry.value='Мой черновик';
  view.stage.value='todo';
  await view.switchDemo();
  assert.ok(view.demo && view.store.demo);
  const first = view.items.find(t=>t.stage==='inbox');
  const dest = view.items.find(t=>t.stage==='doing');
  const sourceCard = view.grid.querySelector('[data-lane="inbox"]').querySelector('.ib-task');
  const lane = view.grid.querySelector('[data-lane="doing"]');
  view.grid.getBoundingClientRect=()=>({top:0,bottom:400,left:0,right:800});
  view.grid.children.forEach((c,i)=>c.getBoundingClientRect=()=>({top:0,bottom:400,left:i*200,right:(i+1)*200-10}));
  const event = {clientX:80,clientY:20,stopPropagation(){},preventDefault(){},button:0,
    isPrimary:true,pointerType:'mouse',pointerId:1,target:{closest:()=>null}};
  const over={...event,clientX:480};
  sourceCard.onpointerdown(event);
  sourceCard.onpointermove({...event,clientX:82});
  assert.equal(view.drag,null);
  sourceCard.onpointerup(event);
  sourceCard.onpointerdown(event);
  sourceCard.onpointermove(over);
  sourceCard.onpointercancel(over);
  assert.equal(view.drag,null);
  assert.equal(view.ghost,null);
  assert.deepEqual(view.items,await view.store.list());
  sourceCard.onpointerdown(event);
  sourceCard.onpointermove(over);
  assert.equal(view.drag.path,first.path);
  assert.ok(lane.querySelector('.ib-before'));
  sourceCard.onpointerup(over);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(view.drag,null);
  const moved = view.items.filter(t=>t.stage==='doing');
  assert.deepEqual(moved.slice(0,2).map(t=>t.path),[first.path,dest.path]);
  const check = view.grid.querySelector('[data-lane="doing"]').querySelector('.ib-check');
  await check.onclick(event);
  const completed = view.items.find(t=>t.path===first.path);
  assert.equal(completed.stage,'done');
  assert.match(completed.raw,/- \[x\] /);
  await view.move(completed,'todo');
  const task = view.items.find(t=>t.path===first.path);
  assert.equal(task.stage,'todo');
  assert.match(task.raw,/- \[ \] /);
  await view.store.update(task,{title:'Новая редакция'});
  await assert.rejects(view.move(task,'inbox'),/Обновите/);
  assert.equal(view.items.find(t=>t.path===first.path).title,'Новая редакция');
  await view.switchDemo();
  assert.equal(view.demo,false);
  assert.equal(view.entry.value,'Мой черновик');
  assert.equal(view.stage.value,'todo');
  assert.deepEqual(view.items,[real]);
  assert.equal(published,0);
  await view.onClose();
  assert.equal(disposed,true);
  assert.deepEqual(notices,[]);
});
