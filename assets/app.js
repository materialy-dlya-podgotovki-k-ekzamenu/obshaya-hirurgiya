/* ============================================================
   Общая хирургия — подготовка к зачёту
   Ленивая загрузка: сначала index.json + один раздел,
   остальные подтягиваются в фоне и кэшируются в браузере.
   ============================================================ */

const APP_VERSION = "v29";
const INDEX_URL = "data/index.json";

let INDEX = [];              // метаданные разделов
const SEC = {};              // id -> { qs, stamp }
const ALL = [];              // все загруженные вопросы
const SECTIONS = [];         // разделы для вкладок
let twins = {};
let TOTAL = 88;
let INDEX_VERSION = 0;

/* ---------- хранилище ---------- */
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
let known = new Set(store.get("oh_known", []));
let marks = new Set(store.get("oh_marks", []));
let repeats = store.get("oh_repeats", {});

let view = "theory";
let activeSection = 1;
let loadingAll = null;

/* ---------- мини-markdown ---------- */
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function inline(s) {
  return esc(s)
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img loading="lazy" decoding="async" alt="$1" src="$2">')
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[\s(«"—-])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}
const isItem = l => /^\s*(?:[-*]|\d+[.)])\s+/.test(l);
const indentOf = l => (l.match(/^(\s*)/)[1] || "").length;
const stripItem = l => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "");

function renderList(items) {
  const tag = items[0].ordered ? "ol" : "ul";
  let html = "<" + tag + ">", inSub = false;
  for (const it of items) {
    if (it.level === 0) {
      if (inSub) { html += "</ul></li>"; inSub = false; }
      html += "<li>" + inline(it.text) + "</li>";
    } else {
      if (!inSub) {
        if (html.endsWith("</li>")) html = html.slice(0, -5);
        html += "<ul>";
        inSub = true;
      }
      html += "<li>" + inline(it.text) + "</li>";
    }
  }
  if (inSub) html += "</ul></li>";
  return html + "</" + tag + ">";
}

function mdBody(md) {
  const lines = md.split("\n");
  let out = "", i = 0;
  while (i < lines.length) {
    const line = lines[i].replace(/\s+$/, "");
    if (!line.trim()) { i++; continue; }
    if (/^-{3,}$/.test(line.trim())) { i++; continue; }
    if (/^<a\s/i.test(line.trim())) { i++; continue; }
    if (/^\s*<\/?[a-z][^>]*>\s*$/i.test(line.trim())) { i++; continue; }

    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, "")); i++; }
      out += '<blockquote class="note">' + buf.map(b => inline(b)).join(" ") + "</blockquote>";
      continue;
    }

    if (/^\s*\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i++; }
      const cells = r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const head = cells(rows[0]);
      const isSep = rows.length > 1 && /^[\s|:-]+$/.test(rows[1]);
      const body = rows.slice(isSep ? 2 : 1);
      out += "<table><thead><tr>" + head.map(h => "<th>" + inline(h) + "</th>").join("") + "</tr></thead><tbody>" +
        body.map(r => "<tr>" + cells(r).map(c => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") +
        "</tbody></table>";
      continue;
    }

    if (isItem(line)) {
      const items = [];
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          let j = i; while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && isItem(lines[j]) && indentOf(lines[j]) > 0) { i = j; continue; }
          break;
        }
        if (isItem(l)) {
          items.push({ level: indentOf(l) >= 2 ? 1 : 0, ordered: /^\s*\d+[.)]/.test(l), text: stripItem(l) });
          i++; continue;
        }
        if (indentOf(l) > 0 && items.length) { items[items.length - 1].text += " " + l.trim(); i++; continue; }
        break;
      }
      out += renderList(items);
      continue;
    }

    const buf = [];
    while (i < lines.length && lines[i].trim() && !isItem(lines[i]) && !/^\s*\|/.test(lines[i]) &&
           !/^\s*>/.test(lines[i]) && !/^-{3,}$/.test(lines[i].trim()) && !/^<a\s/i.test(lines[i].trim())) {
      buf.push(lines[i].trim()); i++;
    }
    if (buf.length) out += "<p>" + inline(buf.join(" ")) + "</p>"; else i++;
  }
  return out;
}

/* ---------- разбор файла раздела ---------- */
function parseSection(text, fallbackTitle) {
  let meta = { title: fallbackTitle, section: 0, questions: "" };
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    fm[1].split("\n").forEach(l => {
      const m = l.match(/^(\w+):\s*"?(.*?)"?\s*$/);
      if (m) meta[m[1]] = m[2];
    });
    text = text.slice(fm[0].length);
  }

  const qs = [];
  const re = /^##\s+Вопрос\s+(\d+)\s*[.:)]?\s*(.*)$/gm;
  const heads = [];
  let m;
  while ((m = re.exec(text))) heads.push({ n: +m[1], q: m[2].trim(), end: re.lastIndex });

  heads.forEach((h, k) => {
    const nextIdx = k + 1 < heads.length ? text.indexOf("\n## Вопрос", h.end) : -1;
    let chunk = text.slice(h.end, nextIdx > 0 ? nextIdx : text.length);

    let src = "";
    const sm = chunk.match(/^\*Источник[^\n]*\*\s*$/m);
    if (sm) { src = sm[0].replace(/^\*|\*$/g, "").replace(/^Источник:\s*/i, "").trim(); chunk = chunk.replace(sm[0], ""); }

    let remember = [];
    const ri = chunk.search(/^###\s*Запомнить для зачёта\s*$/mi);
    if (ri >= 0) {
      const block = chunk.slice(ri);
      chunk = chunk.slice(0, ri);
      remember = block.split("\n")
        .filter(l => /^\s*(?:[-*]|\d+[.)])\s+/.test(l))
        .map(l => l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim());
    }

    const blocks = [];
    const parts = chunk.split(/^###\s+(.+)$/gm);
    if (parts[0].trim()) blocks.push({ h: "", html: mdBody(parts[0]) });
    for (let p = 1; p < parts.length; p += 2) blocks.push({ h: parts[p].trim(), html: mdBody(parts[p + 1] || "") });

    qs.push({ n: h.n, q: h.q, blocks, remember, src });
  });

  return { meta, qs };
}

/* ---------- данные: индекс и ленивая загрузка ---------- */
function hashOf(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + "-" + str.length;
}

async function loadIndex() {
  const r = await fetch(INDEX_URL, { cache: "no-cache" });
  const data = await r.json();
  INDEX = data.sections;
  TOTAL = data.total || INDEX.reduce((a, s) => a + (s.count || 0), 0);
  INDEX_VERSION = data.version || 0;

  // если обновился индекс — сбрасываем устаревшие кэши разделов
  const cachedVer = store.get("oh_ver", null);
  if (cachedVer !== INDEX_VERSION) {
    INDEX.forEach(s => store.del("oh_s" + s.section));
    store.set("oh_ver", INDEX_VERSION);
    store.del("oh_cache_v1");
  }
}

function rebuildAll() {
  ALL.length = 0;
  SECTIONS.length = 0;
  INDEX.forEach(meta => {
    const s = SEC[meta.section];
    SECTIONS.push({ id: meta.section, roman: meta.roman, title: meta.title, short: meta.short, range: meta.range, count: meta.count, qs: s ? s.qs : [] });
    if (s) s.qs.forEach(q => ALL.push(Object.assign({}, q, { sectionId: meta.section, roman: meta.roman, sectionTitle: meta.title })));
  });
  ALL.sort((a, b) => a.n - b.n);
}

function applySection(id, qs, stamp) {
  const meta = INDEX.find(m => m.section === id);
  if (!meta) return;
  SEC[id] = { qs, stamp };
  store.set("oh_s" + id, { qs, stamp });
  rebuildAll();
}

async function refreshSection(id) {
  const meta = INDEX.find(m => m.section === id);
  if (!meta) return;
  try {
    const r = await fetch(meta.file, { cache: "no-cache" });
    if (!r.ok) return;
    const text = await r.text();
    const stamp = hashOf(text);
    if (SEC[id] && SEC[id].stamp === stamp) return;
    const { qs } = parseSection(text, meta.title);
    if (!qs.length) return;
    applySection(id, qs, stamp);
    if (id === activeSection && view === "theory") renderTheory();
    updateProgress();
  } catch (e) {}
}

async function ensureSection(id) {
  if (SEC[id]) return SEC[id];
  const cached = store.get("oh_s" + id, null);
  if (cached && cached.qs && cached.qs.length) {
    applySection(id, cached.qs, cached.stamp);
    refreshSection(id);            // тихое обновление в фоне
    return SEC[id];
  }
  const meta = INDEX.find(m => m.section === id);
  if (!meta) return null;
  try {
    const r = await fetch(meta.file);
    if (r.ok) {
      const text = await r.text();
      const { qs } = parseSection(text, meta.title);
      if (qs.length) applySection(id, qs, hashOf(text));
    }
  } catch (e) {}
  return SEC[id] || null;
}

function ensureAll() {
  if (!loadingAll) {
    loadingAll = Promise.all(INDEX.map(m => ensureSection(m.section))).then(() => {
      rebuildAll(); updateProgress(); loadingAll = null;
    });
  }
  return loadingAll;
}

function loadedCount() { return INDEX.filter(m => SEC[m.section]).length; }

/* ---------- тема ---------- */
const themeBtn = document.getElementById("themeBtn");
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  themeBtn.textContent = t === "dark" ? "☀️" : "🌙";
  store.set("oh_theme", t);
}
applyTheme(store.get("oh_theme", "light"));
themeBtn.onclick = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

/* ---------- озвучка ---------- */
let speakingBtn = null;
function speak(text, btn) {
  if (!("speechSynthesis" in window)) { toast("Браузер не поддерживает озвучку"); return; }
  window.speechSynthesis.cancel();
  if (speakingBtn === btn) { speakingBtn = null; btn.textContent = "🔊"; return; }
  if (speakingBtn) speakingBtn.textContent = "🔊";
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ru-RU"; u.rate = 0.95;
  u.onend = () => { if (btn) btn.textContent = "🔊"; if (speakingBtn === btn) speakingBtn = null; };
  window.speechSynthesis.speak(u);
  if (btn) { speakingBtn = btn; btn.textContent = "⏹"; }
}

/* ---------- навигация ---------- */
document.querySelectorAll(".nav-btn").forEach(b => b.onclick = () => showView(b.dataset.view));
document.getElementById("menuBtn").onclick = () => document.getElementById("sidebar").classList.toggle("open");

async function showView(v) {
  view = v;
  ["theory", "summary", "cards", "hard", "schemes", "search"].forEach(x =>
    document.getElementById("view-" + x).classList.toggle("hidden", x !== v));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === v));
  document.getElementById("sidebar").classList.remove("open");

  if (v === "cards") { await ensureAll(); buildDeck(); renderCard(); }
  if (v === "hard") { await ensureAll(); renderHard(); }
  if (v === "summary") renderSummaries();
  if (v === "schemes") renderSchemes();
  window.scrollTo({ top: 0, behavior: "instant" });
}

/* ---------- теория ---------- */
function buildTabs() {
  const tabsEl = document.getElementById("sectionTabs");
  tabsEl.innerHTML = "";
  INDEX.forEach(m => {
    const b = document.createElement("button");
    b.className = "stab"; b.dataset.id = m.section;
    b.textContent = m.roman + ". " + String(m.short || "").replace(/\.$/, "");
    b.onclick = () => { activeSection = m.section; renderTheory(); };
    tabsEl.appendChild(b);
  });
}

function skeletonRows(n) {
  return Array.from({ length: n || 3 }, (_, i) => '<div class="skel' + (i % 2 ? " short" : "") + '"></div>').join("");
}

async function renderTheory(scrollTo) {
  const meta = INDEX.find(m => m.section === activeSection) || INDEX[0];
  if (!meta) return;
  activeSection = meta.section;

  [...document.getElementById("sectionTabs").children].forEach(b => b.classList.toggle("active", +b.dataset.id === activeSection));
  document.getElementById("sectionHint").textContent = meta.title + " — вопросы " + meta.range;

  const box = document.getElementById("questions");
  const sec = SEC[activeSection];
  if (!sec) {
    box.innerHTML = skeletonRows(3);
    await ensureSection(activeSection);
    if (activeSection !== meta.section) return;
  }

  const s = SECTIONS.find(x => x.id === activeSection);
  box.innerHTML = (s && s.qs.length) ? s.qs.map(q => qHTML(q, s)).join("") : '<p class="hint">Не удалось загрузить раздел.</p>';

  box.querySelectorAll("[data-done]").forEach(cb => cb.onchange = e => toggleKnown(cb.dataset.done, e.target.checked));
  box.querySelectorAll("[data-star]").forEach(st => st.onclick = () => toggleMark(st.dataset.star));
  box.querySelectorAll("[data-speak]").forEach(b => b.onclick = () => speak(b.dataset.speak, b));
  updateProgress();

  if (scrollTo) {
    const el = document.getElementById("q-" + scrollTo);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" }); el.style.outline = "2px solid var(--accent)"; setTimeout(() => el.style.outline = "", 1600); }
  }
}

function qHTML(q, s) {
  const key = s.id + "-" + q.n;
  const isDone = known.has(key), isMark = marks.has(key);
  const twinsOf = twins[String(q.n)] || [];
  const hasNote = q.blocks.some(b => b.html.includes('<blockquote'));
  const speakText = q.remember.length ? q.remember.join(". ") : q.q;

  return '<article class="q' + (isDone ? " done" : "") + '" id="q-' + q.n + '">' +
    '<div class="q-head">' +
      '<span class="qnum">Вопрос ' + q.n + '</span>' +
      (hasNote ? '<span class="chip-note" title="В материалах кафедры эта тема раскрыта не полностью — смотрите оговорку в ответе">⚠</span>' : '') +
      '<h3>' + esc(q.q) + '</h3>' +
      '<div class="q-tools">' +
        '<button class="star' + (isMark ? " on" : "") + '" data-star="' + key + '" title="В закладки">' + (isMark ? "★" : "☆") + '</button>' +
        '<label class="done-wrap"><input type="checkbox" data-done="' + key + '"' + (isDone ? " checked" : "") + '> выучено</label>' +
      '</div>' +
    '</div>' +
    '<div class="q-body">' + q.blocks.map(b => (b.h ? "<h4>" + esc(b.h) + "</h4>" : "") + b.html).join("") + '</div>' +
    (q.remember.length ?
      '<div class="remember"><h4>Запомнить для зачёта ' +
      '<button class="speak" data-speak="' + esc(speakText).replace(/"/g, "&quot;") + '" title="Прослушать">🔊</button></h4>' +
      '<ul>' + q.remember.map(r => "<li>" + inline(r) + "</li>").join("") + '</ul></div>' : "") +
    (q.src ? '<div class="src">Источник: ' + esc(q.src) + '</div>' : "") +
    (twinsOf.length ? '<div class="twins">Похожие вопросы: ' +
      twinsOf.map(n => '<a class="twin-link" href="#" data-goto="' + n + '">№' + n + '</a>').join("") + '</div>' : "") +
    '</article>';
}

function toggleKnown(key, val) {
  val ? known.add(key) : known.delete(key);
  store.set("oh_known", [...known]);
  const card = document.getElementById("q-" + key.split("-")[1]);
  if (card) card.classList.toggle("done", val);
  updateProgress();
}
function toggleMark(key) {
  const on = !marks.has(key);
  on ? marks.add(key) : marks.delete(key);
  store.set("oh_marks", [...marks]);
  document.querySelectorAll('[data-star="' + key + '"]').forEach(b => {
    b.classList.toggle("on", on);
    b.textContent = on ? "★" : "☆";
  });
}

/* ---------- переход к вопросу ---------- */
async function goToQuestion(n) {
  if (!ALL.find(q => q.n === n)) {
    const meta = INDEX.find(m => {
      const [a, b] = String(m.range).split(/[-–]/).map(Number);
      return n >= a && n <= b;
    });
    if (!meta) return false;
    activeSection = meta.section;
    await ensureSection(meta.section);
    rebuildAll();
  }
  const q = ALL.find(x => x.n === n);
  if (!q) return false;
  activeSection = q.sectionId;
  showView("theory");
  renderTheory(n);
  return true;
}
document.addEventListener("click", e => {
  const a = e.target.closest("[data-goto]");
  if (a) { e.preventDefault(); goToQuestion(+a.dataset.goto); }
});
const jumpInput = document.getElementById("jump");
function doJump() {
  const n = parseInt(jumpInput.value, 10);
  if (!n || n < 1 || n > TOTAL || !goToQuestion(n)) {
    jumpInput.style.borderColor = "#e05c5c";
    setTimeout(() => jumpInput.style.borderColor = "", 1200);
  }
  jumpInput.blur();
}
document.getElementById("jumpBtn").onclick = doJump;
jumpInput.addEventListener("keydown", e => { if (e.key === "Enter") doJump(); });
document.getElementById("printBtn").onclick = () => window.print();

/* ---------- прогресс ---------- */
function updateProgress() {
  const done = [...known].length;
  const pct = TOTAL ? Math.round(done / TOTAL * 100) : 0;
  document.getElementById("pct").textContent = pct + "%  (" + done + "/" + TOTAL + ")";
  document.getElementById("barFill").style.width = pct + "%";
  document.getElementById("miniStats").innerHTML = INDEX.map(m => {
    const d = [...known].filter(k => k.startsWith(m.section + "-")).length;
    return '<div class="sec-mini"><span>' + m.roman + '</span><span>' + d + "/" + (m.count || 0) + "</span></div>";
  }).join("");
  const hardN = Object.keys(repeats).length;
  const hc = document.getElementById("hardCount");
  hc.textContent = hardN;
  hc.classList.toggle("hidden", hardN === 0);
}

/* ---------- карточки ---------- */
let deck = [], idx = 0, flipped = false;
function buildDeck() {
  const onlyUnknown = document.getElementById("onlyUnknown").checked;
  deck = ALL.filter(q => !onlyUnknown || !known.has(q.sectionId + "-" + q.n));
  idx = 0;
}
document.getElementById("onlyUnknown").onchange = () => { buildDeck(); renderCard(); };

function shortAnswer(q) {
  const first = q.blocks.find(b => b.html);
  let text = first ? first.html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : "";
  if (text.length > 260) {
    const cut = text.slice(0, 260);
    const dot = cut.lastIndexOf(". ");
    text = dot > 110 ? cut.slice(0, dot + 1) : cut + "…";
  }
  return text || q.q;
}

function renderCard() {
  const card = document.getElementById("card");
  card.classList.remove("flipped"); flipped = false;
  const shortEl = document.getElementById("cardShort");
  const fullEl = document.getElementById("cardFull");
  const fullBtn = document.getElementById("fullBtn");

  if (!deck.length) {
    document.getElementById("cardsCounter").textContent = "Все карточки отмечены как выученные 🎉";
    document.getElementById("cardSection").textContent = "";
    document.getElementById("cardQuestion").textContent = "Нечего повторять";
    shortEl.textContent = ""; fullEl.innerHTML = ""; fullEl.classList.add("hidden");
    return;
  }
  const q = deck[idx];
  document.getElementById("cardsCounter").textContent = "Карточка " + (idx + 1) + " из " + deck.length;
  document.getElementById("cardSection").textContent = "Раздел " + q.roman + " · вопрос " + q.n;
  document.getElementById("cardQuestion").textContent = q.q;
  shortEl.textContent = shortAnswer(q);

  fullEl.innerHTML = q.blocks.map(b => (b.h ? "<h4>" + esc(b.h) + "</h4>" : "") + b.html).join("") +
    (q.remember.length ? '<div class="remember"><h4>Запомнить для зачёта</h4><ul>' +
      q.remember.map(r => "<li>" + inline(r) + "</li>").join("") + "</ul></div>" : "") +
    (q.src ? '<div class="src">Источник: ' + esc(q.src) + "</div>" : "");
  fullEl.classList.add("hidden");
  fullBtn.textContent = "Показать весь ответ";
}

function flip() { flipped = !flipped; document.getElementById("card").classList.toggle("flipped", flipped); }
function nextCard() { if (!deck.length) return; idx = (idx + 1) % deck.length; renderCard(); }
function prevCard() { if (!deck.length) return; idx = (idx - 1 + deck.length) % deck.length; renderCard(); }

document.getElementById("card").onclick = e => { if (!e.target.closest("button")) flip(); };
document.getElementById("flipBtn").onclick = flip;
document.getElementById("fullBtn").onclick = e => {
  e.stopPropagation();
  const fullEl = document.getElementById("cardFull");
  const shown = !fullEl.classList.toggle("hidden");
  document.getElementById("fullBtn").textContent = shown ? "Скрыть полный ответ" : "Показать весь ответ";
};
document.getElementById("knowBtn").onclick = () => {
  if (!deck.length) return;
  const q = deck[idx];
  known.add(q.sectionId + "-" + q.n);
  store.set("oh_known", [...known]);
  nextCard(); updateProgress();
};
document.getElementById("repeatBtn").onclick = () => {
  if (!deck.length) return;
  const q = deck[idx], key = q.sectionId + "-" + q.n;
  repeats[key] = (repeats[key] || 0) + 1;
  store.set("oh_repeats", repeats);
  nextCard(); updateProgress();
};
document.addEventListener("keydown", e => {
  if (view !== "cards" || e.target.tagName === "INPUT") return;
  if (e.key === "1") document.getElementById("knowBtn").click();
  if (e.key === "2") document.getElementById("repeatBtn").click();
  if (e.key === " ") { e.preventDefault(); flip(); }
  if (e.key === "ArrowRight") nextCard();
  if (e.key === "ArrowLeft") prevCard();
});

/* ---------- трудные ---------- */
function renderHard() {
  const box = document.getElementById("hardList");
  const items = Object.entries(repeats)
    .map(([key, cnt]) => {
      const n = +key.split("-")[1];
      const q = ALL.find(x => x.n === n);
      return q ? { q, cnt } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.cnt - a.cnt);

  box.innerHTML = items.length
    ? items.map(({ q, cnt }) =>
      '<div class="hard-item"><span class="cnt">×' + cnt + '</span><div>' +
      '<a href="#" data-goto="' + q.n + '">Вопрос ' + q.n + ". " + esc(q.q) + "</a>" +
      "<small>Раздел " + q.roman + " · " + esc(q.sectionTitle) + "</small></div></div>").join("")
    : '<p class="hint">Пока пусто. Пройдите блиц-карточки — вопросы, где вы нажимаете «Повторить», появятся здесь.</p>';

  if (marks.size) {
    const marked = [...marks].map(k => ALL.find(q => (q.sectionId + "-" + q.n) === k)).filter(Boolean);
    if (marked.length) {
      box.innerHTML += '<h3 class="view-title" style="margin-top:28px">Закладки</h3>' +
        marked.map(q => '<div class="hard-item"><span class="cnt">★</span><div>' +
          '<a href="#" data-goto="' + q.n + '">Вопрос ' + q.n + ". " + esc(q.q) + "</a>" +
          "<small>Раздел " + q.roman + " · " + esc(q.sectionTitle) + "</small></div></div>").join("");
    }
  }
}

/* ---------- схемы ---------- */
let schemes = [];
let drawings = [];
let drawingsLoaded = null;
function loadDrawings() {
  if (!drawingsLoaded) {
    drawingsLoaded = fetch("data/drawings.json").then(r => r.ok ? r.json() : []).catch(() => []);
  }
  return drawingsLoaded;
}
let summariesLoaded = null;
function loadSummaries() {
  if (!summariesLoaded) {
    summariesLoaded = fetch("data/summaries.json").then(r => r.ok ? r.json() : []).catch(() => []);
  }
  return summariesLoaded;
}
async function loadSchemes() {
  if (schemes.length) return schemes;
  try {
    const r = await fetch("data/schemes.json");
    if (r.ok) schemes = await r.json();
  } catch (e) {}
  return schemes;
}
let schemeFilter = "all";
let schemeExam = false;

const ACCENTS = ["blue", "teal", "amber", "violet", "green", "rose"];
const ICONS = { tree: "🧭", flow: "⚙️", timeline: "⏱️", matrix: "📊", compare: "⚖️" };

function buildSchemeTabs() {
  const tabs = document.getElementById("schemeTabs");
  tabs.innerHTML = "";
  const mk = (label, val) => {
    const b = document.createElement("button");
    b.className = "stab" + (schemeFilter === val ? " active" : "");
    b.textContent = label;
    b.onclick = () => { schemeFilter = val; renderSchemes(); };
    tabs.appendChild(b);
  };
  mk("Все", "all");
  INDEX.forEach(m => mk(m.roman, m.section));
}

function inSchemeRange(q) {
  if (schemeFilter === "all") return true;
  const m = INDEX.find(x => x.section === schemeFilter);
  if (!m) return true;
  const [a, b] = String(m.range).split(/[-–]/).map(Number);
  return q >= a && q <= b;
}

/* --- обёртки для подписей и раскрывающихся деталей --- */
const L = t => '<span class="lbl">' + inline(t) + "</span>";
const nodeWrap = (title, detail) =>
  '<div class="nodewrap"><button class="js-toggle">' + L(title) + "</button>" +
  (detail ? '<div class="dfull">' + inline(detail) + "</div>" : "") + "</div>";

/* --- дерево (SVG с блоками и стрелками) --- */
function wrapLines(text, maxW, fs) {
  const plain = String(text).replace(/\*\*/g, "").replace(/[*`]/g, "");
  const maxChars = Math.max(8, Math.floor(maxW / (fs * 0.54)));
  const words = plain.split(/\s+/);
  const lines = [];
  let cur = "";
  words.forEach(w => {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= maxChars) cur += " " + w;
    else { lines.push(cur); cur = w; }
  });
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

function vizTree(sch) {
  const COLW = 252, GAP = 16, PAD = 12, ROOT_H = 46, STEM = 30, HEAD = 36, LH = 17, IGAP = 10;
  const FS = 12.5, FS_HEAD = 12;

  const branches = (sch.branches || []).map(br => ({
    title: br.title,
    items: (br.items || []).map(it => {
      const lines = wrapLines(it.t, COLW - 52, FS);
      return { t: it.t, d: it.d || "", lines };
    })
  }));

  const heights = branches.map(b => HEAD + 12 + b.items.reduce((a, it) => a + it.lines.length * LH + IGAP, 0));
  const cardH = Math.max.apply(null, heights);
  const n = Math.max(1, branches.length);
  const innerW = n * COLW + (n - 1) * GAP;
  const W = Math.max(760, innerW + PAD * 2);
  const startX = (W - innerW) / 2;
  const H = ROOT_H + STEM + cardH + 18;

  const rootW = 260;
  let svg = '<svg class="viz-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(sch.title) + '">';
  svg += '<defs><marker id="arr-' + sch.id + '" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">' +
         '<path d="M0,0 L7,3 L0,6 z" fill="currentColor" opacity=".45"/></marker></defs>';

  // корень
  svg += '<rect class="tr-root" x="' + (W / 2 - rootW / 2) + '" y="4" width="' + rootW + '" height="' + ROOT_H + '" rx="12"/>';
  svg += '<text class="tr-root-t lbl" x="' + (W / 2) + '" y="' + (4 + ROOT_H / 2 + 5) + '" text-anchor="middle">' + esc(sch.root) + "</text>";

  // шина
  const busY = ROOT_H + 4 + STEM / 2;
  const centers = branches.map((b, i) => startX + i * (COLW + GAP) + COLW / 2);
  svg += '<path class="tr-line" d="M' + (W / 2) + ',' + (ROOT_H + 4) + ' V' + busY + '"/>';
  if (centers.length > 1) svg += '<path class="tr-line" d="M' + centers[0] + "," + busY + " H" + centers[centers.length - 1] + '"/>';
  centers.forEach(cx => {
    svg += '<path class="tr-line arrow" d="M' + cx + "," + busY + " V" + (busY + STEM / 2) + '" marker-end="url(#arr-' + sch.id + ')"/>';
  });

  // ветки
  branches.forEach((b, i) => {
    const x = startX + i * (COLW + GAP);
    const y = ROOT_H + 4 + STEM;
    const acc = ACCENTS[i % ACCENTS.length];
    svg += '<g class="vt-g accent-' + acc + '">';
    svg += '<rect class="tr-card" x="' + x + '" y="' + y + '" width="' + COLW + '" height="' + cardH + '" rx="12"/>';
    svg += '<path class="tr-head" d="M' + x + "," + (y + 12) + ' a12,12 0 0 1 12,-12 h' + (COLW - 24) +
           ' a12,12 0 0 1 12,12 v' + (HEAD - 12) + " h" + (-COLW) + ' z"/>';
    svg += '<text class="tr-head-t lbl" x="' + (x + 13) + '" y="' + (y + 23) + '">' + esc(b.title) + "</text>";

    let iy = y + HEAD + 14;
    b.items.forEach(it => {
      const grp = 'vt-node';
      svg += '<g class="' + grp + '" data-title="' + esc(it.t).replace(/"/g, "&quot;") +
             '" data-detail="' + esc(it.d).replace(/"/g, "&quot;") + '">';
      svg += '<rect class="tr-hit" x="' + (x + 6) + '" y="' + (iy - 12) + '" width="' + (COLW - 12) +
             '" height="' + (it.lines.length * LH + 6) + '" rx="7"/>';
      svg += '<circle class="tr-dot" cx="' + (x + 18) + '" cy="' + (iy - 2) + '" r="3.4"/>';
      it.lines.forEach((ln, li) => {
        svg += '<text class="tr-item lbl" x="' + (x + 30) + '" y="' + (iy + li * LH) + '">' + esc(ln) + "</text>";
      });
      svg += "</g>";
      iy += it.lines.length * LH + IGAP;
    });
    svg += "</g>";
  });

  svg += "</svg>";
  return '<div class="viz-svg-wrap">' + svg + '</div><div class="svg-detail" hidden></div>';
}

/* --- поток шагов --- */
function vizFlow(sch) {
  return '<ol class="vf">' + (sch.steps || []).map((st, i) =>
    '<li class="vf-step accent-' + ACCENTS[i % ACCENTS.length] + '">' +
      '<span class="vf-num">' + (i + 1) + "</span>" +
      '<div class="vf-card">' + nodeWrap(st.t, st.d) + "</div></li>").join("") + "</ol>";
}

/* --- таймлайн --- */
function vizTimeline(sch) {
  return '<div class="vtl">' + (sch.stages || []).map((st, i) =>
    '<div class="vtl-item accent-' + ACCENTS[i % ACCENTS.length] + '">' +
      (st.time ? '<div class="vtl-time">' + L(st.time) + "</div>" : "") +
      '<span class="vtl-dot">' + (i + 1) + "</span>" +
      '<div class="vtl-card">' + nodeWrap(st.t, st.d) + "</div></div>").join("") + "</div>";
}

/* --- матрица --- */
function vizMatrix(sch) {
  return '<div class="viz-table-wrap"><table class="viz-table"><thead><tr>' +
    sch.head.map(h => "<th>" + inline(h) + "</th>").join("") + "</tr></thead><tbody>" +
    sch.rows.map(r => "<tr>" + r.map((c, ci) => "<td" + (ci === 0 ? ' class="row-head"' : "") + ">" + L(c) + "</td>").join("") + "</tr>").join("") +
    "</tbody></table></div>";
}

/* --- сравнение --- */
function vizCompare(sch) {
  return '<div class="vc">' + sch.cols.map((c, i) =>
    '<div class="vc-col accent-' + ACCENTS[i % ACCENTS.length] + '">' +
      '<div class="vc-head">' + L(c.title) + "</div>" +
      '<ul class="vc-list">' + c.items.map(x => "<li>" + L(x) + "</li>").join("") + "</ul></div>").join("") + "</div>";
}

function renderSchemeBody(sch) {
  if (sch.type === "draw") return '<div class="viz-draw">' + sch.svg + "</div>";
  if (sch.type === "tree") return vizTree(sch);
  if (sch.type === "flow") return vizFlow(sch);
  if (sch.type === "timeline") return vizTimeline(sch);
  if (sch.type === "matrix") return vizMatrix(sch);
  if (sch.type === "compare") return vizCompare(sch);
  return '<p class="hint">Схема в новом формате — обновите страницу (Ctrl+Shift+R).</p>';
}

async function renderSchemes() {
  const box = document.getElementById("schemesList");
  await loadSchemes();
  buildSchemeTabs();
  if (!schemes.length) { box.innerHTML = '<p class="hint">Схемы пока не добавлены.</p>'; return; }

  const draws = (await loadDrawings()).filter(d => inSchemeRange(d.q)).sort((a, b) => a.q - b.q);
  const list = schemes.filter(s => inSchemeRange(s.q));
  const covered = [...new Set(schemes.map(s => s.q).concat(draws.map(d => d.q)))];

  const allItems = draws.concat(list);
  const toolbar = '<div class="scheme-toolbar">' +
    '<label class="switch"><input type="checkbox" id="examMode"' + (schemeExam ? " checked" : "") + '> режим самопроверки</label>' +
    '<span class="hint-inline">Иллюстраций и схем: ' + allItems.length + " (вопросов " + covered.length + " из " + TOTAL +
    ")</span></div>";

  const cards = allItems.map(sch =>
    '<section class="sch accent-' + ACCENTS[allItems.indexOf(sch) % ACCENTS.length] + (schemeExam ? " masked" : "") + '" id="scheme-' + sch.id + '">' +
      '<div class="sch-head">' +
        '<span class="sch-icon">' + (sch.icon || ICONS[sch.type] || "📌") + "</span>" +
        '<div class="sch-titles">' +
          '<button class="badge badge-link" data-goto="' + sch.q + '">' + sch.questions + "</button>" +
          "<h3>" + L(sch.title) + "</h3>" +
        "</div>" +
      "</div>" +
      (sch.lead ? '<p class="sch-lead">' + inline(sch.lead) + "</p>" : "") +
      '<div class="sch-viz">' + renderSchemeBody(sch) + "</div>" +
      (sch.note ? '<div class="sch-note"><span class="sch-note-ic">💡</span><span>' + inline(sch.note) + "</span></div>" : "") +
      '<div class="sch-actions">' +
        '<button class="btn small" data-act="mask">Скрыть подписи</button>' +
        '<button class="btn small" data-act="unmask">Показать всё</button>' +
      "</div>" +
    "</section>").join("");

  // ВАЖНО: собираем HTML один раз и присваиваем целиком —
  // иначе innerHTML += пересоздаёт узлы и сбрасывает обработчики
  box.innerHTML = toolbar + cards;

  // ---- единый обработчик ----
  box.onclick = e => {
    const act = e.target.closest("[data-act]");
    if (act) {
      const sec = act.closest(".sch");
      sec.classList.toggle("masked", act.dataset.act === "mask");
      if (act.dataset.act === "unmask") sec.querySelectorAll(".lbl.revealed").forEach(l => l.classList.remove("revealed"));
      return;
    }
    const grid = e.target.closest(".sum-grid");
    if (grid && e.target.closest(".lbl")) {
      if (grid.classList.contains("masked")) e.target.closest(".lbl").classList.add("revealed");
      return;
    }
    const sec = e.target.closest(".sch");
    if (!sec) return;
    if (sec.classList.contains("masked")) {
      const l = e.target.closest(".lbl");
      if (l) { l.classList.add("revealed"); return; }
    }
    const vt = e.target.closest(".vt-node");
    if (vt) {
      const panel = vt.closest(".sch").querySelector(".svg-detail");
      if (panel) {
        const title = vt.dataset.title || "";
        const det = vt.dataset.detail || "";
        if (det) {
          panel.hidden = false;
          panel.innerHTML = '<b>' + inline(title) + "</b>" + (det ? " — " + inline(det) : "");
        } else {
          panel.hidden = true;
        }
      }
      return;
    }
    const toggle = e.target.closest(".js-toggle");
    if (toggle) {
      const wrap = toggle.closest(".nodewrap");
      if (wrap && wrap.querySelector(".dfull")) wrap.classList.toggle("open");
    }
  };

  const em = document.getElementById("examMode");
  if (em) em.onchange = () => { schemeExam = em.checked; renderSchemes(); };
}

/* ---------- выжимки ---------- */
let sumFilter = "all";
let sumExam = false;

function buildSumTabs() {
  const tabs = document.getElementById("sumTabs");
  if (!tabs) return;
  tabs.innerHTML = "";
  const mk = (label, val) => {
    const b = document.createElement("button");
    b.className = "stab" + (sumFilter === val ? " active" : "");
    b.textContent = label;
    b.onclick = () => { sumFilter = val; renderSummaries(); };
    tabs.appendChild(b);
  };
  mk("Все", "all");
  INDEX.forEach(m => mk(m.roman, m.section));
}

function inSumRange(q) {
  if (sumFilter === "all") return true;
  const m = INDEX.find(x => x.section === sumFilter);
  if (!m) return true;
  const [a, b] = String(m.range).split(/[-–]/).map(Number);
  return q >= a && q <= b;
}

async function renderSummaries() {
  const box = document.getElementById("sumList");
  if (!box) return;
  const sums = await loadSummaries();
  buildSumTabs();
  if (!sums.length) { box.innerHTML = '<p class="hint">Выжимки пока не добавлены.</p>'; return; }

  const list = sums.filter(x => inSumRange(x.q));
  const toolbar = '<div class="scheme-toolbar">' +
    '<label class="switch"><input type="checkbox" id="sumExam"' + (sumExam ? " checked" : "") + '> режим самопроверки</label>' +
    '<span class="hint-inline">' + list.length + " карточек · 7 ключевых пунктов на вопрос" +
    (sumExam ? " · нажмите карточку, чтобы открыть" : "") + "</span></div>";

  const cards = list.map(x =>
    '<article class="sum-card' + (sumExam ? " masked" : "") + '">' +
      '<div class="sum-head">' +
        '<button class="badge badge-link" data-goto="' + x.q + '">Вопрос ' + x.q + "</button>" +
        '<span class="sum-title">' + L(x.title) + "</span>" +
      "</div>" +
      '<ol class="sum-list">' + x.items.map(i => "<li>" + L(i) + "</li>").join("") + "</ol>" +
    "</article>").join("");

  box.innerHTML = toolbar + '<div class="sum-grid">' + cards + "</div>";

  box.onclick = e => {
    const go = e.target.closest("[data-goto]");
    if (go) { goToQuestion(+go.dataset.goto); return; }
    const card = e.target.closest(".sum-card");
    if (card && card.classList.contains("masked")) card.classList.toggle("revealed");
  };

  const em = document.getElementById("sumExam");
  if (em) em.onchange = () => { sumExam = em.checked; renderSummaries(); };
}

/* ---------- поиск ---------- */
const searchEl = document.getElementById("search"), resultsEl = document.getElementById("results");
let searchAllRequested = false;
function plainOf(q) {
  return [q.q, q.remember.join(" "), q.blocks.map(b => b.html.replace(/<[^>]+>/g, " ")).join(" ")].join(" ").toLowerCase();
}
searchEl.oninput = async () => {
  const t = searchEl.value.trim().toLowerCase();
  if (t.length < 2) { resultsEl.classList.remove("open"); return; }

  if (!searchAllRequested) {
    searchAllRequested = true;
    if (loadedCount() < INDEX.length) {
      resultsEl.innerHTML = '<div class="r">Загружаю остальные разделы…</div>';
      resultsEl.classList.add("open");
      await ensureAll();
    }
  }

  const hits = ALL.filter(q => plainOf(q).includes(t)).slice(0, 14);
  resultsEl.innerHTML = hits.length
    ? hits.map(q => '<div class="r" data-n="' + q.n + '"><b>Вопрос ' + q.n + ".</b> " + hl(q.q, t) +
        "<span>Раздел " + q.roman + " · " + esc(q.sectionTitle) + "</span></div>").join("")
    : '<div class="r">Ничего не найдено</div>';
  resultsEl.classList.add("open");
  resultsEl.querySelectorAll(".r[data-n]").forEach(r => r.onclick = () => {
    goToQuestion(+r.dataset.n);
    resultsEl.classList.remove("open");
    searchEl.value = "";
  });
};
function hl(text, t) {
  const i = text.toLowerCase().indexOf(t);
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + t.length)) + "</mark>" + esc(text.slice(i + t.length));
}
document.addEventListener("click", e => { if (!e.target.closest(".search-wrap")) resultsEl.classList.remove("open"); });

/* ---------- deep link #q46 ---------- */
function handleHash() {
  const m = location.hash.match(/^#q(\d+)$/);
  if (m) goToQuestion(+m[1]);
}
window.addEventListener("hashchange", handleHash);

/* ---------- PWA ---------- */
if (navigator.serviceWorker && navigator.serviceWorker.register) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

/* ---------- служебное ---------- */
function toast(msg) {
  const t = document.createElement("div");
  t.textContent = msg;
  t.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:var(--accent);color:#fff;padding:10px 18px;border-radius:12px;font-size:14px;z-index:99;box-shadow:0 8px 24px rgba(0,0,0,.25);transition:opacity .4s";
  document.body.appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; setTimeout(() => t.remove(), 500); }, 4500);
}

async function loadExtras() {
  try {
    const [tw, src] = await Promise.all([
      fetch("data/twins.json").then(r => r.ok ? r.json() : {}).catch(() => ({})),
      fetch("data/sources.json").then(r => r.ok ? r.json() : []).catch(() => []),
    ]);
    twins = tw || {};
    if (src && src.length) document.getElementById("sourcesList").innerHTML = src.map(x => "<li>" + esc(x) + "</li>").join("");
  } catch (e) {}
}

function prefetchRest() {
  const conn = navigator.connection;
  if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ""))) return;   // не грузим всё на медленной сети
  const rest = INDEX.filter(m => m.section !== activeSection);
  const step = i => {
    if (i >= rest.length) return;
    ensureSection(rest[i].section).then(() => { updateProgress(); setTimeout(() => step(i + 1), 120); });
  };
  const idle = window.requestIdleCallback || (cb => setTimeout(cb, 400));
  setTimeout(() => idle(() => step(0)), 1500);   // первый экран рисуем раньше, остальное — потом
}

/* ---------- старт ---------- */
(async function init() {
  try {
    await loadIndex();
  } catch (e) {
    document.getElementById("loading").textContent = "Не удалось загрузить индекс разделов (data/index.json).";
    return;
  }
  buildTabs();
  await ensureSection(activeSection);

  const s = SECTIONS.find(x => x.id === activeSection);
  if (!s || !s.qs.length) {
    document.getElementById("loading").innerHTML =
      "Не удалось загрузить материалы разделов.<br><br>" +
      "<b>Если сайт на GitHub Pages:</b> добавьте в корень репозитория пустой файл <code>.nojekyll</code> — " +
      "иначе GitHub превращает <code>.md</code> в <code>.html</code> и ответы не загружаются.<br>" +
      "Add file → Create new file → имя <code>.nojekyll</code> → Commit changes.";
    return;
  }

  document.getElementById("loading").classList.add("hidden");
  document.getElementById("view-theory").classList.remove("hidden");
  renderTheory();
  updateProgress();
  handleHash();
  const ver = document.getElementById("appver");
  if (ver) ver.textContent = "сборка " + APP_VERSION;
  loadExtras().then(() => { if (view === "theory") renderTheory(); });
  prefetchRest();
})();
