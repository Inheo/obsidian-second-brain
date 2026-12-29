"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {isUtf8} = require("node:buffer");
const {makeNote, makeArticle, parseDoc, allowedPath, quickKinds, fold} = require("./core");
const {search} = require("./search");
const {enrich, connections} = require("./connections");
const {wordKey, wordSet, appendWord, dictionaryPath} = require("./words");
const {lanes, makeTask, readTask, changeTask, duplicates, byRank} = require("./tasks");

const taskFields = ["title", "stage", "due", "priority", "topics", "source", "details"];
const fields = {
  add: ["kind", "title", "text", "term", "example", "topics", "subjects", "source", "start", "end", "aliases", "related"],
  search: ["query", "related"],
  connections: ["path"],
  draft: ["query", "title", "question", "paths"],
  tasks: ["stage", "query", "due"],
  "update-task": ["path", ...taskFields]
};
const stringList = value => Array.isArray(value) && value.every(item => typeof item === "string");

function request(command, file) {
  if (file !== "-") {
    const name = path.resolve(file);
    if (!fs.lstatSync(name).isFile() || path.relative(name, fs.realpathSync.native(name))) {
      throw new Error("Для запроса укажите обычный файл JSON или - для stdin.");
    }
  }
  const raw = fs.readFileSync(file === "-" ? 0 : file);
  let input;
  try {
    input = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(raw));
  } catch {
    throw new Error("Проверьте синтаксис JSON и кодировку UTF-8.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Ожидается объект JSON.");
  const addingTask = command === "add" && input.kind === "task";
  const allowed = addingTask ? ["kind", "text", ...taskFields] :
    command === "add" && input.kind === "project" ? [...fields.add,"goal"] :
    command === "add" && input.kind === "book" ? [...fields.add,"author"] : fields[command];
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key)) throw new Error("Неизвестное поле " + key);
    if (command === "search" && key === "related") {
      if (typeof value !== "boolean") throw new Error("Для related укажите true или false.");
      continue;
    }
    if (key === "paths") continue;
    if (key === "topics" && (addingTask || command === "update-task") && !stringList(value)) {
      throw new Error("Темы задачи передавайте массивом строк.");
    }
    if (["topics", "subjects", "aliases", "related"].includes(key) && stringList(value)) continue;
    if (["start", "end"].includes(key) && Number.isInteger(value)) continue;
    if (typeof value !== "string") throw new Error("Неверный формат поля " + key);
  }
  if (command === "add") input.kind ??= "thought";
  if ((command === "search" || command === "draft") && !input.query?.trim()) throw new Error("Укажите поисковый запрос query.");
  if (command === "tasks") {
    if (input.stage !== undefined && !Object.hasOwn(lanes, input.stage)) throw new Error("Нет такой колонки.");
    if (input.due && (!/^(?!0000)\d{4}-\d\d-\d\d$/.test(input.due) || !Number.isFinite(Date.parse(input.due)) ||
        new Date(input.due).toISOString().slice(0, 10) !== input.due)) throw new Error("Для due укажите дату ГГГГ-ММ-ДД.");
  }
  if (command === "update-task" && (!input.path || Object.keys(input).length === 1)) {
    throw new Error("Нужны path из списка задач и поля для изменения.");
  }
  if (command === "draft") {
    if (!input.title?.trim()) throw new Error("Укажите заголовок статьи title.");
    if (!stringList(input.paths) || !input.paths.length) throw new Error("Выберите пути paths из результатов поиска.");
  }
  return input;
}

function checkDirectory(dir) {
  const stat = fs.lstatSync(dir, {throwIfNoEntry: false});
  if (!stat?.isDirectory() || path.relative(dir, fs.realpathSync.native(dir))) {
    throw new Error("Ожидается каталог хранилища без символических ссылок: " + dir);
  }
}

function scan(root) {
  const docs = [];
  function walk(dir, base) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const rel = base + entry.name;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && rel !== "meta") {
        checkDirectory(file);
        walk(file, rel + "/");
      } else if (entry.isFile() && allowedPath(rel) && regularFile(file)) {
        docs.push(parseDoc(path.basename(root) + "/" + rel, fs.readFileSync(file, "utf8")));
      }
    }
  }
  walk(root, "");
  return docs;
}

function create(root, note, repeat) {
  const parts = note.path.split("/");
  const task = parts[0] === "tasks" && parts.length === 2;
  if ((!task && parts[0] !== "home") || !note.path.endsWith(".md") ||
      parts.some(p => !p || /[\\:\0]|[. ]$/.test(p))) {
    throw new Error("Недопустимый путь записи.");
  }
  const name = parts.pop().slice(0, -3);
  let dir = root;
  for (const part of parts) {
    dir = path.join(dir, part);
    if (!fs.lstatSync(dir, {throwIfNoEntry: false})) {
      try { fs.mkdirSync(dir); } catch (e) { if (e.code !== "EEXIST") throw e; }
    }
    checkDirectory(dir);
  }
  for (let i = 1; ; i++) {
    const filename = name + (i > 1 ? " (" + i + ")" : "") + ".md";
    const file = path.join(dir, filename);
    if (fs.lstatSync(file, {throwIfNoEntry: false})?.isSymbolicLink()) {
      throw new Error("Файл записи не может быть ссылкой.");
    }
    try {
      fs.writeFileSync(file, note.content, {flag: "wx", encoding: "utf8"});
      return {path: [path.basename(root), ...parts, filename].join("/")};
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (!repeat) throw new Error("Такая запись уже существует. Выберите другое название.");
    }
  }
}

function regularFile(file) {
  const stat = fs.lstatSync(file);
  return stat.isFile() && stat.nlink === 1 && !path.relative(file, fs.realpathSync.native(file));
}

function saveWord(root, note) {
  const file = path.join(root, dictionaryPath);
  const result = {path: path.basename(root) + "/" + dictionaryPath};
  const key = wordKey(note.term);
  if (wordSet(scan(root).filter(d => d.meta.kind === "word")).some(c => wordKey(c.term) === key)) {
    throw new Error("Это слово уже есть в словаре.");
  }
  if (!fs.lstatSync(file, {throwIfNoEntry: false})) {
    fs.writeFileSync(file, note.content, {flag: "wx"});
    return result;
  }
  if (!regularFile(file)) throw new Error("Ожидается обычный файл New Words.md.");
  const bytes = fs.readFileSync(file);
  if (!isUtf8(bytes)) throw new Error("Проверьте кодировку New Words.md.");
  const before = bytes.toString("utf8");
  const after = appendWord(before, note);
  // Append just the new entry. Never replace the dictionary with a stale snapshot.
  const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_APPEND);
  try {
    const stat = fs.fstatSync(fd);
    if (!regularFile(file) || stat.nlink !== 1 || stat.ino !== fs.statSync(file).ino ||
        stat.size !== bytes.length || !fs.readFileSync(fd).equals(bytes)) {
      throw new Error("Словарь изменился. Повторите добавление.");
    }
    fs.writeFileSync(fd, after.slice(before.length), "utf8");
  } finally { fs.closeSync(fd); }
  return result;
}

function readBoard(root) {
  const dir = path.join(root, "tasks");
  if (!fs.lstatSync(dir, {throwIfNoEntry: false})) return [];
  checkDirectory(dir);
  const tasks = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (!entry.isFile() || entry.name.startsWith(".") || !/\.md$/i.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (!regularFile(file)) continue;
    const bytes = fs.readFileSync(file);
    if (!isUtf8(bytes)) continue;
    const raw = bytes.toString("utf8");
    const task = readTask(path.basename(root) + "/tasks/" + entry.name, raw);
    if (task) tasks.push(task);
  }
  return tasks;
}

function listTasks(tasks, {stage, query, due}) {
  const term = fold(query);
  const order = Object.keys(lanes);
  const results = tasks.filter(t =>
    (!stage || t.stage === stage) && (due === undefined || t.due === due) &&
    (!term || [t.title, ...t.topics, t.details, t.source].some(value => fold(value).includes(term)))
  ).sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || byRank(a, b))
    .map(({path, title, stage, due, priority, topics}) => ({path, title, stage, due, priority, topics}));
  return {results};
}

function rejectDuplicate(tasks, title, exceptPath) {
  const duplicate = duplicates(tasks, title, exceptPath)[0];
  if (duplicate) throw new Error("Такая задача уже открыта в " + duplicate.path);
}

function updateTask(root, tasks, {path: requested, ...patch}) {
  // Путь берём из перечня файлов доски. Пользовательский ввод служит только для точного совпадения.
  const task = tasks.find(t => t.path === requested);
  if (!task) throw new Error("Задача не найдена. Используйте точный path из команды tasks.");
  const revised = changeTask(task.raw, patch);
  const next = readTask(task.path, revised);
  if (!next) throw new Error("Не удалось проверить изменённую карточку.");
  if (next.stage !== "done") rejectDuplicate(tasks, next.title, task.path);
  const dir = path.join(root, "tasks");
  const file = path.join(dir, path.basename(task.path));
  checkDirectory(dir);
  // Не оставляем на месте карточки обрезанный файл при сбое записи.
  const tmp = path.join(dir, ".task-" + process.pid + "-" + Date.now() + ".tmp");
  const fd = fs.openSync(tmp, "wx", fs.lstatSync(file).mode & 0o777);
  try {
    try { fs.writeFileSync(fd, revised, "utf8"); } finally { fs.closeSync(fd); }
    checkDirectory(dir);
    if (!regularFile(file) || !fs.readFileSync(file).equals(Buffer.from(task.raw))) {
      throw new Error("Файл изменился. Получите актуальную задачу и повторите попытку.");
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.unlinkSync(tmp);
    throw e;
  }
  return {path: task.path};
}

function main(args) {
  let root = path.resolve(__dirname, "../../..");
  if (args[0] === "--root" && args[1]) {
    root = path.resolve(args[1]);
    args = args.slice(2);
  } else if (path.relative(root,__dirname).split(path.sep).join("/") !== "meta/second-brain/src") {
    throw new Error("Укажите папку с записями через --root PATH.");
  }
  const [command, file] = args;
  if (args.length !== 2 || !Object.hasOwn(fields, command)) {
    throw new Error("node cli.js [--root PATH] add|search|connections|draft|tasks|update-task <request.json или ->");
  }
  for (const dir of ["", "meta"]) checkDirectory(path.join(root, dir));
  const marker = fs.lstatSync(path.join(root,"meta/second-brain.json"),{throwIfNoEntry:false});
  for (const dir of ["daily","home","meta/template"]) {
    const target = path.join(root,dir);
    if (!marker?.isFile() || fs.lstatSync(target,{throwIfNoEntry:false})) checkDirectory(target);
  }
  const input = request(command, file);
  if (command === "connections") {
    const docs = scan(root);
    const source = docs.find(d => d.path === input.path);
    if (!source) throw new Error("Укажите путь к существующей записи из результатов поиска.");
    return {results:connections(docs,source,12).map(({doc,reason})=>({path:doc.path,title:doc.title,reason}))};
  }
  if (command === "tasks") return listTasks(readBoard(root), input);
  if (command === "update-task") return updateTask(root, readBoard(root), input);
  if (command === "add") {
    if (input.kind === "task") {
      const {kind, text, ...task} = input;
      if (!task.title?.trim()) task.title = text;
      const note = makeTask(task);
      rejectDuplicate(readBoard(root), task.title);
      return create(root, note, true);
    }
    const note = makeNote(quickKinds.includes(input.kind) ? enrich(scan(root),input) : input, new Date(), path.basename(root));
    if (input.kind === "word") return saveWord(root, note);
    return create(root, note, quickKinds.includes(input.kind));
  }
  const hits = search(scan(root), input.query, {related: input.related});
  if (command === "search") {
    return {results: hits.map(({doc, score, reason, snippet, direct}) => ({
      path: doc.path, title: doc.title, kind: doc.meta?.kind || null, score, reason, snippet, direct
    }))};
  }

  // Никогда не открываем пути из JSON. В статью идут только найденные и явно выбранные записи.
  const byPath = new Map(hits.map(hit => [hit.doc.path, hit]));
  const selected = [...new Set(input.paths)].map(p => {
    if (!byPath.has(p)) throw new Error("Путь отсутствует в результатах поиска: " + p);
    return byPath.get(p);
  });
  return create(root, makeArticle(input, selected), false);
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (error) {
  console.error(JSON.stringify({error: error.message}));
  process.exitCode = 1;
}
