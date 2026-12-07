/**
 * 魔法書櫃 — Google Apps Script 後端
 * 綁定在一份 Google 試算表上（擴充功能 → Apps Script）。
 *
 * 指令碼屬性（專案設定 → 指令碼屬性）：
 *   CHANNEL_ACCESS_TOKEN  Messaging API 的 Channel access token
 *   LOGIN_CHANNEL_ID      LINE Login channel 的 Channel ID（驗證 LIFF 身分用）
 *   LIFF_ID               LIFF 的 ID
 *   GOOGLE_BOOKS_KEY      Google Books API 金鑰（選填，但強烈建議）
 *   OWNER_USER_ID         書櫃主人的 LINE userId（第一次登入時自動寫入）
 *   SHEET_ID              存資料的試算表 ID（專案沒有綁定在試算表上時必填）
 */

const FIELDS = ['id', 'isbn', 'title', 'author', 'publisher', 'description', 'cover', 'pages', 'category', 'color',
  'status', 'rating', 'review', 'startDate', 'finishDate', 'quotes', 'tags', 'addedAt', 'deletedAt'];
const NUM_FIELDS = ['pages', 'rating', 'addedAt', 'deletedAt'];
const CATEGORIES = ['奇幻／科幻', '文學小說', '推理／驚悚', '商管／理財', '心理／勵志', '人文／歷史', '科普', '生活／旅遊', '漫畫／繪本', '未分類'];

const PROPS = PropertiesService.getScriptProperties();
const prop = k => PROPS.getProperty(k) || '';

/* ================= 入口 ================= */

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ error: 'bad request' }); }
  if (body.events) { handleWebhook(body.events); return ContentService.createTextOutput('OK'); }
  try { return json(handleApi(body)); }
  catch (err) { return json({ error: String(err.message || err) }); }
}

function doGet() {
  return ContentService.createTextOutput('魔法書櫃後端運作中 🦉');
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ================= 給書櫃網頁用的 API ================= */

function handleApi(body) {
  // 優先用 access token（LIFF 一定拿得到）；沒有才退回 ID token
  const uid = body.accessToken ? verifyAccessToken(body.accessToken) : verifyIdToken(body.idToken);
  if (!isOwner(uid)) { logAuthError('不是書櫃主人：' + uid); throw new Error('not owner'); }
  switch (body.action) {
    case 'list': return { books: listBooks() };
    case 'add': return { book: addBook(body.book) };
    case 'update': updateBook(body.id, body.patch || {}); return { ok: true };
    case 'lookup': return { book: lookupIsbn(body.isbn) };
    default: throw new Error('unknown action');
  }
}

function verifyIdToken(token) {
  if (!token) { logAuthError('沒有收到 ID token'); throw new Error('auth'); }
  const cache = CacheService.getScriptCache();
  const key = 'tok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) return hit;
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', muteHttpExceptions: true,
    payload: { id_token: token, client_id: prop('LOGIN_CHANNEL_ID') }
  });
  if (res.getResponseCode() !== 200) {
    logAuthError(`LINE 驗證失敗 HTTP ${res.getResponseCode()}：${res.getContentText().slice(0, 300)}`);
    throw new Error('auth');
  }
  const sub = JSON.parse(res.getContentText()).sub;
  cache.put(key, sub, 600);
  return sub;
}

// 驗證 LIFF access token：確認是發給「魔法書櫃登入」這個 channel 的，再用它取得使用者 ID
function verifyAccessToken(token) {
  const cache = CacheService.getScriptCache();
  const key = 'at_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) return hit;
  const v = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (v.getResponseCode() !== 200) {
    logAuthError(`access token 驗證失敗 HTTP ${v.getResponseCode()}：${v.getContentText().slice(0, 300)}`);
    throw new Error('auth');
  }
  const info = JSON.parse(v.getContentText());
  if (String(info.client_id) !== prop('LOGIN_CHANNEL_ID')) {
    logAuthError(`access token 不屬於魔法書櫃登入（client_id=${info.client_id}）`);
    throw new Error('auth');
  }
  const p = UrlFetchApp.fetch('https://api.line.me/v2/profile', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } });
  if (p.getResponseCode() !== 200) {
    logAuthError(`取得使用者資料失敗 HTTP ${p.getResponseCode()}：${p.getContentText().slice(0, 300)}`);
    throw new Error('auth');
  }
  const uid = JSON.parse(p.getContentText()).userId;
  cache.put(key, uid, Math.min(600, Number(info.expires_in) || 600));
  return uid;
}

// 網頁應用程式的執行紀錄看不到 console，最後一次驗證失敗的原因記在指令碼屬性裡
function logAuthError(msg) {
  console.warn(msg);
  PROPS.setProperty('LAST_AUTH_ERROR', new Date().toISOString() + ' ' + msg);
}

// 第一個登入（或加好友）的人成為書櫃主人，之後只有主人能用
function isOwner(uid) {
  if (!uid) return false;
  const owner = prop('OWNER_USER_ID');
  if (!owner) { PROPS.setProperty('OWNER_USER_ID', uid); return true; }
  return owner === uid;
}

/* ================= 試算表 ================= */

function sheet() {
  // 綁定在試算表上時用 getActive；獨立專案則用指令碼屬性 SHEET_ID 開啟
  const ss = SpreadsheetApp.getActive() || SpreadsheetApp.openById(prop('SHEET_ID'));
  let sh = ss.getSheetByName('Books');
  if (!sh) {
    sh = ss.insertSheet('Books');
    sh.getRange(1, 1, 1, FIELDS.length).setValues([FIELDS]).setFontWeight('bold');
    sh.getRange('A:Z').setNumberFormat('@'); // 一律存純文字，避免日期和 ISBN 被自動轉換
    sh.setFrozenRows(1);
  }
  return sh;
}

function rowToBook(r) {
  const b = {};
  FIELDS.forEach((f, i) => { b[f] = NUM_FIELDS.includes(f) ? (Number(r[i]) || 0) : String(r[i] ?? ''); });
  return b;
}
function bookToRow(b) { return FIELDS.map(f => b[f] === undefined || b[f] === null ? '' : String(b[f])); }

function listBooks() {
  const sh = sheet();
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  const rows = sh.getRange(2, 1, n, FIELDS.length).getValues();
  const limit = Date.now() - 30 * 864e5;
  // 遺忘之匣超過 30 天的書真正刪除（由下往上刪，列號才不會跑掉）
  for (let i = rows.length - 1; i >= 0; i--) {
    const d = Number(rows[i][FIELDS.indexOf('deletedAt')]) || 0;
    if (d && d < limit) sh.deleteRow(i + 2);
  }
  return rows.map(rowToBook).filter(b => b.id && !(b.deletedAt && b.deletedAt < limit));
}

function addBook(b) {
  if (!b || !b.id) throw new Error('missing book');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (findRow(b.id)) return b;
    sheet().appendRow(bookToRow(b));
    return b;
  } finally { lock.releaseLock(); }
}

function updateBook(id, patch) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const row = findRow(id);
    if (!row) throw new Error('not found');
    const sh = sheet();
    const cur = rowToBook(sh.getRange(row, 1, 1, FIELDS.length).getValues()[0]);
    Object.keys(patch).forEach(k => { if (FIELDS.includes(k) && k !== 'id') cur[k] = patch[k]; });
    sh.getRange(row, 1, 1, FIELDS.length).setValues([bookToRow(cur)]);
  } finally { lock.releaseLock(); }
}

function findRow(id) {
  const sh = sheet();
  if (sh.getLastRow() < 2) return 0;
  const hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : 0;
}

function findByIsbn(isbn) {
  return listBooks().find(b => b.isbn === isbn && !b.deletedAt);
}

function newBook(info, status) {
  const now = Date.now();
  return {
    id: 'b' + now.toString(36) + Math.random().toString(36).slice(2, 6),
    isbn: info.isbn || '', title: info.title || '（未命名之書）', author: info.author || '',
    publisher: info.publisher || '', description: info.description || '', cover: info.cover || '',
    pages: info.pages || 0, category: info.category || '未分類',
    color: '', // 留空：書櫃網頁打開時會從封面取色
    status, rating: 0, review: '', startDate: '',
    finishDate: status === 'read' ? Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd') : '',
    quotes: '', tags: '', addedAt: now, deletedAt: 0
  };
}

/* ================= 書目查詢 ================= */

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

function normalizeIsbn(raw) {
  const s = String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  let i13 = s;
  if (s.length === 10) {
    const core = '978' + s.slice(0, 9);
    let sum = 0; for (let i = 0; i < 12; i++) sum += (+core[i]) * (i % 2 ? 3 : 1);
    i13 = core + ((10 - (sum % 10)) % 10);
  }
  if (!/^97[89]\d{10}$/.test(i13)) return null;
  let sum = 0; for (let i = 0; i < 12; i++) sum += (+i13[i]) * (i % 2 ? 3 : 1);
  return ((10 - (sum % 10)) % 10) === +i13[12] ? i13 : null;
}

function lookupIsbn(raw) {
  const isbn = normalizeIsbn(raw);
  if (!isbn) return null;
  const cache = CacheService.getScriptCache();
  const hit = cache.get('isbn_' + isbn);
  if (hit) return JSON.parse(hit);
  const book = googleBooks(isbn) || openLibrary(isbn);
  if (book) {
    // Google 有書但缺簡介時，用 Open Library 補
    if (!book.description && book.source === 'Google Books') {
      const ol = openLibrary(isbn);
      if (ol) { book.description = ol.description; book.cover = book.cover || ol.cover; book.pages = book.pages || ol.pages; }
    }
    cache.put('isbn_' + isbn, JSON.stringify(book), 21600);
  }
  return book;
}

function fetchJson(url) {
  try {
    const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) {
      console.warn(`查詢失敗 HTTP ${r.getResponseCode()}：${url.replace(/key=[^&]+/, 'key=***')}\n${r.getContentText().slice(0, 300)}`);
      return null;
    }
    return JSON.parse(r.getContentText());
  } catch (e) { return null; }
}

function googleBooks(isbn) {
  const key = prop('GOOGLE_BOOKS_KEY');
  const j = fetchJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&country=TW${key ? '&key=' + key : ''}`);
  const v = j && j.items && j.items[0] && j.items[0].volumeInfo;
  if (!v) return null;
  const img = v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail);
  return {
    isbn, title: v.title + (v.subtitle ? '：' + v.subtitle : ''), author: (v.authors || []).join('、'),
    publisher: v.publisher || '', description: v.description || '', pages: v.pageCount || 0,
    cover: img ? img.replace('http://', 'https://').replace('&edge=curl', '') : '',
    category: mapCategory(v.categories), source: 'Google Books'
  };
}

function openLibrary(isbn) {
  const j = fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&jscmd=data&format=json`);
  const v = j && j['ISBN:' + isbn];
  if (!v) return null;
  const d = fetchJson(`https://openlibrary.org/isbn/${isbn}.json`) || {};
  const desc = typeof d.description === 'string' ? d.description : (d.description && d.description.value) || '';
  return {
    isbn, title: v.title || '', author: (v.authors || []).map(a => a.name).join('、'),
    publisher: (v.publishers || []).map(p => p.name).join('、'), description: desc,
    pages: v.number_of_pages || 0, cover: (v.cover && (v.cover.large || v.cover.medium)) || '',
    category: mapCategory((v.subjects || []).map(s => s.name)), source: 'Open Library'
  };
}

/* ================= LINE 機器人 ================= */

function handleWebhook(events) {
  events.forEach(ev => {
    try {
      const uid = ev.source && ev.source.userId;
      if (ev.type === 'follow') {
        if (!isOwner(uid)) return reply(ev.replyToken, [text('🦉 這座魔法書櫃已經有主人了，只有主人能使用喔。')]);
        return reply(ev.replyToken, [text('🦉 歡迎來到魔法書櫃。\n\n我是書櫃守護者。把書背上的 ISBN 傳給我，我就替你把書找出來、收進書櫃。\n也可以點下方選單，直接打開書櫃或用鏡頭掃描。')]);
      }
      if (!isOwner(uid)) return reply(ev.replyToken, [text('🦉 這座魔法書櫃只屬於它的主人。')]);
      if (ev.type === 'message' && ev.message.type === 'text') return onText(ev);
      if (ev.type === 'postback') return onPostback(ev);
    } catch (err) {
      console.error(err);
      if (ev.replyToken) reply(ev.replyToken, [text('🦉 魔法出了點差錯，請稍後再試一次。')]);
    }
  });
}

function onText(ev) {
  const isbn = normalizeIsbn(ev.message.text);
  if (!isbn) {
    return reply(ev.replyToken, [text('🦉 把書背上的 ISBN（13 碼數字，978 或 979 開頭）傳給我，我就替你找這本書。')]);
  }
  const dup = findByIsbn(isbn);
  if (dup) {
    return reply(ev.replyToken, [flexNotice(`《${dup.title}》已經在你的書櫃上了。`, '打開這本書', liffUrl({ open: dup.id }))]);
  }
  const book = lookupIsbn(isbn);
  if (!book || !book.title) {
    return reply(ev.replyToken, [flexNotFound(isbn)]);
  }
  reply(ev.replyToken, [flexBookCard(book)]);
}

function onPostback(ev) {
  const p = {};
  ev.postback.data.split('&').forEach(kv => { const [k, v] = kv.split('='); p[k] = decodeURIComponent(v || ''); });
  if (p.act !== 'want') return;
  const dup = findByIsbn(p.isbn);
  if (dup) return reply(ev.replyToken, [flexNotice(`《${dup.title}》已經在你的書櫃上了。`, '打開這本書', liffUrl({ open: dup.id }))]);
  const info = lookupIsbn(p.isbn);
  if (!info) return reply(ev.replyToken, [text('🦉 找不到這本書的紀錄了，請再傳一次 ISBN。')]);
  const b = addBook(newBook(info, 'want'));
  reply(ev.replyToken, [flexNotice(`🕯️《${b.title}》已收進待讀之櫃，願你讀得愉快。`, '去待讀之櫃看看', liffUrl({ open: b.id, page: 0 }))]);
}

function liffUrl(params) {
  const q = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
  return `https://liff.line.me/${prop('LIFF_ID')}${q ? '?' + q : ''}`;
}

function reply(token, messages) {
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + prop('CHANNEL_ACCESS_TOKEN') },
    payload: JSON.stringify({ replyToken: token, messages })
  });
}

const text = t => ({ type: 'text', text: t });

/* ---------- 魔法風書卡 ---------- */
const C = { wood: '#2a170b', gold: '#c9a24a', parchment: '#f1e2bf', ink: '#3a2412', seal: '#7a1712', faded: '#8a6a44' };

function cardShell(alt, bodyContents, footerContents, hero) {
  const bubble = {
    type: 'bubble', size: 'kilo',
    styles: { header: { backgroundColor: C.wood }, body: { backgroundColor: C.parchment }, footer: { backgroundColor: C.parchment } },
    header: {
      type: 'box', layout: 'vertical', paddingAll: '10px',
      contents: [{ type: 'text', text: '✦ 書櫃守護者 ✦', color: C.gold, size: 'xs', align: 'center', weight: 'bold' }]
    },
    body: {
      type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'sm',
      borderColor: C.gold, borderWidth: '2px', cornerRadius: '4px', margin: 'none',
      contents: bodyContents
    }
  };
  if (hero) bubble.hero = hero;
  if (footerContents) bubble.footer = { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: footerContents };
  return { type: 'flex', altText: alt, contents: bubble };
}

function sealButton(label, action) {
  return { type: 'button', style: 'primary', color: C.seal, height: 'sm', action: Object.assign({ label }, action) };
}
function ghostButton(label, action) {
  return { type: 'button', style: 'secondary', color: '#e3cf9f', height: 'sm', action: Object.assign({ label }, action) };
}

function flexBookCard(b) {
  const desc = (b.description || '這本書沒有查到簡介，之後可以在書櫃裡補上。').replace(/\s+/g, ' ');
  const body = [
    { type: 'text', text: b.title, weight: 'bold', size: 'lg', color: C.ink, wrap: true },
    { type: 'text', text: b.author || '作者不詳', size: 'sm', color: C.faded, wrap: true },
    { type: 'separator', margin: 'md', color: C.gold },
    { type: 'text', text: desc.length > 110 ? desc.slice(0, 110) + '…' : desc, size: 'xs', color: C.ink, wrap: true, margin: 'md' },
    { type: 'text', text: `${b.category} · 資料來源：${b.source}`, size: 'xxs', color: C.faded, margin: 'md', wrap: true }
  ];
  const footer = [
    sealButton('🕯️ 放入待讀', { type: 'postback', data: `act=want&isbn=${b.isbn}`, displayText: '放入待讀之櫃' }),
    ghostButton('已讀過，去寫感想', { type: 'uri', uri: liffUrl({ isbn: b.isbn, as: 'read' }) })
  ];
  const hero = b.cover ? { type: 'image', url: b.cover, size: 'full', aspectRatio: '3:4', aspectMode: 'fit', backgroundColor: C.wood } : null;
  return cardShell(`🦉 找到了：${b.title}`, body, footer, hero);
}

function flexNotFound(isbn) {
  const body = [
    { type: 'text', text: '貓頭鷹翻遍了古老的目錄…', weight: 'bold', color: C.ink, wrap: true },
    { type: 'text', text: `還是找不到 ISBN ${isbn} 的紀錄。可以到書櫃裡手動填寫這本書。`, size: 'sm', color: C.ink, wrap: true, margin: 'md' }
  ];
  const footer = [
    sealButton('✍️ 手動填寫', { type: 'uri', uri: liffUrl({ action: 'add', isbn }) }),
    ghostButton('到博客來查這本書', { type: 'uri', uri: `https://search.books.com.tw/search/query/key/${isbn}` })
  ];
  return cardShell('🦉 找不到這本書', body, footer);
}

function flexNotice(msg, btn, uri) {
  return cardShell(msg, [{ type: 'text', text: msg, color: C.ink, wrap: true, size: 'sm' }], [sealButton(btn, { type: 'uri', uri })]);
}

/* ================= 圖文選單（在編輯器手動執行一次） ================= */
const RICH_MENU_IMAGE = 'https://raw.githubusercontent.com/ST8697/magic-bookshelf/main/assets/richmenu.png';

function setupRichMenu() {
  const api = (method, path, body, host) => {
    const opt = { method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop('CHANNEL_ACCESS_TOKEN') } };
    if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
    const r = UrlFetchApp.fetch(`https://${host || 'api.line.me'}/v2/bot/${path}`, opt);
    if (r.getResponseCode() >= 300) throw new Error(`${path} 失敗 HTTP ${r.getResponseCode()}：${r.getContentText()}`);
    return r.getContentText() ? JSON.parse(r.getContentText()) : {};
  };
  // 刪掉舊的選單，避免重複
  (api('get', 'richmenu/list').richmenus || []).forEach(m => api('delete', 'richmenu/' + m.richMenuId));

  const cell = (i, uri, label) => ({ bounds: { x: i * 625, y: 0, width: 625, height: 843 }, action: { type: 'uri', label, uri } });
  const { richMenuId } = api('post', 'richmenu', {
    size: { width: 2500, height: 843 }, selected: true, name: '魔法書櫃選單', chatBarText: '✦ 魔法書櫃 ✦',
    areas: [
      cell(0, liffUrl({ view: 'shelf' }), '打開書櫃'),
      cell(1, liffUrl({ action: 'scan' }), '掃描加書'),
      cell(2, liffUrl({ view: 'want' }), '待讀之櫃'),
      cell(3, liffUrl({ action: 'fate' }), '命運之書')
    ]
  });
  const img = UrlFetchApp.fetch(RICH_MENU_IMAGE).getBlob().setContentType('image/png');
  const up = UrlFetchApp.fetch(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`, {
    method: 'post', contentType: 'image/png', payload: img.getBytes(), muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + prop('CHANNEL_ACCESS_TOKEN') }
  });
  if (up.getResponseCode() !== 200) throw new Error('上傳圖片失敗：' + up.getContentText());
  api('post', 'user/all/richmenu/' + richMenuId);
  console.log('圖文選單已設定完成：' + richMenuId);
}

/* ================= 測試用 ================= */
// 模擬在聊天室傳 ISBN（不經過 try/catch，才看得到完整錯誤）
function testText() {
  onText({ replyToken: 'test', source: { userId: prop('OWNER_USER_ID') }, message: { type: 'text', text: '9789861371955' } });
  console.log('onText 跑完沒有錯誤');
}

// 用 LINE 的驗證 API 檢查各種書卡格式是否正確
function testFlex() {
  const book = lookupIsbn('9789861371955');
  const cards = { 書卡: flexBookCard(book), 查無: flexNotFound('9789999999999'), 通知: flexNotice('測試通知', '打開', liffUrl({ open: 'x' })) };
  Object.keys(cards).forEach(name => {
    const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/validate/reply', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + prop('CHANNEL_ACCESS_TOKEN') },
      payload: JSON.stringify({ messages: [cards[name]] })
    });
    console.log(`${name}：HTTP ${r.getResponseCode()} ${r.getContentText().slice(0, 400)}`);
  });
}

function checkSetup() {
  ['CHANNEL_ACCESS_TOKEN', 'LOGIN_CHANNEL_ID', 'LIFF_ID', 'GOOGLE_BOOKS_KEY', 'OWNER_USER_ID', 'SHEET_ID']
    .forEach(k => console.log(`${k}：${prop(k) ? '已設定' : '（空白）'}`));
  console.log('最後一次驗證失敗：' + (prop('LAST_AUTH_ERROR') || '（無）'));
  const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', {
    muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop('CHANNEL_ACCESS_TOKEN') }
  });
  console.log('LINE 機器人連線：HTTP ' + r.getResponseCode() + ' ' + (r.getResponseCode() === 200 ? JSON.parse(r.getContentText()).displayName : r.getContentText().slice(0, 200)));
}

function testLookup() {
  console.log('金鑰已設定：' + !!prop('GOOGLE_BOOKS_KEY'));
  ['9789861371955', '9789573317241', '9786263141841'].forEach(isbn => {
    const raw = fetchJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}&country=TW&key=${prop('GOOGLE_BOOKS_KEY')}`);
    console.log(isbn + ' 原始結果筆數：' + (raw ? raw.totalItems : '請求失敗'));
    const g = googleBooks(isbn);
    console.log(isbn + ' Google Books：' + (g ? `${g.title}｜${g.author}｜簡介 ${g.description.length} 字｜封面 ${g.cover ? '有' : '無'}｜${g.category}` : '查無'));
  });
}
