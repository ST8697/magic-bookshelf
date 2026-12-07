/* 魔法書櫃：畫面與動畫 */
const $ = s => document.querySelector(s);
const wait = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const SHELVES = 4, GAP = 2, BOOKEND_W = 16;
let layoutIndex = {};   // 書 id → 第幾座書櫃
let caseCount = 0;
let busy = false;

/* ---------- 音效（預設關閉） ---------- */
let soundOn = false, actx = null;
try { soundOn = localStorage.getItem('mb-sound') === '1'; } catch (e) { }
function sfx(kind) {
  if (!soundOn) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    if (kind === 'chime') {
      [880, 1320, 1760].forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t + i * .07); g.gain.linearRampToValueAtTime(.12, t + i * .07 + .02);
        g.gain.exponentialRampToValueAtTime(.001, t + i * .07 + .8);
        o.connect(g).connect(actx.destination); o.start(t + i * .07); o.stop(t + i * .07 + .9);
      });
      return;
    }
    const dur = kind === 'page' ? .28 : .42;
    const buf = actx.createBuffer(1, actx.sampleRate * dur, actx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = actx.createBufferSource(); src.buffer = buf;
    const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = .8;
    f.frequency.setValueAtTime(kind === 'page' ? 2500 : 600, t);
    f.frequency.exponentialRampToValueAtTime(kind === 'page' ? 5000 : 1800, t + dur);
    const g = actx.createGain(); g.gain.setValueAtTime(kind === 'page' ? .25 : .35, t);
    g.gain.exponentialRampToValueAtTime(.001, t + dur);
    src.connect(f).connect(g).connect(actx.destination); src.start(t);
  } catch (e) { }
}

/* ---------- 小工具 ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}
// 真實書本：高約 21cm、厚 1.5～4cm → 書脊寬度約為高度的 1/9～1/5
// 書名一欄放不下、會折成兩欄的書，書脊加寬到放得下兩欄
function spineW(b) {
  const t = Math.min(1, Math.max(0, ((b.pages || 300) - 100) / 600));
  const base = Math.round(currentShelfH * (0.13 + t * 0.09));
  const pad = 34 + (b.status === 'read' && !b.review ? 10 : 0);
  const perCol = Math.max(1, Math.floor((spineH(b) - pad) / 12.4));
  return shortTitle(b.title).length > perCol ? Math.max(base, 36) : base;
}
function spineH(b) {
  return Math.min(currentShelfH - 8, Math.round(currentShelfH * (.82 + (hashStr(b.id) % 14) / 100)));
}
let currentShelfH = 150;
function shortTitle(t) { return String(t).split(/[：:（(]/)[0].trim() || t; }
function spineEl(id) { return document.querySelector(`.spine[data-id="${id}"]`); }

function initMotes() {
  const box = $('#motes');
  for (let i = 0; i < 16; i++) {
    const m = document.createElement('span'); m.className = 'mote';
    m.style.left = Math.random() * 100 + '%';
    m.style.top = 55 + Math.random() * 45 + '%';
    m.style.setProperty('--dx', (Math.random() * 80 - 40) + 'px');
    m.style.animationDuration = 9 + Math.random() * 9 + 's';
    m.style.animationDelay = -Math.random() * 15 + 's';
    const s = 2 + Math.random() * 3; m.style.width = m.style.height = s + 'px';
    box.appendChild(m);
  }
}

/* ---------- 書櫃排版 ---------- */
function shelfHeight() {
  const top = $('.topbar').offsetHeight + ($('#searchPanel').classList.contains('hidden') ? 0 : $('#searchPanel').offsetHeight);
  const avail = window.innerHeight - top - 34 - 44 - 36;
  return Math.max(120, Math.min(200, Math.floor(avail / SHELVES) - 14));
}

function computeLayout() {
  const caseW = Math.min(window.innerWidth - 32, 400);
  const shelfW = caseW - 24 - 12 - 4;
  const books = Store.active();
  const cases = [];

  function packer(kind, label, alwaysNumber) {
    let n = 0, c, s;
    const newCase = () => {
      n++;
      c = { kind, name: label + (alwaysNumber || n > 1 ? ' · ' + (ROMAN[n] || n) : ''), shelves: [] };
      cases.push(c); s = null; newShelf();
    };
    const newShelf = () => {
      if (c.shelves.length >= SHELVES) return newCase();
      s = { items: [], used: 0 }; c.shelves.push(s);
    };
    newCase();
    return {
      room: w => s.used + w <= shelfW,
      put(item, w) {
        if (s.used + w > shelfW && s.items.length) newShelf();
        item.caseIdx = cases.length - 1; s.items.push(item); s.used += w + GAP;
      },
      breakShelf() { if (s.items.length) newShelf(); }
    };
  }

  // 待讀之櫃：依加入時間，最新的在右邊
  const want = books.filter(b => b.status === 'want').sort((a, b) => a.addedAt - b.addedAt);
  const pw = packer('want', '待讀之櫃', false);
  want.forEach(b => pw.put({ type: 'book', book: b, w: spineW(b) }, spineW(b)));

  // 藏書之櫃：依類別，一層一類；類別內依讀完日期，最新的在右邊
  const read = books.filter(b => b.status === 'read');
  const cats = [...CATEGORIES.filter(c => c !== '未分類'),
    ...new Set(read.map(b => b.category).filter(c => !CATEGORIES.includes(c))), '未分類'];
  const pr = packer('read', '藏書之櫃', true);
  const key = b => (b.finishDate || '') + String(b.addedAt).padStart(15, '0');
  cats.forEach(cat => {
    const list = read.filter(b => (b.category || '未分類') === cat).sort((a, b) => key(a) < key(b) ? -1 : 1);
    if (!list.length) return;
    if (!pr.room(BOOKEND_W + GAP + spineW(list[0]))) pr.breakShelf();
    pr.put({ type: 'end', cat }, BOOKEND_W);
    list.forEach(b => pr.put({ type: 'book', book: b, w: spineW(b) }, spineW(b)));
  });
  return cases;
}

function renderAll(ghostId) {
  const sh = shelfHeight();
  currentShelfH = sh;
  document.documentElement.style.setProperty('--shelf-h', sh + 'px');
  const cases = computeLayout();
  layoutIndex = {};
  const root = $('#cases');
  const keepScroll = root.scrollLeft;
  root.innerHTML = cases.map((c, ci) => {
    const shelves = [];
    for (let i = 0; i < SHELVES; i++) {
      const s = c.shelves[i];
      let inner = '';
      if (s) inner = s.items.map(it => {
        if (it.type === 'end') return `<div class="bookend" title="${esc(it.cat)}"><span>${esc(it.cat.replace('／', ''))}</span></div>`;
        const b = it.book; layoutIndex[b.id] = ci;
        const h = spineH(b);
        const quill = b.status === 'read' && !b.review;
        return `<div class="spine ${b.status === 'want' ? 'want' : ''} ${quill ? 'has-quill' : ''} ${b.id === ghostId ? 'ghost' : ''}"
          data-id="${b.id}" title="${esc(b.title)}" style="--c:${b.color};width:${it.w}px;height:${h}px">
          <span class="t">${esc(shortTitle(b.title))}</span>${quill ? '<span class="quill">🪶</span>' : ''}</div>`;
      }).join('');
      if (i === 0 && (!s || !s.items.length)) inner = `<p class="empty-shelf">${c.kind === 'want' ? '還沒有想讀的書，按右上角 ＋ 召喚一本吧' : '讀完的書會飛到這裡'}</p>`;
      shelves.push(`<div class="shelf">${inner}</div>`);
    }
    return `<section class="case-wrap" data-case="${ci}"><div class="nameplate">${esc(c.name)}</div><div class="bookcase">${shelves.join('')}</div></section>`;
  }).join('');
  caseCount = cases.length;
  root.scrollLeft = keepScroll;
  updateDots();
  applySearch(true);
}

function currentCase() { const r = $('#cases'); return Math.round(r.scrollLeft / Math.max(1, r.clientWidth)); }
function updateDots() {
  const cur = currentCase();
  $('#caseDots').innerHTML = Array.from({ length: caseCount }, (_, i) => `<i class="${i === cur ? 'on' : ''}"></i>`).join('');
}
async function goCase(i, smooth = true) {
  const r = $('#cases');
  if (currentCase() === i) return;
  r.scrollTo({ left: i * r.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  await wait(smooth ? 500 : 30);
}

/* ---------- 翻開的書 ---------- */
let curId = null, pageIdx = 0, leaves = [], finishing = false;
const PAGE_NAMES = ['封面', '書籍資訊', '評分與感想', '閱讀札記', '書籍設定'];

function starsHtml(r) {
  return `<div class="stars" id="stars">${[1, 2, 3, 4, 5].map(i => {
    const fill = Math.max(0, Math.min(1, r - (i - 1))) * 100;
    return `<span class="star" data-i="${i}">★<b style="width:${fill}%">★</b></span>`;
  }).join('')}</div><div class="rating-num">${r ? r + ' 顆星' : '輕點星星評分（點左半邊是半顆）'}</div>`;
}

function pageHtml(b, i) {
  const folio = `<div class="folio">— ${PAGE_NAMES[i]} —</div>`;
  if (i === 0) {
    return `<div class="leaf-face cover" style="--c:${b.color}">
      ${b.cover ? `<img src="${esc(b.cover)}" alt="" onerror="this.remove()">` : ''}
      <div class="frame"></div><div class="sigil">✦</div>
      <div class="ctitle">${esc(b.title)}</div><div class="cauthor">${esc(b.author)}</div></div>`;
  }
  if (i === 1) {
    const meta = [b.publisher, b.pages ? b.pages + ' 頁' : '', b.category].filter(Boolean).join(' · ');
    return `<div class="leaf-face page"><h2>${esc(b.title)}</h2><p class="by">${esc(b.author)}</p>
      <p class="meta">${esc(meta)}</p><div class="ornament">✦ ✦ ✦</div>
      <div class="desc">${esc(b.description || '這本書還沒有簡介，可以到「書籍設定」補上。')}</div>${folio}</div>`;
  }
  if (i === 2) {
    if (b.status === 'want') {
      return `<div class="leaf-face page"><h3>閱讀狀態</h3>
        <p class="desc">這本書正在待讀之櫃裡發著微光，等著你翻開它。</p>
        <div class="ornament">✦</div>
        <div class="btn-row"><button class="seal-btn" data-act="finish">✦ 我讀完了</button></div>${folio}</div>`;
    }
    return `<div class="leaf-face page"><h3>推薦星數</h3>${starsHtml(b.rating)}
      <h3>讀後感想</h3><textarea data-field="review" placeholder="寫下這本書帶給你的魔法…">${esc(b.review)}</textarea>
      <div class="btn-row"><button class="seal-btn" data-act="save">🪶 封存感想</button>
      ${finishing ? '<button class="ghost-btn" data-act="later">之後再寫</button>' : ''}</div>${folio}</div>`;
  }
  if (i === 3) {
    return `<div class="leaf-face page"><h3>閱讀札記</h3>
      <div class="row"><div><label>開始閱讀</label><input type="date" data-field="startDate" value="${esc(b.startDate)}"></div>
      <div><label>讀完日期</label><input type="date" data-field="finishDate" value="${esc(b.finishDate)}"></div></div>
      <label>喜歡的句子</label><textarea data-field="quotes" style="min-height:110px" placeholder="摘下書裡閃閃發光的句子…">${esc(b.quotes)}</textarea>
      <label>標籤（用逗號分隔）</label><input data-field="tags" value="${esc(b.tags)}" placeholder="例如：重讀、送朋友">${folio}</div>`;
  }
  return `<div class="leaf-face page"><h3>書籍設定</h3>
    <label>書名</label><input data-field="title" value="${esc(b.title)}">
    <label>作者</label><input data-field="author" value="${esc(b.author)}">
    <div class="row"><div><label>類別</label><select data-field="category">${CATEGORIES.map(c => `<option ${c === b.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    <div><label>書脊顏色</label><input type="color" data-field="color" value="${esc(b.color)}" style="height:38px;padding:2px"></div></div>
    <label>簡介</label><textarea data-field="description" style="min-height:90px">${esc(b.description)}</textarea>
    ${b.isbn ? `<p class="meta" style="margin-top:10px">ISBN ${esc(b.isbn)}</p>` : ''}
    <div class="btn-row">${b.status === 'read' ? '<button class="ghost-btn" data-act="unread">放回待讀之櫃</button>' : ''}
    <button class="ghost-btn danger" data-act="forget">移入遺忘之匣</button></div>${folio}</div>`;
}

function buildLeaves(b) {
  const book = $('#book');
  book.innerHTML = PAGE_NAMES.map((_, i) => `<div class="leaf" style="z-index:${10 - i}">${pageHtml(b, i)}</div>`).join('');
  leaves = [...book.querySelectorAll('.leaf')];
  $('#pageDots').innerHTML = PAGE_NAMES.map(() => '<i></i>').join('');
}

function setPage(p, instant) {
  p = Math.max(0, Math.min(PAGE_NAMES.length - 1, p));
  if (p !== pageIdx && !instant) sfx('page');
  pageIdx = p;
  if (instant) leaves.forEach(l => l.style.transition = 'none');
  leaves.forEach((l, i) => l.classList.toggle('turned', i < p));
  if (instant) { void $('#book').offsetWidth; leaves.forEach(l => l.style.transition = ''); }
  [...$('#pageDots').children].forEach((d, i) => d.classList.toggle('on', i === p));
  $('#pagePrev').disabled = p === 0;
  $('#pageNext').disabled = p === PAGE_NAMES.length - 1;
}

function makeFlyer(b, r) {
  const f = document.createElement('div');
  f.className = 'flyer'; f.style.setProperty('--c', b.color);
  Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  f.innerHTML = `<span class="t">${esc(shortTitle(b.title))}</span>`;
  document.body.appendChild(f);
  return f;
}
const box = (l, t, w, h, sx = 1) => ({ left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px', transform: `scaleX(${sx})` });

async function openBook(id, opts = {}) {
  if (busy) return;
  const b = Store.get(id); if (!b) return;
  const idx = layoutIndex[id];
  if (idx !== undefined) await goCase(idx);
  const sp = spineEl(id); if (!sp) return;
  busy = true; curId = id; finishing = !!opts.finishing;
  sfx('pull');
  sp.classList.add('pulling'); await wait(240);
  const r = sp.getBoundingClientRect();
  sp.classList.remove('pulling'); sp.classList.add('ghost');

  const ov = $('#bookOverlay'), bookEl = $('#book');
  buildLeaves(b); setPage(0, true);
  bookEl.style.opacity = 0;
  ov.classList.remove('hidden');
  ov.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 350 });
  const br = bookEl.getBoundingClientRect();
  const fw = r.width * 1.6, fx = br.left + br.width / 2 - fw / 2;
  const fl = makeFlyer(b, r);
  await fl.animate([box(r.left, r.top, r.width, r.height), { ...box(fx, br.top, fw, br.height), offset: .7 }, box(fx, br.top, fw, br.height, 0)],
    { duration: 640, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).finished;
  fl.remove();
  bookEl.style.opacity = 1;
  await bookEl.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 280, easing: 'ease-out' }).finished;
  busy = false;
  await wait(opts.page === 0 ? 0 : 500);
  if (curId === id) setPage(opts.page ?? 1);
}

async function closeBook() {
  if (busy || !curId) return;
  busy = true;
  const id = curId, b = Store.get(id);
  const ov = $('#bookOverlay'), bookEl = $('#book');
  if (pageIdx > 0) { setPage(0); await wait(520); }
  renderAll(id);
  const idx = layoutIndex[id];
  if (idx !== undefined) await goCase(idx);
  const br = bookEl.getBoundingClientRect();
  await bookEl.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished;
  const sp = spineEl(id);
  if (sp && !b.deletedAt) {
    const r = sp.getBoundingClientRect();
    const fw = r.width * 1.6, fx = br.left + br.width / 2 - fw / 2;
    const fl = makeFlyer(b, { left: fx, top: br.top, width: fw, height: br.height });
    ov.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' });
    sfx('pull');
    await fl.animate([box(fx, br.top, fw, br.height, 0), { ...box(fx, br.top, fw, br.height, 1), offset: .25 }, box(r.left, r.top, r.width, r.height)],
      { duration: 700, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).finished;
    fl.remove(); sp.classList.remove('ghost');
  }
  ov.classList.add('hidden'); ov.getAnimations().forEach(a => a.cancel());
  bookEl.getAnimations().forEach(a => a.cancel());
  curId = null; finishing = false; busy = false;
}

/* 書頁上的互動 */
let saveTimer;
function onFieldInput(e) {
  const el = e.target.closest('[data-field]'); if (!el || !curId) return;
  const f = el.dataset.field;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => Store.update(curId, { [f]: el.value }), e.type === 'change' ? 0 : 400);
}
async function onBookClick(e) {
  const star = e.target.closest('.star');
  if (star && curId) {
    const rc = star.getBoundingClientRect();
    const half = (e.clientX - rc.left) < rc.width / 2;
    const v = +star.dataset.i - (half ? .5 : 0);
    Store.update(curId, { rating: v });
    const holder = star.closest('.leaf-face');
    holder.querySelector('#stars').outerHTML = starsHtml(v);
    holder.querySelector('.rating-num').remove();
    holder.querySelector('#stars').insertAdjacentHTML('afterend', `<div class="rating-num">${v} 顆星</div>`);
    return;
  }
  const act = e.target.closest('[data-act]'); if (!act || !curId) return;
  const b = Store.get(curId);
  switch (act.dataset.act) {
    case 'finish':
      Store.update(curId, { status: 'read', finishDate: b.finishDate || today() });
      finishing = true;
      buildLeaves(Store.get(curId)); setPage(2, true);
      sfx('chime'); toast('恭喜讀完！記下這本書帶給你的魔法吧 ✨');
      break;
    case 'save': {
      const ta = $('#book [data-field="review"]');
      if (ta) Store.update(curId, { review: ta.value });
      sfx('chime'); toast('感想已用羽毛筆封存 🪶');
      if (finishing) { await wait(600); closeBook(); }
      break;
    }
    case 'later': closeBook(); break;
    case 'unread':
      Store.update(curId, { status: 'want' });
      toast('這本書回到待讀之櫃了'); closeBook(); break;
    case 'forget':
      if (!confirm(`把《${b.title}》移入遺忘之匣？30 天內可以救回來。`)) return;
      Store.update(curId, { deletedAt: Date.now() });
      toast('已移入遺忘之匣 🗝️'); closeBook(); renderForgot(); break;
  }
}

/* ---------- 魔法放大鏡 ---------- */
const filters = { star4: false, noreview: false };
function applySearch(silent) {
  const q = ($('#searchInput').value || '').trim().toLowerCase();
  const year = $('#filterYear').value;
  const active = q || year || filters.star4 || filters.noreview;
  const spines = [...document.querySelectorAll('.spine')];
  let first = null, n = 0;
  spines.forEach(sp => {
    sp.classList.remove('dim', 'match');
    if (!active) return;
    const b = Store.get(sp.dataset.id);
    let ok = true;
    if (q) ok = (b.title + ' ' + b.author).toLowerCase().includes(q);
    if (ok && filters.star4) ok = b.status === 'read' && b.rating >= 4;
    if (ok && filters.noreview) ok = b.status === 'read' && !b.review;
    if (ok && year) ok = (b.finishDate || '').startsWith(year);
    sp.classList.add(ok ? 'match' : 'dim');
    if (ok) { n++; first = first || b.id; }
  });
  $('#searchHint').textContent = active ? (n ? `放大鏡找到 ${n} 本書 ✨` : '放大鏡什麼也沒找到…') : '';
  if (!silent && first) goCase(layoutIndex[first]);
}
function fillYears() {
  const ys = [...new Set(Store.active().map(b => (b.finishDate || '').slice(0, 4)).filter(Boolean))].sort().reverse();
  $('#filterYear').innerHTML = '<option value="">所有年份</option>' + ys.map(y => `<option value="${y}">${y} 年讀的</option>`).join('');
}

/* ---------- 召喚新書 ---------- */
let pending = null, scanner = null;

function openAdd(scan) {
  $('#addModal').classList.remove('hidden');
  $('#lookupResult').innerHTML = ''; $('#isbnInput').value = '';
  if (scan) startScan(); else setTimeout(() => $('#isbnInput').focus(), 50);
}
function closeAdd() { stopScan(); $('#addModal').classList.add('hidden'); }

async function doLookup() {
  const out = $('#lookupResult');
  const isbn = normalizeIsbn($('#isbnInput').value);
  if (!isbn) { out.innerHTML = '<p class="spinner">這組 ISBN 看起來不太對，請再檢查一次（10 或 13 碼）。</p>'; return; }
  const dup = Store.active().find(b => b.isbn === isbn);
  if (dup) {
    out.innerHTML = `<div class="result-card"><p>《${esc(dup.title)}》已經在書櫃上了。</p><div class="btn-row"><button class="seal-btn" id="openDup">打開這本書</button></div></div>`;
    $('#openDup').onclick = () => { closeAdd(); openBook(dup.id); };
    return;
  }
  out.innerHTML = '<p class="spinner">🦉 貓頭鷹正在翻找古老的目錄…</p>';
  const info = await Lookup.byIsbn(isbn);
  if (info && info.title) {
    info.color = (await dominantColor(info.cover)) || leatherFor(info.title);
    pending = info;
    out.innerHTML = `<div class="result-card"><div class="rc">
      <div class="mini" style="--c:${info.color};${info.cover ? `background-image:url('${esc(info.cover)}')` : ''}"></div>
      <div><h4>${esc(info.title)}</h4><p>${esc(info.author)}</p><p>${esc(info.publisher)}</p>
      <p class="src">資料來源：${esc(info.source)}</p></div></div>
      <div class="manual"><label>類別</label><select id="pendCat">${CATEGORIES.map(c => `<option ${c === info.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      ${info.description ? '' : `<p class="src" style="margin-top:8px">沒有查到簡介，可以之後在書籍設定補上。<a class="bk-link" href="https://search.books.com.tw/search/query/key/${isbn}" target="_blank" rel="noopener">到博客來看看</a></p>`}
      ${addButtons()}</div>`;
  } else {
    pending = { isbn };
    out.innerHTML = `<div class="result-card manual">
      <p>貓頭鷹找不到這本書的紀錄，請手動填寫。
      <a class="bk-link" href="https://search.books.com.tw/search/query/key/${isbn}" target="_blank" rel="noopener">到博客來查這本書</a></p>
      <label>書名 *</label><input id="mTitle"><label>作者</label><input id="mAuthor">
      <label>類別</label><select id="pendCat">${CATEGORIES.map(c => `<option>${c}</option>`).join('')}</select>
      <label>簡介</label><textarea id="mDesc" rows="3"></textarea>${addButtons()}</div>`;
  }
  pending.isbn = isbn;
}
function addButtons() {
  return `<div class="btn-row"><button class="seal-btn" data-add="want">🕯️ 放入待讀</button>
    <button class="ghost-btn" data-add="read">已讀過，去寫感想</button></div>`;
}
async function addPending(status) {
  if (!pending) return;
  const info = { ...pending, category: $('#pendCat') ? $('#pendCat').value : pending.category };
  if ($('#mTitle')) {
    info.title = $('#mTitle').value.trim();
    if (!info.title) { toast('請先填寫書名'); return; }
    info.author = $('#mAuthor').value.trim(); info.description = $('#mDesc').value.trim();
  }
  const b = newBook(info, status);
  Store.add(b); pending = null; closeAdd(); fillYears();
  renderAll();
  await goCase(layoutIndex[b.id]);
  sfx('chime');
  if (status === 'read') openBook(b.id, { page: 2, finishing: true });
  else {
    toast(`🦉《${shortTitle(b.title)}》已收進待讀之櫃`);
    const sp = spineEl(b.id); if (sp) { sp.classList.add('match'); setTimeout(() => sp.classList.remove('match'), 2200); }
  }
}

function loadZxing() {
  if (window.ZXing) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
    s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
}
async function startScan() {
  $('#scanBox').classList.remove('hidden');
  try {
    await loadZxing();
    const hints = new Map([[ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]]]);
    scanner = new ZXing.BrowserMultiFormatReader(hints);
    await scanner.decodeFromConstraints({ audio: false, video: { facingMode: 'environment' } }, $('#scanVideo'), res => {
      if (!res) return;
      const code = res.getText();
      if (/^97[89]\d{10}$/.test(code) && validIsbn13(code)) {
        stopScan(); $('#isbnInput').value = code; doLookup();
      }
    });
  } catch (e) {
    stopScan();
    $('#lookupResult').innerHTML = '<p class="spinner">無法開啟鏡頭（可能沒有允許相機權限），請改用手動輸入 ISBN。</p>';
  }
}
function stopScan() {
  if (scanner) { try { scanner.reset(); } catch (e) { } scanner = null; }
  $('#scanBox').classList.add('hidden');
}

/* ---------- 抽屜：命運之書、遺忘之匣 ---------- */
function renderForgot() {
  const list = Store.forgotten();
  $('#forgotList').innerHTML = list.length ? list.map(b => {
    const left = Math.max(0, 30 - Math.floor((Date.now() - b.deletedAt) / 864e5));
    return `<div class="forgot"><div>${esc(b.title)}<small>還剩 ${left} 天</small></div><button data-restore="${b.id}">救回</button></div>`;
  }).join('') : '<p class="note">匣子裡空空的。</p>';
}
async function fateBook() {
  const want = Store.active().filter(b => b.status === 'want');
  $('#drawer').classList.add('hidden');
  if (!want.length) { toast('待讀之櫃是空的，先召喚幾本書吧'); return; }
  const b = want[Math.floor(Math.random() * want.length)];
  toast('🎲 命運替你選了一本書…');
  await goCase(layoutIndex[b.id]);
  const sp = spineEl(b.id); if (sp) sp.classList.add('match');
  await wait(900);
  if (sp) sp.classList.remove('match');
  openBook(b.id, { page: 1 });
}

/* ---------- 啟動 ---------- */
function bind() {
  $('#cases').addEventListener('click', e => { const sp = e.target.closest('.spine'); if (sp) openBook(sp.dataset.id); });
  let st; $('#cases').addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(updateDots, 60); });
  $('#bookClose').onclick = closeBook;
  $('#pagePrev').onclick = () => setPage(pageIdx - 1);
  $('#pageNext').onclick = () => setPage(pageIdx + 1);
  const bk = $('#book');
  bk.addEventListener('click', onBookClick);
  bk.addEventListener('input', onFieldInput);
  bk.addEventListener('change', onFieldInput);
  let tx = 0, ty = 0;
  bk.addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  bk.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && !e.target.closest('textarea,input,select')) setPage(pageIdx + (dx < 0 ? 1 : -1));
  });
  $('#bookOverlay').addEventListener('click', e => { if (e.target.id === 'bookOverlay') closeBook(); });
  document.addEventListener('keydown', e => {
    if (!curId || e.target.closest('textarea,input,select')) return;
    if (e.key === 'Escape') closeBook();
    if (e.key === 'ArrowRight') setPage(pageIdx + 1);
    if (e.key === 'ArrowLeft') setPage(pageIdx - 1);
  });

  $('#btnAdd').onclick = () => openAdd(false);
  $('#btnScan').onclick = () => scanner ? stopScan() : startScan();
  $('#btnLookup').onclick = doLookup;
  $('#isbnInput').addEventListener('keydown', e => { if (e.key === 'Enter') doLookup(); });
  $('#lookupResult').addEventListener('click', e => { const a = e.target.closest('[data-add]'); if (a) addPending(a.dataset.add); });
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.dataset.close === 'addModal' ? closeAdd() : $('#' + b.dataset.close).classList.add('hidden'));
  $('#addModal').addEventListener('click', e => { if (e.target.id === 'addModal') closeAdd(); });

  $('#btnSearch').onclick = () => {
    const p = $('#searchPanel'); p.classList.toggle('hidden');
    $('#btnSearch').classList.toggle('active', !p.classList.contains('hidden'));
    if (!p.classList.contains('hidden')) { fillYears(); $('#searchInput').focus(); }
    else clearSearch();
    renderAll();
  };
  $('#searchInput').addEventListener('input', () => applySearch());
  $('#filterYear').addEventListener('change', () => applySearch());
  document.querySelectorAll('.chip[data-filter]').forEach(c => c.onclick = () => {
    filters[c.dataset.filter] = !filters[c.dataset.filter]; c.classList.toggle('on'); applySearch();
  });
  $('#searchClear').onclick = () => { clearSearch(); applySearch(); };

  $('#btnMenu').onclick = () => { renderForgot(); $('#drawer').classList.remove('hidden'); };
  $('#drawer').addEventListener('click', e => {
    if (e.target.id === 'drawer') $('#drawer').classList.add('hidden');
    const r = e.target.closest('[data-restore]');
    if (r) { Store.update(r.dataset.restore, { deletedAt: 0 }); renderForgot(); renderAll(); toast('書本從遺忘之匣回來了 ✨'); }
  });
  $('#btnFate').onclick = fateBook;
  $('#soundToggle').checked = soundOn;
  $('#soundToggle').onchange = e => { soundOn = e.target.checked; try { localStorage.setItem('mb-sound', soundOn ? '1' : '0'); } catch (x) { } if (soundOn) sfx('chime'); };

  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!curId) renderAll(); }, 200); });
}
function clearSearch() {
  $('#searchInput').value = ''; $('#filterYear').value = '';
  filters.star4 = filters.noreview = false;
  document.querySelectorAll('.chip[data-filter]').forEach(c => c.classList.remove('on'));
}

// 圖文選單和機器人會用網址參數帶進來：
// ?view=shelf、?view=want、?action=scan、?action=add&isbn=…、?action=fate、
// ?open=書id&page=2、?isbn=…&as=read（聊天室書卡的「已讀過，去寫感想」）
async function deepLink() {
  const p = new URLSearchParams(location.search);
  const read = Store.active().find(b => b.status === 'read');
  if (p.get('view') === 'shelf' && read) await goCase(layoutIndex[read.id], false);
  if (p.get('action') === 'scan') openAdd(true);
  if (p.get('action') === 'add') { openAdd(false); if (p.get('isbn')) { $('#isbnInput').value = p.get('isbn'); doLookup(); } }
  if (p.get('action') === 'fate') fateBook();
  if (p.get('open')) openBook(p.get('open'), { page: +(p.get('page') ?? 1) });
  if (p.get('isbn') && p.get('as') === 'read') {
    const isbn = normalizeIsbn(p.get('isbn'));
    const have = Store.active().find(b => b.isbn === isbn);
    if (have) {
      if (have.status === 'want') Store.update(have.id, { status: 'read', finishDate: have.finishDate || today() });
      renderAll(); openBook(have.id, { page: 2, finishing: true });
    } else if (isbn) {
      openAdd(false); $('#isbnInput').value = isbn;
      await doLookup();
      if (pending) addPending('read');
    }
  }
}

window.safeRender = () => { if (!curId && !busy) renderAll(); };

async function start() {
  initMotes();
  bind();
  Store.onSyncError = () => toast('⚠️ 同步到雲端失敗，請檢查網路後重新打開書櫃');
  window.addEventListener('pagehide', () => Store.flushAll());
  document.addEventListener('visibilitychange', () => { if (document.hidden) Store.flushAll(); });
  try {
    // 網址加 ?demo 可以用示範資料在本機測試
    if (CONFIG.LIFF_ID && CONFIG.API_URL && !new URLSearchParams(location.search).has('demo')) {
      await liff.init({ liffId: CONFIG.LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login({ redirectUri: location.href }); return; }
      Api.token = liff.getIDToken();
      Api.accessToken = liff.getAccessToken();
      Store.remote = true;
    }
    await Store.load();
  } catch (e) {
    $('#loading').innerHTML = `<div class="owl">🦉</div><p>書櫃打不開…</p><p style="font-size:12px;opacity:.7">${esc(e.message)}</p>`;
    return;
  }
  $('#loading').classList.add('hidden');
  fillYears();
  renderAll();
  deepLink();
}
start();
