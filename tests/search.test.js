"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { search } = require("../src/search");
const note = (title, body = "", meta = {}, dir = "home/notes") =>
  ({path: "Notes/" + dir + "/" + title + ".md", title, body, meta});
const titles = rows => rows.map(r => r.doc.title);
const direct = {related: false};

test("exact title and aliases lead to old and new mentions without duplicating files", () => {
  const person = note("Пётр I", "", {aliases: ["Пётр Великий", "Петр Первый"]}, "people");
  const source = note("Книга", "Раздел о Петре Первом.");
  const idea = note("Мнение", "О поступке", {subjects: "[[Notes/people/Пётр I.md|Царь]]"});
  const other = note("Пётр II", "Другой правитель.");
  const docs = [source, idea, other, person, person];
  const found = search(docs, "петр ВЕЛИКИЙ", direct);
  assert.deepEqual(titles(found), ["Пётр I", "Мнение", "Книга"]);
  assert.equal(found[0].reason, "Другое имя");
  assert.ok(found.every(r => r.direct));
  assert.equal(search(docs, "Петр I")[0].reason, "Название");
  assert.deepEqual(titles(search(docs, "Царь")), ["Мнение", "Пётр I"]);
});

test("legacy tags, Russian topic names and the original book template", () => {
  const finance = note("Анализ сделок", "#finance #trading", {}, "home/wiki/finance/note");
  const older = note("Книга", "- Темы: История, Психология\r\n- Автор: А.", {}, "home/wiki/history book");
  const modern = note("Рынок", "Наблюдения", {tags: ["#finance", "рынки"], topics: ["[[Темы/Экономика]]"]});
  const unrelated = note("Финансы", "Ключевое слово finance");
  const docs = [finance, older, modern, unrelated];
  assert.deepEqual(titles(search(docs, "#Финансы")), ["Анализ сделок", "Рынок"]);
  assert.deepEqual(titles(search(docs, "#trading")), ["Анализ сделок"]);
  assert.deepEqual(titles(search(docs, "Трейдинг")), ["Анализ сделок"]);
  for (const q of ["#История", "#Психология"]) assert.deepEqual(titles(search(docs, q)), ["Книга"]);
  assert.deepEqual(titles(search(docs, "#Экономика")), ["Рынок"]);
  assert.deepEqual(titles(search(docs, "finance")), ["Анализ сделок", "Рынок", "Финансы"]);
});

test("one edge only, in either direction, including old finance notes and encoded links", () => {
  const book = note("Книга о риске", "- Темы: Вероятность", {}, "home/wiki/finance");
  const a = note("Первая", "[[Книга о риске#глава|Риск]]", {}, "home/wiki/finance/note");
  const b = note("Вторая", "[Риск](../Книга%20о%20риске.md)", {}, "home/wiki/finance/note");
  const c = note("Третья", "", {source: "[[Notes/home/wiki/finance/Книга о риске.md]]"});
  const d = note("Четвёртая", "Ссылка на [[Первая]]");
  const docs = [book, a, b, c, d];
  const hits = search(docs, "#Вероятность");
  assert.equal(hits[0].doc, book);
  assert.deepEqual(new Set(titles(hits)), new Set(["Книга о риске", "Первая", "Вторая", "Третья"]));
  assert.ok(hits.slice(1).every(r => !r.direct && r.reason.includes(book.title)));
  assert.deepEqual(titles(search(docs, "#Вероятность", direct)), [book.title]);
  assert.deepEqual(titles(search(docs, "Третья")), ["Третья", book.title]);
  assert.equal(search(docs, "Книга о риске", direct).length, 4);
});

test("period overlap is inclusive, including dates, negative years and reversed ranges", () => {
  const docs = [
    note("Поход", "", {start: "1812-06-24", end: "1812-12-14"}),
    note("Период", "", {start: 1805, end: 1815}),
    note("Античность", "", {start: -356, end: "-323"}),
    note("Памятная дата", "", {start: "330 г. до н. э."}),
    note("Позднее", "", {start: 330}),
    note("Нерелевантное", "18120 и 11812", {created: "1812-03-01"})
  ];
  assert.deepEqual(titles(search(docs, "1812")), ["Период", "Поход"]);
  assert.deepEqual(titles(search(docs, "1812–1822")), ["Период", "Поход"]);
  assert.deepEqual(titles(search(docs, "1817-1815")), ["Период"]);
  assert.deepEqual(titles(search(docs, "1816—1900")), []);
  for (const q of ["-330", "-326 – -333", "330 г. до н.э.", "335–324 до н. э."]) {
    assert.deepEqual(titles(search(docs, q)), ["Античность", "Памятная дата"]);
  }
  assert.deepEqual(titles(search(docs, "330")), ["Позднее"]);
});

test("dates in text distinguish BCE from CE, including dates in Russian metadata", () => {
  const docs = [
    note("Рим", "В 44 г. до н. э. ..."),
    note("Другая запись", "В 44 году ..."),
    note("Событие", "", {start: "15 марта 44 до нашей эры"}),
    note("Позднее событие", "", {start: "12.01.1899"})
  ];
  assert.deepEqual(titles(search(docs, "-44")), ["Событие", "Рим"]);
  assert.deepEqual(titles(search(docs, "44")), ["Другая запись"]);
  assert.deepEqual(titles(search(docs, "1899")), ["Позднее событие"]);
});

test("quick note dates and journal navigation do not count as historical evidence", () => {
  const idea = note("2026-04-04 1812 — Герой", "О поступке.\n\n[[04-04-2026]]", {kind: "assessment"});
  const journal = note("04-04-2026", "# 04-04-2026\nЛичное\nМоя запись о поэте\nДругое", {kind: "day"});
  const week = note("2026-03-30", "# Неделя · 30-03-2026 — 05-04-2026\n", {kind: "week"});
  const docs = [idea, journal, week];
  assert.deepEqual(search(docs, "2026"), []);
  assert.deepEqual(search(docs, "1812"), []);
  const results = search(docs, "Герой");
  assert.deepEqual(titles(results), [idea.title]);
  assert.equal(results[0].snippet, "О поступке.");
  assert.equal(search(docs, "поэт")[0].snippet, "Моя запись о поэте");
  assert.deepEqual(titles(search(docs, idea.title)), [idea.title]);
  assert.deepEqual(titles(search(docs, idea.path)), [idea.title]);
});

test("a single stray letter in a long book title is marked as a tentative match", () => {
  const old = note("Александр Макендович в придуманной истории");
  const namesake = note("Александр II");
  const docs = [old, namesake];
  const hits = search(docs, "Александр Македович");
  assert.deepEqual(titles(hits), [old.title]);
  assert.equal(hits[0].reason, "Похожее название");
  assert.deepEqual(search(docs, "Александр I"), []);
  assert.deepEqual(search(docs, "Александр Македович из другой истории"), []);
});

test("ambiguous basenames do not produce invented connections", () => {
  const a = note("Герой", "", {}, "characters");
  const b = note("Герой", "", {}, "people");
  const ambiguous = note("Аноним", "[[Герой]]");
  const explicit = note("Анализ", "[[Notes/characters/Герой|Роль]]");
  const docs = [a, b, ambiguous, explicit];
  assert.deepEqual(titles(search(docs, "Аноним")), ["Аноним"]);
  assert.deepEqual(search(docs, "Анализ").map(r => r.doc), [explicit, a]);
  assert.deepEqual(search(docs, "[[Notes/characters/Герой]]", direct).map(r => r.doc), [a, explicit]);
});

test("snippets include the match, are short and suppress code fences", () => {
  const n = note("Идея", "Давно ".repeat(50) + "[[Источник|Автор]] о **решении** " + "текст ".repeat(80) +
    "\r\n```dataview\r\nFROM #Техническое\r\n```\r\n");
  const hit = search([n], "решение")[0];
  assert.ok(hit.snippet.length <= 200);
  assert.match(hit.snippet, /Автор о решении/);
  assert.deepEqual(search([n], "Техническое"), []);
});

test("empty, malformed and edited input is handled consistently without mutating docs", () => {
  const a = note("Проверка", "", {aliases: "Альфа"});
  const b = note("Бета");
  const docs = [b, a, b];
  const before = structuredClone(docs);
  assert.deepEqual(titles(search(docs, "  ")), ["Бета", "Проверка"]);
  assert.deepEqual(search(docs, "^.*[({?$\\"), []);
  assert.equal(search(docs, "Альфа").length, 1);
  assert.deepEqual(docs, before);
  a.meta.aliases = "Омега";
  b.body = "Альфа";
  assert.deepEqual(titles(search(docs, "Альфа")), ["Бета"]);
  assert.deepEqual(titles(search(docs, "Омега")), ["Проверка"]);
});
