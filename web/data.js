/* 資料層：類別、儲存、書目查詢。
 * 原型階段用 localStorage；之後把 Store 換成呼叫 Apps Script 的版本即可。 */

const CATEGORIES = [
  '奇幻／科幻', '文學小說', '推理／驚悚', '商管／理財', '心理／勵志',
  '人文／歷史', '科普', '生活／旅遊', '漫畫／繪本', '未分類'
];

// 深色皮革色（取不到封面主色時使用）
const LEATHER = ['#6b1f24', '#1f4a3a', '#1e3357', '#4a2a55', '#5a3a1a', '#2d4d4f', '#7a3b12', '#3a2440', '#24402a', '#5c1a3a'];

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function leatherFor(key) { return LEATHER[hashStr(key) % LEATHER.length]; }

// 英文類別 → 中文類別
const CAT_RULES = [
  [/fantasy|science fiction|sci-fi|奇幻|科幻|魔法/i, '奇幻／科幻'],
  [/mystery|thriller|detective|crime|suspense|推理|偵探|驚悚|懸疑/i, '推理／驚悚'],
  [/psychology|self-help|motivation|adler|心理|勵志|自我成長/i, '心理／勵志'],
  [/business|economics|finance|management|investing|商|理財|投資|管理/i, '商管／理財'],
  [/history|philosophy|social|religion|political|歷史|哲學|社會|人文/i, '人文／歷史'],
  [/science|nature|mathematics|technology|medical|科學|自然|數學|醫學/i, '科普'],
  [/travel|cooking|health|lifestyle|house|旅遊|料理|飲食|生活|健康/i, '生活／旅遊'],
  [/comics|graphic novel|picture book|juvenile|漫畫|繪本/i, '漫畫／繪本'],
  [/fiction|literature|novel|poetry|小說|文學|詩/i, '文學小說'],
];
function mapCategory(cats) {
  const text = (cats || []).join(' ');
  for (const [re, c] of CAT_RULES) if (re.test(text)) return c;
  return '未分類';
}

/* ---------- ISBN ---------- */
function cleanIsbn(s) { return String(s || '').replace(/[^0-9Xx]/g, '').toUpperCase(); }
function isbn10to13(i10) {
  const core = '978' + i10.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (+core[i]) * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}
function validIsbn13(s) {
  if (!/^97[89]\d{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (+s[i]) * (i % 2 ? 3 : 1);
  return ((10 - (sum % 10)) % 10) === +s[12];
}
function normalizeIsbn(raw) {
  const s = cleanIsbn(raw);
  if (s.length === 10) return isbn10to13(s);
  if (s.length === 13 && validIsbn13(s)) return s;
  return null;
}

/* ---------- 書目查詢 ---------- */
/* ---------- 後端 API（Apps Script） ---------- */
const Api = {
  token: null,
  accessToken: null,
  async call(action, data = {}) {
    // 用 text/plain 送出，避免瀏覽器的跨網域預檢請求（Apps Script 不支援）
    const r = await fetch(CONFIG.API_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, accessToken: this.accessToken, idToken: this.token, ...data })
    });
    const j = await r.json();
    // 登入憑證過期時重新登入一次；同一個分頁只重試一次，避免無限迴圈
    if (j.error === 'auth' && window.liff) {
      let tried = false;
      try { tried = sessionStorage.getItem('mb-relogin') === '1'; sessionStorage.setItem('mb-relogin', '1'); } catch (e) { tried = true; }
      if (!tried) { liff.logout(); liff.login({ redirectUri: location.href }); return new Promise(() => { }); }
      throw new Error('LINE 身分驗證失敗，請關閉書櫃後重新打開');
    }
    if (j.error === 'not owner') throw new Error('這座書櫃只屬於它的主人');
    if (j.error) throw new Error(j.error);
    try { sessionStorage.removeItem('mb-relogin'); } catch (e) { }
    return j;
  }
};

const Lookup = {
  async byIsbn(isbn) {
    if (Store.remote) return (await Api.call('lookup', { isbn })).book || null;
    return (await this.google(isbn)) || (await this.openLibrary(isbn));
  },

  async google(isbn) {
    try {
      const r = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
      if (!r.ok) return null;
      const j = await r.json();
      const v = j.items && j.items[0] && j.items[0].volumeInfo;
      if (!v) return null;
      const img = v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail);
      return {
        isbn, title: v.title + (v.subtitle ? '：' + v.subtitle : ''),
        author: (v.authors || []).join('、'), publisher: v.publisher || '',
        description: v.description || '', pages: v.pageCount || 0,
        cover: img ? img.replace('http://', 'https://') : '',
        category: mapCategory(v.categories), source: 'Google Books'
      };
    } catch (e) { return null; }
  },

  async openLibrary(isbn) {
    try {
      const r = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&jscmd=data&format=json`);
      const j = await r.json();
      const v = j['ISBN:' + isbn];
      if (!v) return null;
      let description = '';
      try {
        const d = await (await fetch(`https://openlibrary.org/isbn/${isbn}.json`)).json();
        description = typeof d.description === 'string' ? d.description : (d.description && d.description.value) || '';
      } catch (e) { /* 沒有簡介也沒關係 */ }
      return {
        isbn, title: v.title || '', author: (v.authors || []).map(a => a.name).join('、'),
        publisher: (v.publishers || []).map(p => p.name).join('、'),
        description, pages: v.number_of_pages || 0,
        cover: (v.cover && (v.cover.large || v.cover.medium)) || '',
        category: mapCategory((v.subjects || []).map(s => s.name)), source: 'Open Library'
      };
    } catch (e) { return null; }
  }
};

// 從封面取主色（要能跨網域讀取才有效；失敗就回傳 null）
function dominantColor(url) {
  return new Promise(resolve => {
    if (!url) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 36;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 36);
        const d = ctx.getImageData(0, 0, 24, 36).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        r /= n; g /= n; b /= n;
        // 壓暗成皮革色調，讓燙金字讀得清楚
        const k = Math.min(1, 95 / Math.max(r, g, b, 1));
        const hex = v => Math.round(v * k).toString(16).padStart(2, '0');
        resolve('#' + hex(r) + hex(g) + hex(b));
      } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
    setTimeout(() => resolve(null), 5000);
  });
}

/* ---------- 儲存 ---------- */
const STORE_KEY = 'magic-bookshelf-v1';
const Store = {
  books: [],
  remote: false,   // true：資料存在 Google 試算表；false：示範模式，存在瀏覽器
  pending: {},     // 等待送出的修改（同一本書的連續修改合併成一次）
  onSyncError: () => { },

  async load() {
    if (this.remote) {
      this.books = (await Api.call('list')).books || [];
    } else {
      try { this.books = JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch (e) { this.books = []; }
      if (!this.books.length) this.books = demoBooks();
    }
    // 遺忘之匣超過 30 天的書真正刪除
    const limit = Date.now() - 30 * 864e5;
    this.books = this.books.filter(b => !b.deletedAt || b.deletedAt > limit);
    this.save();
    this.fillColors();
  },
  save() { if (!this.remote) try { localStorage.setItem(STORE_KEY, JSON.stringify(this.books)); } catch (e) { } },
  get(id) { return this.books.find(b => b.id === id); },
  add(b) {
    this.books.push(b); this.save();
    if (this.remote) Api.call('add', { book: b }).catch(e => this.onSyncError(e));
  },
  update(id, patch) {
    Object.assign(this.get(id), patch); this.save();
    if (!this.remote) return;
    const p = this.pending[id] || (this.pending[id] = { patch: {}, timer: 0 });
    Object.assign(p.patch, patch);
    clearTimeout(p.timer);
    p.timer = setTimeout(() => this.flush(id), 700);
  },
  flush(id) {
    const p = this.pending[id]; if (!p) return;
    delete this.pending[id];
    Api.call('update', { id, patch: p.patch }).catch(e => this.onSyncError(e));
  },
  flushAll() { Object.keys(this.pending).forEach(id => { clearTimeout(this.pending[id].timer); this.flush(id); }); },
  // 機器人加進來的書沒有書脊顏色，在這裡從封面取色
  async fillColors() {
    for (const b of this.books.filter(x => !x.color)) {
      b.color = leatherFor(b.title);
      const c = await dominantColor(b.cover);
      this.update(b.id, { color: c || b.color });
      if (window.safeRender) safeRender();
    }
  },
  active() { return this.books.filter(b => !b.deletedAt); },
  forgotten() { return this.books.filter(b => b.deletedAt); },
};

function newBook(info, status) {
  const now = Date.now();
  return {
    id: 'b' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    isbn: info.isbn || '', title: info.title || '（未命名之書）', author: info.author || '',
    publisher: info.publisher || '', description: info.description || '', cover: info.cover || '',
    pages: info.pages || 0, category: info.category || '未分類',
    color: info.color || leatherFor(info.title || String(now)),
    status, rating: 0, review: '', startDate: '', finishDate: status === 'read' ? today() : '',
    quotes: '', tags: '', addedAt: now, deletedAt: 0
  };
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------- 示範資料 ---------- */
function demoBooks() {
  const raw = [
    ['哈利波特：神秘的魔法石', 'J. K. Rowling', '奇幻／科幻', 316, 'read', 5, '2024-02-11', '重讀還是會在九又四分之三月台那一段起雞皮疙瘩。'],
    ['三體', '劉慈欣', '奇幻／科幻', 432, 'read', 4.5, '2024-06-03', '黑暗森林的概念太震撼了。'],
    ['地海巫師', '娥蘇拉．勒瑰恩', '奇幻／科幻', 256, 'read', 4, '2025-01-20', ''],
    ['沙丘', '法蘭克．赫伯特', '奇幻／科幻', 720, 'read', 4.5, '2025-08-14', '世界觀厚重，但後半段停不下來。'],
    ['挪威的森林', '村上春樹', '文學小說', 384, 'read', 4, '2023-11-02', '安靜又寂寞的一本書。'],
    ['小王子', '安東尼．聖修伯里', '文學小說', 120, 'read', 5, '2024-04-18', '每個年紀讀都有不同的感覺。'],
    ['解憂雜貨店', '東野圭吾', '文學小說', 352, 'read', 4.5, '2025-03-09', ''],
    ['嫌疑犯X的獻身', '東野圭吾', '推理／驚悚', 352, 'read', 5, '2024-09-21', '最後的真相讓人心碎。'],
    ['一個都不留', '阿嘉莎．克莉絲蒂', '推理／驚悚', 288, 'read', 4, '2025-05-30', ''],
    ['原子習慣', '詹姆斯．克利爾', '心理／勵志', 336, 'read', 4, '2024-01-15', '每天進步 1%。'],
    ['被討厭的勇氣', '岸見一郎、古賀史健', '心理／勵志', 304, 'read', 4.5, '2024-07-07', '課題分離真的很受用。'],
    ['人類大歷史', '哈拉瑞', '人文／歷史', 464, 'read', 4.5, '2025-02-26', ''],
    ['槍炮、病菌與鋼鐵', '賈德．戴蒙', '人文／歷史', 560, 'read', 4, '2025-10-05', '資訊量很大，值得慢慢讀。'],
    ['窮查理的普通常識', '彼得．考夫曼', '商管／理財', 560, 'read', 4, '2025-06-22', ''],
    ['底層邏輯', '劉潤', '商管／理財', 320, 'read', 3.5, '2025-09-12', ''],
    ['自私的基因', '理查．道金斯', '科普', 496, 'read', 4, '2025-04-11', ''],
    ['深夜食堂', '安倍夜郎', '漫畫／繪本', 160, 'read', 4.5, '2025-11-01', '看完好想吃茶泡飯。'],
    ['霍爾的移動城堡', '黛安娜．韋恩．瓊斯', '奇幻／科幻', 352, 'want'],
    ['百年孤寂', '馬奎斯', '文學小說', 480, 'want'],
    ['福爾摩斯全集 1', '柯南．道爾', '推理／驚悚', 400, 'want'],
    ['快思慢想', '康納曼', '心理／勵志', 576, 'want'],
    ['人生4千個禮拜', '奧利佛．柏克曼', '心理／勵志', 288, 'want'],
    ['銀河便車指南', '道格拉斯．亞當斯', '奇幻／科幻', 256, 'want'],
  ];
  const base = Date.now() - 400 * 864e5;
  return raw.map((r, i) => ({
    id: 'demo' + i, isbn: '', title: r[0], author: r[1], publisher: '', cover: '',
    description: '（示範資料）這是一本放在魔法書櫃裡的示範書籍，正式使用時，這裡會顯示從書目資料庫查到的簡介。',
    pages: r[3], category: r[2], color: leatherFor(r[0]), status: r[4],
    rating: r[5] || 0, review: r[7] || '', startDate: '', finishDate: r[6] || '',
    quotes: i === 5 ? '真正重要的東西，用眼睛是看不見的。' : '', tags: '',
    addedAt: base + i * 864e5 * 10, deletedAt: 0
  }));
}
