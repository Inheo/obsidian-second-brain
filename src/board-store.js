'use strict';

const {lanes, makeTask, readTask, changeTask, rankBetween, duplicates, byRank} = require('./tasks');

// Доска, главная и форма записи используют одно хранилище, даже если открыты в разных вкладках.
const queues = new WeakMap();
const conflict = () => new Error('Задача изменилась или была перемещена. Обновите доску и повторите действие.');

function assertUnique(tasks, task, exceptPath = '') {
  if (task.stage !== 'done' && duplicates(tasks, task.title, exceptPath).length) {
    throw new Error('Такая открытая задача уже есть на доске.');
  }
}

function checked(path, raw) {
  const task = readTask(path, raw);
  if (!task) throw new Error('Не удалось проверить формат карточки. Изменения не сохранены.');
  return task;
}

class BoardStore {
  constructor(plugin, {demo = false} = {}) {
    this.demo = demo;
    this.memory = demo ? new Map() : null;
    this.plugin = demo ? null : plugin;
    this.key = demo ? this : plugin;
  }

  async _read() {
    const tasks = [];
    if (this.demo) {
      for (const [path, raw] of this.memory) tasks.push(checked(path, raw));
    } else {
      const vault = this.plugin.app.vault;
      const root = this.plugin.base() + 'tasks/';
      const files = vault.getMarkdownFiles().filter(f =>
        f.path.startsWith(root) && /^[^/\\]+\.md$/i.test(f.path.slice(root.length)));
      for (let i = 0; i < files.length; i += 24) {
        const batch = await Promise.all(files.slice(i, i + 24).map(async f => {
          const path = f.path;
          const raw = await vault.cachedRead(f);
          return f.path === path ? readTask(path, raw) : null;
        }));
        tasks.push(...batch.filter(Boolean));
      }
    }
    return tasks.sort(byRank);
  }

  async list() {
    await queues.get(this.key);
    return this._read();
  }

  _write(action) {
    const prior = queues.get(this.key) || Promise.resolve();
    const work = prior.then(async () => action(await this._read()));
    queues.set(this.key, work.then(() => {}, () => {}));
    return work;
  }

  add(input) {
    return this._write(async tasks => {
      const note = makeTask(input);
      let path = 'Notes/' + note.path;
      assertUnique(tasks, checked(path, note.content));
      if (this.demo) {
        const names = new Set(tasks.map(t => t.path.toLowerCase()));
        const stem = path.slice(0, -3);
        for (let n = 2; names.has(path.toLowerCase()); n++) path = stem + ' (' + n + ').md';
        this.memory.set(path, note.content);
      } else {
        path = (await this.plugin.put(note, true)).path;
      }
      return checked(path, note.content);
    });
  }

  async _replace(task, raw) {
    const next = checked(task.path, raw);
    if (task.raw === raw) return next;
    if (this.demo) {
      this.memory.set(task.path, raw);
    } else {
      const vault = this.plugin.app.vault;
      const file = vault.getAbstractFileByPath(task.path);
      if (!file || file.path !== task.path) throw conflict();
      await vault.process(file, current => {
        if (file.path !== task.path || current !== task.raw) throw conflict();
        return raw;
      });
    }
    return next;
  }

  update(task, patch) {
    return this._write(async tasks => {
      const current = tasks.find(t => t.path === task.path);
      if (!current || current.raw !== task.raw) throw conflict();
      const raw = changeTask(current.raw, patch);
      assertUnique(tasks, checked(current.path, raw), current.path);
      return this._replace(current, raw);
    });
  }

  move(task, stage, beforePath = null) {
    return this._write(async tasks => {
      if (!Object.hasOwn(lanes, stage)) throw new Error('Неизвестная колонка.');
      const current = tasks.find(t => t.path === task.path);
      if (!current || current.raw !== task.raw) throw conflict();
      const lane = tasks.filter(t => t.stage === stage);
      const old = lane.indexOf(current);
      if (old >= 0) {
        if (beforePath === current.path) return current;
        lane.splice(old, 1);
      }
      const index = beforePath === null ? lane.length : lane.findIndex(t => t.path === beforePath);
      if (index < 0) throw conflict();
      if (old === index) return current;
      assertUnique(tasks, {...current, stage}, current.path);
      const left = lane[index - 1]?.rank ?? null;
      const right = lane[index]?.rank ?? null;
      let rank = rankBetween(left, right);
      if (!Number.isFinite(rank) || (left !== null && rank <= left) || (right !== null && rank >= right)) {
        // Равные ключи или нехватка точности. Сначала сдвигаем влево с начала,
        // затем вправо с конца, чтобы сохранить порядок соседей даже при прерывании.
        const plan = lane.map((t, i) => ({t, to: (i < index ? i : i + 1) * 1024}));
        const lower = plan.filter(p => p.to < p.t.rank);
        const higher = plan.filter(p => p.to > p.t.rank).reverse();
        for (const {t, to} of [...lower, ...higher]) {
          await this._replace(t, changeTask(t.raw, {rank: to}));
        }
        rank = index * 1024;
      }
      return this._replace(current, changeTask(current.raw, {stage, rank}));
    });
  }
}

module.exports = {BoardStore};
