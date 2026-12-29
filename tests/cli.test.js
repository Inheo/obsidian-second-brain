"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {spawnSync} = require("node:child_process");

const cli = path.resolve(__dirname, "../src/cli.js");
function fixture(t) {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const vault = fs.mkdtempSync(path.join(tmp, "notes-cli-"));
  t.after(() => {
    if (path.dirname(vault) === tmp && path.basename(vault).startsWith("notes-cli-")) {
      fs.rmSync(vault, {recursive: true, force: true});
    }
  });
  const repo = path.join(vault, "Notes");
  const inside = rel => path.join(repo, rel);
  for (const dir of ["daily", "home", "meta/template"]) fs.mkdirSync(inside(dir), {recursive: true});
  const read = rel => fs.readFileSync(path.join(vault, rel), "utf8");
  function run(command, data, {fail, file, installed, root = repo} = {}) {
    const args = installed ? [installed] : [cli, "--root", root];
    const out = spawnSync(process.execPath, [...args, command, file || "-"], {
      cwd: vault, input: JSON.stringify(data), encoding: "utf8", windowsHide: true
    });
    if (out.error) throw out.error;
    assert.equal(out.status, fail ? 1 : 0, out.stderr || out.stdout);
    if (!fail) return JSON.parse(out.stdout);
    assert.equal(out.stdout, "");
    const {error} = JSON.parse(out.stderr);
    assert.ok(error);
    return error;
  }
  return {vault, repo, inside, run, read};
}

test("A book keeps an optional author, separate subject, topic and description", t => {
  const {read,run}=fixture(t);
  const book=run('add',{kind:'book',title:'Война и мир',author:'  Лев   Толстой ',
    subjects:['Бородинское сражение'],topics:['История'],text:'Заметки при чтении'});
  const {parseDoc}=require('../src/core');
  const doc=parseDoc(book.path,read(book.path));
  assert.equal(doc.meta.author,'Лев Толстой');
  assert.deepEqual(doc.meta.subjects,['[[Бородинское сражение]]']);
  assert.deepEqual(doc.meta.topics,['История']);
  assert.match(doc.body,/Заметки при чтении/);
  const found=run('search',{query:'Толстой'}).results;
  assert.equal(found[0].path,book.path);
  assert.equal(found[0].reason,'Автор');
  assert.doesNotMatch(read(run('add',{kind:'book',title:'Без автора'}).path),/author:/);
  run('add',{kind:'thought',author:'Чужое имя',text:'мысль'},{fail:true});
});

test("Installed CLI finds Notes relative to itself and accepts a UTF-8 JSON file with BOM", t => {
  const {vault, inside, read, run} = fixture(t);
  const dir = inside("meta/second-brain/src");
  fs.mkdirSync(dir, {recursive: true});
  for (const name of ["cli.js", "core.js", "draft.js", "search.js", "words.js", "tasks.js", "connections.js"]) {
    fs.copyFileSync(path.join(path.dirname(cli), name), path.join(dir, name));
  }
  const file = path.join(vault, "запрос.json");
  fs.writeFileSync(file, "\uFEFF" + JSON.stringify({text: "Мысль про книги", topics: "Чтение, История"}));
  const saved = run("add", undefined, {installed: path.join(dir, "cli.js"), file});
  assert.match(saved.path, /^Notes\/home\/ideas\/.+\.md$/);
  assert.match(read(saved.path), /Чтение[\s\S]+История[\s\S]+Мысль про книги/);
  const installed = path.join(dir, "cli.js");
  const task = run("add", {kind: "task", text: "Разобрать книги"}, {installed});
  assert.equal(run("tasks", {}, {installed}).results[0].path, task.path);
});

test("A dictated idea keeps its exact wording, joins a project and links a known book, preserving all originals", t => {
  const {run,read}=fixture(t);
  const book=run("add",{kind:"book",title:"Учебный капитал",topics:["Финансы"]});
  const project=run("add",{kind:"project",title:"Список чтения",goal:"Выбрать три книги"});
  const original=read(book.path);
  const text="Список чтения. Что запомнилось из «Учебного капитала»?";
  const idea=run("add",{text});
  assert.ok(read(idea.path).includes(text));
  assert.ok(read(idea.path).includes("Финансы"));
  assert.ok(read(project.path).includes('goal: "Выбрать три книги"'));
  const {results}=run("connections",{path:idea.path});
  assert.deepEqual(new Set(results.map(r=>r.path)),new Set([book.path,project.path]));
  assert.equal(read(book.path),original);
  assert.match(run("connections",{path:"../notes.md"},{fail:true}),/путь/);
});

test("Task dictation and filters return compact summaries with a stable path", t => {
  const {run, read, inside} = fixture(t);
  assert.deepEqual(run("tasks", {}), {results: []});
  assert.ok(!fs.existsSync(inside("tasks")));
  const input = {
    kind: "task", title: "Прочитать главу", details: "Только для карточки",
    priority: "high", due: "2028-02-29", topics: ["История"], source: "[[Книга]]"
  };
  const a = run("add", input);
  assert.match(a.path, /^Notes\/tasks\/[^/]+\.md$/);
  assert.match(read(a.path), /Только для карточки/);
  assert.match(read(a.path), /\[\[Книга\]\]/);
  const b = run("add", {kind: "task", text: "Помыть окно", stage: "todo"});
  const result = run("tasks", {query: "истор", due: input.due, stage: "inbox"});
  assert.deepEqual(result, {results: [{
    path: a.path, title: input.title, stage: "inbox", due: input.due, priority: "high", topics: input.topics
  }]});
  assert.deepEqual(run("tasks", {due: ""}).results.map(t => t.path), [b.path]);
  assert.deepEqual(run("tasks", {query: "окно", stage: "inbox"}), {results: []});
  assert.deepEqual(run("update-task", {...a, stage: "doing", title: "Прочитать две главы", due: ""}), a);
  assert.match(read(a.path), /Только для карточки/);
  assert.equal(run("tasks", {stage: "doing"}).results[0].title, "Прочитать две главы");
  run("update-task", {...a, stage: "done"});
  assert.match(read(a.path), /- \[x\] Прочитать две главы/);
  assert.equal(run("tasks", {}).results.length, 2);
  assert.equal(run("tasks", {stage: "done"}).results[0].path, a.path);
});

test("Open task duplicates are rejected on create, rename and reopening; a completed card is preserved", t => {
  const {run, read} = fixture(t);
  const item = {kind: "task", title: "Проверить отчёт"};
  const a = run("add", item);
  const error = run("add", {...item, title: " проверить   ОТЧЕТ "}, {fail: true});
  assert.ok(error.includes(a.path));
  run("update-task", {...a, stage: "done"});
  const old = read(a.path);
  const b = run("add", item);
  assert.notEqual(a.path, b.path);
  const c = run("add", {kind: "task", title: "Другое"});
  run("update-task", {...a, stage: "todo"}, {fail: true});
  run("update-task", {...c, title: item.title}, {fail: true});
  assert.equal(read(a.path), old);
  assert.match(read(c.path), /Другое/);
});

test("Updates reject unrelated files, subfolders, unsafe fields and invalid dates", t => {
  const {run, read, inside} = fixture(t);
  const task = run("add", {kind: "task", title: "Локальная задача"});
  const raw = read(task.path);
  fs.mkdirSync(inside("tasks/nested"));
  fs.writeFileSync(inside("tasks/nested/another.md"), raw);
  fs.writeFileSync(inside("tasks/foreign.md"), "Обычная заметка");
  fs.writeFileSync(inside("home/secret.md"), raw);
  for (const target of [
    "Notes/tasks/nested/another.md", "Notes/tasks/foreign.md", "Notes/home/secret.md",
    "Notes/tasks/../home/secret.md", inside("home/secret.md"), "Notes\\tasks\\..\\home\\secret.md", "../wrong.md"
  ]) run("update-task", {path: target, stage: "done"}, {fail: true});
  for (const patch of [{stage: "oops"}, {priority: 1}, {due: "2026-02-30"}, {topics: [1]}, {raw: "подмена"}, {}]) {
    run("update-task", {...task, ...patch}, {fail: true});
  }
  for (const input of [{stage: "__proto__"}, {due: "2026-02-30"}, {path: task.path}]) {
    run("tasks", input, {fail: true});
  }
  assert.equal(read(task.path), raw);
  assert.equal(read("Notes/home/secret.md"), raw);
  assert.equal(read("Notes/tasks/nested/another.md"), raw);
  assert.equal(read("Notes/tasks/foreign.md"), "Обычная заметка");
  assert.deepEqual(run("tasks", {}).results.map(x => x.path), [task.path]);
});

test("Task files with multiple hard links are not read or overwritten", t => {
  const {run, read, inside} = fixture(t);
  const item = run("add", {kind: "task", title: "Задача со ссылкой"});
  const raw = read(item.path);
  try {
    fs.linkSync(path.join(inside("tasks"), path.basename(item.path)), inside("home/other.md"));
  } catch (e) {
    if (e.code === "EPERM") return t.skip("Sandbox does not permit hard links");
    throw e;
  }
  assert.deepEqual(run("tasks", {}).results, []);
  run("update-task", {...item, stage: "done"}, {fail: true});
  assert.equal(read(item.path), raw);
  assert.equal(read("Notes/home/other.md"), raw);
});

test("A second thought gets its own file, but a second card never overwrites the original", t => {
  const {run, read} = fixture(t);
  const thought = {text: "Проверка совпадений"};
  const first = run("add", thought);
  const copy = run("add", thought);
  assert.notEqual(first.path, copy.path);
  for (const item of [first, copy]) assert.match(read(item.path), /Проверка совпадений/);
  const card = {kind: "period", title: "Тестовый период", text: "Старая версия", start: 1900, end: 1910};
  const saved = run("add", card);
  run("add", {...card, text: "Подмена"}, {fail: true});
  assert.match(read(saved.path), /Старая версия/);
  assert.equal(run("search", {query: "1905"}).results[0].path, saved.path);
});

test("CLI appends to one dictionary without rewriting prior words or creating per-word files", t => {
  const {run, read, inside} = fixture(t);
  const legacy = "lantern\u00a0\n\t**фонарь**\n";
  fs.writeFileSync(inside("New Words.md"), legacy);
  const word = {kind: "word", term: "harbor", text: "гавань", example: "We entered the harbor."};
  const saved = run("add", word);
  assert.equal(saved.path, "Notes/New Words.md");
  assert.ok(read(saved.path).startsWith(legacy));
  assert.match(read(saved.path), /гавань/);
  assert.match(read(saved.path), /We entered the harbor/);
  for (const name of [{term: " HARBOR "}, {title: "Lantern"}]) {
    const error = run("add", {kind: "word", ...name, text: "Повтор"}, {fail: true});
    assert.match(error, /уже есть в словаре/);
  }
  run("add", {...word, term: "ocean", example: 42}, {fail: true});
  run("add", {...word, term: ["ocean"]}, {fail: true});
  const first = read(saved.path);
  assert.equal(run("add", {...word,term:"bay",text:"бухта",source:"Книга"}).path, saved.path);
  assert.ok(read(saved.path).startsWith(first));
  assert.ok(!fs.existsSync(inside("home/words")));
  const {wordSet} = require("../src/words");
  const cards = wordSet([{path: saved.path, body: read(saved.path)}]);
  assert.deepEqual(cards.map(x=>x.term), ["lantern","harbor","bay"]);
  assert.equal(cards[2].source, "[[Книга]]");
});

test("CLI creates one dictionary, skips standalone duplicates and leaves unsafe files unchanged", t => {
  const {run,read,inside} = fixture(t);
  const word = {kind:"word",term:"Порт",text:"Гавань"};
  fs.mkdirSync(inside("home/words"));
  fs.writeFileSync(inside("home/words/card.md"), '---\nkind: word\nterm: "Полёт"\n---\nДвижение в воздухе');
  run("add", {...word,term:"полет"}, {fail:true});
  assert.ok(!fs.existsSync(inside("New Words.md")));
  const saved = run("add",word);
  assert.equal(saved.path,"Notes/New Words.md");
  assert.match(read(saved.path),/Гавань/);
  const file=inside("New Words.md");
  const bytes=Buffer.from([255,254,1,2]);
  fs.writeFileSync(file,bytes);
  run("add", word, {fail:true});
  assert.deepEqual(fs.readFileSync(file),bytes);
});

test("CLI refuses to append to a hard-linked dictionary", t => {
  const {run,inside} = fixture(t);
  const file=inside("New Words.md");
  const word = {kind:"word",term:"Порт",text:"Гавань"};
  fs.writeFileSync(file,"Текст");
  try { fs.linkSync(file,inside("copy.md")); }
  catch(e) {
    if (e.code === "EPERM") return t.skip("Sandbox does not permit hard links");
    throw e;
  }
  run("add",word,{fail:true});
  assert.equal(fs.readFileSync(file,"utf8"),"Текст");
});

test("Search only prints excerpts. Draft only accepts exact matches from the same query", t => {
  const {run, inside, read} = fixture(t);
  const query = "Астрономия";
  const a = run("add", {text: "Звёзды " + "а".repeat(400) + " Секрет", topics: [query]});
  const b = run("add", {kind: "topic", title: query, text: "Не выбрано"});
  const c = run("add", {kind: "person", title: "Наблюдатель", related: ["Земля"]});
  fs.writeFileSync(inside("meta/template/ignore.md"), query);
  const {results} = run("search", {query, related: false});
  assert.deepEqual(results.map(r => r.path).sort(), [a.path, b.path].sort());
  assert.doesNotMatch(JSON.stringify(results), /Секрет|"body"|"doc"/);
  const draft = {title: "Моя статья", question: "Зачем?", query, paths: [a.path]};
  for (const paths of [[], [a.path, c.path], ["../wrong.md"]]) {
    run("draft", {...draft, paths}, {fail: true});
  }
  const saved = run("draft", draft);
  const content = read(saved.path);
  assert.ok(content.includes(a.path.slice(0, -3)));
  assert.match(content, /Зачем\?/);
  assert.doesNotMatch(content, /Не выбрано|Секрет/);
  run("draft", draft, {fail: true});
});

test("Invalid requests and an unrelated root fail before writing", t => {
  const {vault, run, inside} = fixture(t);
  for (const data of [null, [], {text: []}, {text: "Мысль", topics: [123]}, {typo: 1}, {kind: "source"}]) {
    run("add", data, {fail: true});
  }
  run("add", {text: "Пример"}, {root: vault, fail: true});
  run("search", {query: " "}, {fail: true});
  run("search", {query: "пример", related: "false"}, {fail: true});
  assert.deepEqual(fs.readdirSync(inside("home")), []);
});

test("Never traverse a redirected repository, note directory or search subtree", t => {
  const {vault, repo, inside, run} = fixture(t);
  const outside = path.join(vault, "outside");
  const alias = path.join(vault, "linked");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "unrelated.md"), "Исключено");
  const type = process.platform === "win32" ? "junction" : "dir";
  try {
    fs.symlinkSync(outside, inside("home/ideas"), type);
    fs.symlinkSync(outside, inside("tasks"), type);
    fs.symlinkSync(repo, alias, type);
  } catch (e) {
    if (e.code === "EPERM") return t.skip("Sandbox does not permit directory links");
    throw e;
  }
  run("add", {kind: "person", title: "Тест"}, {root: alias, fail: true});
  run("add", {text: "Проверка"}, {fail: true});
  run("add", {kind: "task", title: "Задача"}, {fail: true});
  run("update-task", {path: "Notes/tasks/unrelated.md", stage: "done"}, {fail: true});
  assert.deepEqual(run("search", {query: "Исключено"}).results, []);
  assert.deepEqual(fs.readdirSync(outside), ["unrelated.md"]);
});
