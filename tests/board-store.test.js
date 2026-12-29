'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {BoardStore} = require('../src/board-store');
const {makeTask} = require('../src/tasks');

function fixture(root = 'Notes/') {
  const files = new Map(), reads = [], writes = [];
  function seed(path, raw) {
    const file = {path, raw};
    files.set(path, file);
    return file;
  }
  const vault = {
    getMarkdownFiles: () => Array.from(files.values()),
    getAbstractFileByPath: path => files.get(path),
    cachedRead: async f => { reads.push(f.path); return f.raw; },
    process: async (f, update) => {
      f.raw = update(f.raw);
      writes.push(f.path);
    }
  };
  const plugin = {
    base: () => root, app: {vault},
    async put(note, unique) {
      assert.equal(unique, true);
      let path = root + note.path;
      for (let i = 2; files.has(path); i++) path = root + note.path.slice(0, -3) + ' (' + i + ').md';
      return seed(path, note.content);
    }
  };
  return {plugin, store: new BoardStore(plugin), reads, writes, seed, files, vault};
}

const lane = async (store, stage) => (await store.list()).filter(t => t.stage === stage);
const titles = async (store, stage) => (await lane(store, stage)).map(t => t.title);

test('Only direct task files are read, malformed and unrelated notes never get rewritten', async () => {
  const {store, reads, writes, seed} = fixture();
  const raw = makeTask({title: 'Обычная'}).content;
  const outside = seed('Notes/daily/Вчера.md', raw);
  seed('Notes/tasks/архив/Дело.md', raw);
  seed('Notes/other/tasks/Дело.md', raw);
  seed('Notes/tasks-old/Дело.md', raw);
  seed('tasks/Дело.md', raw);
  seed('Notes/tasks/Файл.txt', raw);
  seed('Notes/tasks/Чужая.md', '## Текст\n- [ ] Вопрос');
  seed('Notes/tasks/Конфликт.md', '<<<<<<< HEAD\n' + raw);
  seed('Notes/tasks/Обычная.md', raw);
  const result = await store.list();
  assert.deepEqual(result.map(t => t.path), ['Notes/tasks/Обычная.md']);
  assert.deepEqual(reads, ['Notes/tasks/Чужая.md', 'Notes/tasks/Конфликт.md', 'Notes/tasks/Обычная.md']);
  await assert.rejects(store.update(outside, {stage:'done'}), /Обновите/);
  await assert.rejects(store.move(outside, 'doing'), /Обновите/);
  assert.equal(writes.length, 0);
  assert.equal(outside.raw, raw);
});

test('Demo has no access to the plugin, even when adding or completing tasks', async () => {
  const plugin = new Proxy({}, {get() { throw new Error('Не обращаться к Obsidian'); }});
  const store = new BoardStore(plugin, {demo: true});
  const a = await store.add({title: 'Задача'});
  const done = await store.move(a, 'done');
  assert.match(done.raw, /- \[x\] Задача/);
  const b = await store.add({title: 'Задача'});
  assert.notEqual(a.path, b.path);
  await assert.rejects(store.update(done, {stage:'doing'}), /уже есть/);
  await assert.rejects(store.move(done, 'todo'), /уже есть/);
  const renamed = await store.update(b, {title:'Другое дело'});
  assert.equal(renamed.title, 'Другое дело');
  assert.equal((await store.list()).length, 2);
  assert.deepEqual(await new BoardStore(plugin, {demo:true}).list(), []);
});

test('Simultaneous adds from two views avoid duplicates and leave the queue usable', async () => {
  const {plugin, store} = fixture('');
  const other = new BoardStore(plugin);
  const pending = store.add({title:'Полёт домой'});
  const duplicate = other.add({title:' ПОЛЕТ   домой '});
  await assert.rejects(duplicate, /уже есть/);
  const first = await pending;
  assert.equal(first.path, 'tasks/Полёт домой.md');
  const second = await store.add({title: 'Другая задача'});
  await assert.rejects(other.update(second, {title:'полёт домой'}), /уже есть/);
  assert.equal((await store.list()).length, 2);
});

test('Updates reject a stale snapshot and a conflicting edit during vault.process', async () => {
  const {store, vault, files} = fixture();
  const task = await store.add({title:'Запись'});
  const second = await store.update(task, {details:'Черновик', priority:'high'});
  await assert.rejects(store.move(task, 'done'), /Обновите/);
  await assert.rejects(store.update(task, {title:'Новая'}), /Обновите/);
  const file = files.get(task.path);
  const external = second.raw + '\nВнешнее изменение\n';
  vault.process = async (f, change) => { f.raw = external; f.raw = change(f.raw); };
  await assert.rejects(store.update(second, {stage:'done'}), /Обновите/);
  assert.equal(file.raw, external);
  await assert.rejects(store.move(second, 'done'), /Обновите/);
});

test('Drag before a card and drop to end persist across multiple instances', async () => {
  const {plugin, store, writes} = fixture();
  const a = await store.add({title:'А', rank:1});
  const b = await store.add({title:'Б', rank:2});
  const c = await store.add({title:'В', rank:3});
  const d = await store.add({title:'Г', stage:'doing', rank:1, details:'Текст\nссылка'});
  await store.move(b, 'inbox', b.path);
  await store.move(b, 'inbox', c.path);
  await store.move(c, 'inbox');
  await assert.rejects(store.move(c, 'doing', 'missing'), /Обновите/);
  await assert.rejects(store.move(c, 'invalid'), /колонка/);
  assert.deepEqual(writes, []);
  await store.move(c, 'inbox', a.path);
  const moved = await store.move(d, 'inbox', b.path);
  assert.deepEqual(await titles(store,'inbox'), ['В','А','Г','Б']);
  assert.deepEqual(await titles(store,'doing'), []);
  await store.move(a,'inbox');
  const other = new BoardStore(plugin);
  assert.deepEqual(await titles(other,'inbox'), ['В','Г','Б','А']);
  const completed = await other.move(moved,'done');
  assert.equal(completed.details, 'Текст\nссылка');
  assert.ok(completed.completed);
  assert.match(completed.raw, /- \[x\] Г/);
  assert.deepEqual(writes, [c.path, d.path, a.path, d.path]);
});

test('Equal ranks and adjacent IEEE floats are rebalanced only in the target lane', async () => {
  for (const right of [1, 1 + Number.EPSILON]) {
    const {store, writes, files} = fixture();
    await store.add({title:'А', rank:1});
    const b = await store.add({title:'Б', rank:right, details:'Важная запись'});
    const c = await store.add({title:'В', rank:4, stage:'todo'});
    const untouched = await store.add({title:'Г', rank:4, stage:'todo'});
    await store.move(c, 'inbox', b.path);
    const tasks = await lane(store,'inbox');
    assert.deepEqual(tasks.map(t => t.title), ['А','В','Б']);
    assert.ok(tasks[0].rank < tasks[1].rank && tasks[1].rank < tasks[2].rank);
    assert.equal(tasks[2].details, 'Важная запись');
    assert.ok(!writes.includes(untouched.path));
    assert.equal(files.get(untouched.path).raw, untouched.raw);
  }
});
