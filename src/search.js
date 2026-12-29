"use strict";

// Search is local. Never execute Markdown, Dataview blocks or a query as a regexp.
const values = v => (Array.isArray(v) ? v : [v])
  .filter(x => typeof x === "string" || typeof x === "number").map(x => String(x).trim()).filter(Boolean);
const fold = s => s.normalize("NFC").toLowerCase().replace(/ё/g, "е");
const cleanPath = s => fold(s.trim().replace(/\\/g, "/").replace(/^\/+|\.md$/gi, ""));
const wordRE = /[\p{L}\p{N}]+(?:\+\+|#)?/gu;
const phrase = text => (fold(text).match(wordRE) || []).join(" ");
const topicPairs = new Map([
  ["финансы", "finance"], ["finance", "финансы"], ["трейдинг", "trading"], ["trading", "трейдинг"]
]);
const quickPrefix = /^\d{4}-\d{2}-\d{2} \d{4} [—–-] /;
const dailyTitle = /^\d{2}-\d{2}-\d{4}$/;
const index = new WeakMap();

// Conservative inflection matching: no arbitrary substring search, especially for years and regnal numbers.
function stem(word) {
  if (!/^[а-я]{4,}$/.test(word)) return word;
  const root = word.replace(/(?:ого|его|ому|ему|ыми|ими|ами|ями|ии|ия|ию|ий|ый|ое|ая|яя|ой|ей|ую|ые|ие|ых|их|ым|им|ом|ем|ам|ям|ах|ях|а|я|е|и|ы|у|ю|ь)$/, "");
  return root.length >= 3 ? root : word;
}

function tokens(text) {
  const raw = fold(text);
  const words = [], roots = [], positions = [];
  for (const m of raw.matchAll(wordRE)) {
    let word = m[0];
    if (/^\d{1,4}$/.test(word)) {
      const signed = /[−-]/.test(raw[m.index - 1]) && !/\d/.test(raw[m.index - 2]);
      const suffix = raw.slice(m.index + word.length, m.index + word.length + 45);
      if (signed || /^(?:\s*[-–—]\s*\d{1,4})?\s*(?:г(?:г?\.|од[ауы]?)?)?\s*(?:до\s*(?:н\.?\s*э\.?|нашей эры)|bce?\b)/.test(suffix)) {
        word = "-" + word;
      }
    }
    words.push(word);
    positions.push(m.index);
    roots.push(stem(word));
  }
  return {words: " " + words.join(" ") + " ", roots: " " + roots.join(" ") + " ", positions};
}

function findTerm(haystack, needles) {
  for (const field of ["words", "roots"]) {
    for (const n of needles) {
      const pos = haystack[field].indexOf(n[field]);
      if (pos < 0) continue;
      const index = haystack[field].slice(0, pos).split(" ").length - 1;
      return {exact: field === "words" && n.words === haystack.words, at: haystack.positions[index] || 0};
    }
  }
  return null;
}

// Only tolerate one extra/missing letter in a long title word if a neighbouring word also agrees.
// In particular this recovers old misspelled book titles without merging similar surnames globally.
function nearTitle(title, query) {
  const wanted = query.words.trim().split(" ");
  if (wanted.length < 2 || wanted.length > 12) return false;
  const words = title.words.trim().split(" ");
  for (let i = 0; i + wanted.length <= words.length; i++) {
    let typo = false, anchor = false;
    const hit = wanted.every((word, j) => {
      const actual = words[i + j];
      if (actual === word) {
        if (/^[а-я]{4,}$/.test(word)) anchor = true;
        return true;
      }
      if (typo || Math.abs(word.length - actual.length) !== 1 || !/^[а-я]{7,}$/.test(word) || !/^[а-я]{7,}$/.test(actual)) return false;
      const [a, b] = word.length > actual.length ? [word, actual] : [actual, word];
      let k = 0;
      while (a[k] === b[k]) k++;
      typo = a.slice(k + 1) === b.slice(k);
      return typo;
    });
    if (hit && typo && anchor) return true;
  }
  return false;
}

// Years of the subject, never a note's creation date. A single bound denotes a single year.
function period(input) {
  const text = fold(String(input)).trim().replace(/−/g, "-").replace(/^(?:ок\.?|около)\s*/u, "");
  const match = text.match(/^(-?\d{1,4})(?:\s*[-–—…]\s*(-?\d{1,4}))?\s*(?:г(?:г?\.|од[ауы]?)?)?\s*(до\s*(?:н\.?\s*э\.?|нашей эры)|bce?)?$/);
  if (!match) return null;
  const signed = s => match[3] ? -Math.abs(+s) : +s;
  const a = signed(match[1]), b = signed(match[2] || match[1]);
  return [Math.min(a, b), Math.max(a, b)];
}

function interval(meta) {
  const bounds = [...values(meta.start), ...values(meta.end)].flatMap(s => {
    const iso = s.match(/^(-?\d{4})-\d\d(?:-\d\d(?:T.*)?)?$/);
    const ru = s.replace(/^\d{1,2}[.\/-]\d{1,2}[.\/-](?=\d{3,4})/, "")
      .replace(/^(?:\d{1,2}\s+)?(?:янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)[а-я]*\.?\s+(?=\d)/i, "");
    return period(iso ? iso[1] : ru) || [];
  });
  if (!bounds.length) return null;
  return [Math.min(...bounds), Math.max(...bounds)];
}

function linkInfo(raw) {
  const [ref, alias] = raw.trim().replace(/^!?\[\[|\]\]$/g, "").split("|");
  const path = ref.split("#")[0].trim().replace(/\\/g, "/").replace(/\.md$/i, "");
  const name = path.split("/").pop();
  return {path, name, label: alias?.trim() || name};
}

function parse(doc) {
  const meta = doc.meta || {}, links = [], fields = [];
  // Keep the index only while the UI still holds the document. Re-read edited records.
  const signature = JSON.stringify([doc.title, meta.aliases, meta.topics, meta.tags, meta.subjects,
    meta.source, meta.related, meta.start, meta.end, meta.kind, meta.author]);
  const cached = index.get(doc);
  if (cached?.signature === signature && cached.body === doc.body) return cached;
  const field = (reason, text, weight) => {
    if (text) fields.push({reason, tokens: tokens(text.replace(quickPrefix, "")), weight});
  };
  field("Название", doc.title, 120);
  if (meta.kind === "book") for (const author of values(meta.author)) field("Автор", author, 111);
  const aliases = values(meta.aliases);
  for (const alias of aliases) field("Другое имя", alias, 116);
  function topic(value) {
    const wiki = value.startsWith("[[") ? linkInfo(value) : null;
    if (wiki) links.push(wiki.path);
    for (const name of new Set(wiki ? [wiki.label, wiki.name] : [value])) {
      field("Тема", name, 104);
      const synonym = topicPairs.get(phrase(name));
      if (synonym) field("Тема", synonym, 102);
    }
  }
  for (const s of [...values(meta.topics), ...values(meta.tags)]) topic(s);
  for (const [key, reason] of [["subjects", "Предмет записи"], ["source", "Источник"], ["related", "Связь"]]) {
    for (const s of values(meta[key])) {
      if (/^https?:\/\//i.test(s)) { field(reason, s, 106); continue; }
      const info = linkInfo(s);
      links.push(info.path);
      field(reason, info.name, 106);
      if (info.label !== info.name) field(reason, info.label, 106);
    }
  }

  const journal = dailyTitle.test(doc.title) || meta.kind === "day" || meta.kind === "week";
  let body = String(doc.body || "").replace(/^```[^\n]*\n[^]*?^```[ \t]*\r?$/gm, "");
  if (journal) body = body.replace(/^# (?:Неделя · )?\d{2}-\d{2}-\d{4}[^\n]*\n?/, "");
  for (const line of body.matchAll(/^[ \t]*[-*]?[ \t]*Темы[ \t]*:[ \t]*(.+)$/gim)) {
    for (const s of line[1].split(/[,;]/)) topic(s.trim());
  }
  const plain = body
    .replace(/!?\[\[([^\[\]\n]+)\]\]/g, (_, raw) => {
      const info = linkInfo(raw);
      if (dailyTitle.test(info.name)) return "";
      if (info.path) {
        links.push(info.path);
        field("Ссылка", info.name, 100);
        if (info.name !== info.label) field("Ссылка", info.label, 100);
      }
      return info.label.replace(quickPrefix, "");
    })
    .replace(/!?\[([^\[\]\n]*)\]\(([^()\n]+)\)/g, (_, label, href) => {
      if (!/^[a-z]+:/i.test(href)) {
        try { href = decodeURIComponent(href); } catch { /* malformed URI: use the literal name */ }
        const info = linkInfo(href);
        if (info.path) { links.push(info.path); field("Ссылка", info.name, 100); }
      }
      return label;
    })
    .replace(/^[\t ]*(?:#{1,6}|>|[-+*])[\t ]+/gm, "")
    .replace(/[*`]+/g, "").replace(journal ? /[^\S\n]+/g : /\s+/g, " ").trim();
  for (const m of plain.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)) topic(m[1]);
  const row = {doc, aliases, fields, links, plain, years: interval(meta), journal, body: doc.body, signature};
  index.set(doc, row);
  return row;
}

function snippet(text, at = 0) {
  // Keep unrelated private journal entries out of a matching entry's excerpt.
  if (text.includes("\n")) {
    const from = text.lastIndexOf("\n", Math.max(0, at - 1)) + 1;
    const to = text.indexOf("\n", at);
    text = text.slice(from, to < 0 ? text.length : to);
    at -= from;
  }
  if (text.length <= 200) return text;
  const from = Math.min(Math.max(0, at - 65), text.length - 198);
  return (from ? "…" : "") + text.slice(from, from + 198).trim() + (from + 198 < text.length ? "…" : "");
}

function match(row, terms, years, tagOnly) {
  let score = 0, reason = "";
  const set = (s, r) => { if (s > score) { score = s; reason = r; } };
  for (const f of row.fields) {
    if (tagOnly && f.reason !== "Тема") continue;
    if (years && row.journal && f.reason === "Название") continue;
    const hit = findTerm(f.tokens, terms);
    if (hit) set(f.weight - (hit.exact ? 0 : 25), f.reason);
    else if (f.reason === "Название" && nearTitle(f.tokens, terms[0])) set(55, "Похожее название");
  }
  if (years && row.years && row.years[0] <= years[1] && years[0] <= row.years[1]) {
    set(101, "Совпадение по времени");
  }
  const content = tagOnly ? null : findTerm(row.textTokens ??= tokens(row.plain), terms);
  if (content) set(60, "В тексте");
  if (score) return {doc: row.doc, score, reason, snippet: row.journal && !content ? "" : snippet(row.plain, content?.at), direct: true};
}

function search(docs, query, options = {}) {
  const raw = String(query ?? "").trim();
  const unique = new Map();
  for (const doc of docs) if (doc?.path && !unique.has(doc.path)) unique.set(doc.path, doc);
  const rows = Array.from(unique.values(), parse);
  if (!raw) return rows.map(({doc, plain}) => ({doc, score: 0, reason: "", snippet: snippet(plain), direct: true}));

  const files = new Map(), names = new Map();
  for (const row of rows) {
    files.set(cleanPath(row.doc.path), row);
    for (const s of [row.doc.title, ...row.aliases]) {
      const key = fold(s);
      // An ambiguous short name must not create spurious edges.
      names.set(key, names.has(key) && names.get(key) !== row ? null : row);
    }
  }
  function resolve(path, from) {
    const key = cleanPath(path);
    if (!key.includes("/")) return names.get(key);
    const parts = from ? cleanPath(from).split("/").slice(0, -1) : [];
    for (const part of key.split("/")) {
      if (part === "..") parts.pop();
      else if (part !== ".") parts.push(part);
    }
    return files.get(key) || files.get("notes/" + key) || files.get(parts.join("/"));
  }
  const tagOnly = raw.startsWith("#");
  const requested = raw.startsWith("[[") ? linkInfo(raw).path : raw;
  const target = !tagOnly && resolve(requested);
  const exactPath = target && (/[\\/]/.test(requested) || /\.md$/i.test(requested) || quickPrefix.test(requested));
  const dictionary = new Set([requested]);
  if (target && !exactPath) {
    dictionary.add(target.doc.title);
    for (const alias of target.aliases) dictionary.add(alias);
  }
  const years = !tagOnly && period(requested);
  if (years && years[0] === years[1]) dictionary.add(String(years[0]));
  const terms = [...dictionary].filter(phrase).map(tokens);
  if (!terms.length) return [];
  const direct = new Map(), indirect = new Map();
  for (const row of rows) {
    if (exactPath) {
      if (row === target || row.links.some(ref => resolve(ref, row.doc.path) === target)) {
        direct.set(row, {doc: row.doc, score: row === target ? 126 : 100, direct: true,
          reason: row === target ? (quickPrefix.test(requested) ? "Название" : "Путь к записи") : "Ссылка", snippet: snippet(row.plain)});
      }
      continue;
    }
    const hit = match(row, row === target ? terms.slice(0, 1) : terms, years, tagOnly);
    if (hit) direct.set(row, hit);
  }
  if (options.related !== false && direct.size) {
    function connect(a, via) {
      if (direct.has(a) || !direct.has(via) || a.journal || via.journal) return;
      const score = Math.floor(direct.get(via).score / 3);
      if ((indirect.get(a)?.score ?? 0) >= score) return;
      indirect.set(a, {doc: a.doc, score, reason: "Через «" + via.doc.title + "»", snippet: snippet(a.plain), direct: false});
    }
    for (const row of rows) {
      for (const link of row.links) {
        const to = resolve(link, row.doc.path);
        if (to) { connect(row, to); connect(to, row); }
      }
    }
  }
  return [...direct.values(), ...indirect.values()].sort((a, b) => b.score - a.score || a.doc.title.localeCompare(b.doc.title, "ru"));
}

module.exports = { search, parse, stem, linkInfo };
