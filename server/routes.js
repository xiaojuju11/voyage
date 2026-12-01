// 路由层 —— Voyagr 全部业务接口
// 路由表：[方法, 路径正则, 是否需要登录, 处理函数]
// 处理函数签名：(ctx) => { data } 或直接抛错；ctx = { params, query, body, userId, req }

const { db } = require('./db');
const { login, isMockMode } = require('./auth');
const { ok, fail, readBody } = require('./http-utils');
const amap = require('./amap');

const n = v => Number(v);
const numOrNull = v => (v === undefined || v === null || v === '') ? null : Number(v);

// ---------- 各业务处理函数 ----------

async function authLogin(ctx) {
  const result = await login(ctx.body.code);
  return { ...result, mockMode: isMockMode };
}

function getProfile(ctx) {
  const u = db.prepare('SELECT id, nickname, avatar, created_at FROM users WHERE id = ?').get(ctx.userId);
  if (!u) throw new Error('用户不存在');
  return u;
}

function updateProfile(ctx) {
  const { nickname, avatar } = ctx.body;
  if (nickname) db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(nickname, ctx.userId);
  if (avatar !== undefined) db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatar, ctx.userId);
  return getProfile(ctx);
}

function listTrips(ctx) {
  let rows = db.prepare('SELECT * FROM trips WHERE user_id = ? ORDER BY start_date DESC').all(ctx.userId);
  if (ctx.query.status) rows = rows.filter(t => t.status === ctx.query.status);
  return rows;
}

function getTrip(ctx) {
  const t = db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ?').get(n(ctx.params[0]), ctx.userId);
  if (!t) throw new Error('行程不存在');
  return t;
}

function createTrip(ctx) {
  const b = ctx.body;
  if (!b.title || !b.city || !b.start_date || !b.end_date) throw new Error('缺少 title/city/start_date/end_date');
  const r = db.prepare(`INSERT INTO trips (user_id,title,city,start_date,end_date,transport,cover,budget,status,lat,lng)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(ctx.userId, b.title, b.city, b.start_date, b.end_date,
      b.transport || '', b.cover || '', b.budget || 0, b.status || 'upcoming',
      numOrNull(b.lat), numOrNull(b.lng));
  return getTrip({ ...ctx, params: [String(r.lastInsertRowid)] });
}

function updateTrip(ctx) {
  const id = n(ctx.params[0]);
  const cur = getTrip(ctx);
  const b = ctx.body;
  const merged = { ...cur, ...b };
  db.prepare(`UPDATE trips SET title=?,city=?,start_date=?,end_date=?,transport=?,cover=?,budget=?,status=?,lat=?,lng=?
    WHERE id=? AND user_id=?`).run(merged.title, merged.city, merged.start_date, merged.end_date,
      merged.transport, merged.cover, merged.budget, merged.status,
      numOrNull(merged.lat), numOrNull(merged.lng), id, ctx.userId);
  return getTrip(ctx);
}

function deleteTrip(ctx) {
  const r = db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw new Error('行程不存在');
  return { deleted: true };
}

function listDays(ctx) {
  const tripId = n(ctx.params[0]);
  getTrip(ctx); // 鉴权：确认是本人行程
  const days = db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(tripId);
  return days.map(d => ({
    ...d,
    items: db.prepare('SELECT * FROM day_items WHERE day_id = ? ORDER BY sort_order').all(d.id)
  }));
}

function listItems(ctx) {
  return db.prepare('SELECT * FROM day_items WHERE day_id = ? ORDER BY sort_order').all(n(ctx.params[0]));
}

function addItem(ctx) {
  const b = ctx.body;
  const day = db.prepare('SELECT d.*, t.user_id FROM trip_days d JOIN trips t ON t.id=d.trip_id WHERE d.id=?').get(n(ctx.params[0]));
  if (!day || day.user_id !== ctx.userId) throw new Error('无权操作');
  const max = db.prepare('SELECT MAX(sort_order) m FROM day_items WHERE day_id=?').get(day.id).m || 0;
  const r = db.prepare(`INSERT INTO day_items (day_id,time,name,category,note,duration,lat,lng,sort_order)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(day.id, b.time || '', b.name, b.category || '', b.note || '',
      b.duration || '', b.lat ?? null, b.lng ?? null, b.sort_order || max + 1);
  return db.prepare('SELECT * FROM day_items WHERE id=?').get(Number(r.lastInsertRowid));
}

function listSpots(ctx) {
  let rows = db.prepare('SELECT * FROM spots ORDER BY rating DESC').all();
  if (ctx.query.city) rows = rows.filter(s => s.city === ctx.query.city);
  if (ctx.query.q) {
    const q = ctx.query.q.toLowerCase();
    rows = rows.filter(s => (s.name + s.city + s.category).toLowerCase().includes(q));
  }
  return rows;
}

function getSpot(ctx) {
  const s = db.prepare('SELECT * FROM spots WHERE id = ?').get(n(ctx.params[0]));
  if (!s) throw new Error('地点不存在');
  return s;
}

function listFavorites(ctx) {
  return db.prepare(`SELECT f.*, s.name spot_name, s.category spot_category, s.cover, s.rating
    FROM favorites f LEFT JOIN spots s ON s.id=f.spot_id
    WHERE f.user_id=? ORDER BY f.created_at DESC`).all(ctx.userId);
}

function addFavorite(ctx) {
  const b = ctx.body;
  const r = db.prepare('INSERT INTO favorites (user_id,spot_id,city,note) VALUES (?,?,?,?)')
    .run(ctx.userId, b.spot_id ?? null, b.city || '', b.note || '');
  return db.prepare('SELECT * FROM favorites WHERE id=?').get(Number(r.lastInsertRowid));
}

function removeFavorite(ctx) {
  const r = db.prepare('DELETE FROM favorites WHERE id = ? AND user_id = ?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw new Error('收藏不存在');
  return { deleted: true };
}

function getBudget(ctx) {
  const tripId = n(ctx.params[0]);
  getTrip(ctx);
  const trip = db.prepare('SELECT budget FROM trips WHERE id=?').get(tripId);
  const rows = db.prepare('SELECT category, SUM(amount) total, COUNT(*) count FROM expenses WHERE trip_id=? GROUP BY category').all(tripId);
  const spent = rows.reduce((s, r) => s + r.total, 0);
  return { budget: trip.budget, spent, remaining: trip.budget - spent, categories: rows };
}

function listExpenses(ctx) {
  getTrip(ctx);
  return db.prepare(`SELECT e.*, u.nickname payer FROM expenses e LEFT JOIN users u ON u.id=e.payer_id
    WHERE e.trip_id=? ORDER BY e.spent_on DESC, e.id DESC`).all(n(ctx.params[0]));
}

function addExpense(ctx) {
  const b = ctx.body;
  if (!b.category || !b.amount) throw new Error('缺少 category/amount');
  const r = db.prepare(`INSERT INTO expenses (trip_id,category,amount,note,spent_on,payer_id)
    VALUES (?,?,?,?,?,?)`).run(n(ctx.params[0]), b.category, Number(b.amount), b.note || '',
      b.spent_on || new Date().toISOString().slice(0, 10), ctx.userId);
  return db.prepare('SELECT * FROM expenses WHERE id=?').get(Number(r.lastInsertRowid));
}

function deleteExpense(ctx) {
  const r = db.prepare('DELETE FROM expenses WHERE id=?').run(n(ctx.params[0]));
  if (!r.changes) throw new Error('账目不存在');
  return { deleted: true };
}

function getSettlement(ctx) {
  const tripId = n(ctx.params[0]);
  const rows = db.prepare(`SELECT e.category, e.amount, e.note, s.user_id, s.amount share, u.nickname
    FROM expenses e JOIN expense_splits s ON s.expense_id=e.id JOIN users u ON u.id=s.user_id
    WHERE e.trip_id=? ORDER BY e.id`).all(tripId);
  const byUser = {};
  for (const r of rows) {
    byUser[r.user_id] = byUser[r.user_id] || { user_id: r.user_id, nickname: r.nickname, total: 0 };
    byUser[r.user_id].total += r.share;
  }
  return { details: rows, summary: Object.values(byUser) };
}

function addSplit(ctx) {
  const b = ctx.body;
  db.prepare('INSERT INTO expense_splits (expense_id,user_id,amount) VALUES (?,?,?)')
    .run(n(ctx.params[0]), b.user_id, Number(b.amount));
  return getSettlement({ ...ctx, params: [String(b.trip_id)] });
}

function listChecklist(ctx) {
  return db.prepare('SELECT * FROM checklists WHERE trip_id=? ORDER BY sort_order').all(n(ctx.params[0]));
}

function addChecklist(ctx) {
  const b = ctx.body;
  const max = db.prepare('SELECT MAX(sort_order) m FROM checklists WHERE trip_id=?').get(n(ctx.params[0])).m || 0;
  const r = db.prepare('INSERT INTO checklists (trip_id,text,sort_order) VALUES (?,?,?)')
    .run(n(ctx.params[0]), b.text, max + 1);
  return db.prepare('SELECT * FROM checklists WHERE id=?').get(Number(r.lastInsertRowid));
}

function toggleChecklist(ctx) {
  const item = db.prepare('SELECT * FROM checklists WHERE id=?').get(n(ctx.params[0]));
  if (!item) throw new Error('清单项不存在');
  const done = ctx.body.done !== undefined ? ctx.body.done : (item.done ? 0 : 1);
  db.prepare('UPDATE checklists SET done=? WHERE id=?').run(done ? 1 : 0, item.id);
  return db.prepare('SELECT * FROM checklists WHERE id=?').get(item.id);
}

function deleteChecklist(ctx) {
  db.prepare('DELETE FROM checklists WHERE id=?').run(n(ctx.params[0]));
  return { deleted: true };
}

function listNotes(ctx) {
  return db.prepare(`SELECT * FROM notes WHERE user_id=? ORDER BY updated_at DESC`).all(ctx.userId);
}

function addNote(ctx) {
  const b = ctx.body;
  if (!b.title) throw new Error('缺少 title');
  const r = db.prepare('INSERT INTO notes (user_id,trip_id,title,body,day) VALUES (?,?,?,?,?)')
    .run(ctx.userId, b.trip_id ?? null, b.title, b.body || '', Math.max(1, Number(b.day) || 1));
  return db.prepare('SELECT * FROM notes WHERE id=?').get(Number(r.lastInsertRowid));
}

function updateNote(ctx) {
  const b = ctx.body;
  const item = db.prepare('SELECT * FROM notes WHERE id=? AND user_id=?').get(n(ctx.params[0]), ctx.userId);
  if (!item) throw new Error('备忘录不存在');
  db.prepare(`UPDATE notes SET title=?, body=?, day=?, updated_at=datetime('now') WHERE id=?`)
    .run(b.title ?? item.title, b.body ?? item.body,
      b.day === undefined ? item.day : Math.max(1, Number(b.day) || 1), item.id);
  return db.prepare('SELECT * FROM notes WHERE id=?').get(item.id);
}

function deleteNote(ctx) {
  const r = db.prepare('DELETE FROM notes WHERE id=? AND user_id=?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw new Error('备忘录不存在');
  return { deleted: true };
}

// ---------- 住宿（s08 添加住宿弹层）----------
// 一个行程一条住宿；meta 是给卡片展示用的文案，由后端按 address / city 生成，
// ljy 拿到后可直接 setData({ stay })，不必再在页面里拼。
function formatStay(s, city) {
  if (!s) return null;
  return {
    ...s,
    meta: s.address ? s.address + ' · 第 1 晚' : (city || '目的地') + '市区 · 第 1 晚'
  };
}

function getStay(ctx) {
  const trip = getTrip(ctx);   // 鉴权：确认是本人行程
  const s = db.prepare('SELECT * FROM stays WHERE trip_id = ?').get(n(ctx.params[0]));
  return formatStay(s, trip.city);
}

function saveStay(ctx) {
  getTrip(ctx);
  const b = ctx.body;
  const name = String(b.name || '').trim();
  if (!name) throw new Error('缺少 name');
  db.prepare(`INSERT INTO stays (trip_id, name, address, phone, note, lat, lng)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(trip_id) DO UPDATE SET
      name=excluded.name, address=excluded.address, phone=excluded.phone,
      note=excluded.note, lat=excluded.lat, lng=excluded.lng,
      updated_at=datetime('now')`)
    .run(n(ctx.params[0]), name, b.address || '', b.phone || '', b.note || '',
      numOrNull(b.lat), numOrNull(b.lng));
  return getStay(ctx);
}

function deleteStay(ctx) {
  getTrip(ctx);
  const r = db.prepare('DELETE FROM stays WHERE trip_id = ?').run(n(ctx.params[0]));
  return { deleted: r.changes > 0 };
}

// 助手：基于当前行程的简单规则回复；后续可替换为真实 LLM
function assistantChat(ctx) {
  const q = (ctx.body.question || '').trim();
  const tripId = ctx.body.trip_id;
  db.prepare('INSERT INTO assistant_messages (user_id,trip_id,role,content) VALUES (?,?,?,?)')
    .run(ctx.userId, tripId ?? null, 'user', q);
  let answer = '我可以帮你规划行程、查天气、推荐附近玩法。先把你想去的地方告诉我吧～';
  if (/天气/.test(q)) answer = '贵阳未来三天多云到晴，22~30℃，建议带伞和防晒。';
  else if (/吃什么|美食|餐厅/.test(q)) answer = '推荐青岩古镇卤猪脚、二七路小吃街丝娃娃，人均 30 元左右。';
  else if (/路线|怎么走|交通/.test(q)) answer = '当天路线：青岩古镇 → 甲秀楼，地铁 3 号线转公交可直达。';
  else if (/预算|花多少|多少钱/.test(q)) answer = '本次行程预算 3200 元，已记账 1945 元，剩余 1255 元。';
  db.prepare('INSERT INTO assistant_messages (user_id,trip_id,role,content) VALUES (?,?,?,?)')
    .run(ctx.userId, tripId ?? null, 'assistant', answer);
  return { answer };
}

function listAssistant(ctx) {
  return db.prepare(`SELECT role, content, created_at FROM assistant_messages
    WHERE user_id=? ORDER BY id`).all(ctx.userId);
}

// ---------- 路由表 ----------
// 每项：[方法, 正则, 需登录, handler]
const routes = [
  ['POST', /^\/api\/auth\/login$/, false, authLogin],

  ['GET',  /^\/api\/profile$/,         true,  getProfile],
  ['PUT',  /^\/api\/profile$/,         true,  updateProfile],

  ['GET',  /^\/api\/trips$/,           true,  listTrips],
  ['POST', /^\/api\/trips$/,           true,  createTrip],
  ['GET',  /^\/api\/trips\/(\d+)$/,    true,  getTrip],
  ['PUT',  /^\/api\/trips\/(\d+)$/,    true,  updateTrip],
  ['DELETE', /^\/api\/trips\/(\d+)$/,  true,  deleteTrip],
  ['GET',  /^\/api\/trips\/(\d+)\/days$/, true, listDays],

  // 住宿（Owner: zxj）—— ljy 的 s08 弹层由本地 storage 改为接口
  ['GET',    /^\/api\/trips\/(\d+)\/stay$/, true, getStay],
  ['PUT',    /^\/api\/trips\/(\d+)\/stay$/, true, saveStay],
  ['DELETE', /^\/api\/trips\/(\d+)\/stay$/, true, deleteStay],

  ['GET',  /^\/api\/days\/(\d+)\/items$/, true, listItems],
  ['POST', /^\/api\/days\/(\d+)\/items$/, true, addItem],

  ['GET',  /^\/api\/spots$/,           true,  listSpots],
  ['GET',  /^\/api\/spots\/(\d+)$/,    true,  getSpot],

  ['GET',  /^\/api\/favorites$/,       true,  listFavorites],
  ['POST', /^\/api\/favorites$/,       true,  addFavorite],
  ['DELETE', /^\/api\/favorites\/(\d+)$/, true, removeFavorite],

  ['GET',  /^\/api\/trips\/(\d+)\/budget$/, true, getBudget],
  ['GET',  /^\/api\/trips\/(\d+)\/expenses$/, true, listExpenses],
  ['POST', /^\/api\/trips\/(\d+)\/expenses$/, true, addExpense],
  ['DELETE', /^\/api\/expenses\/(\d+)$/, true, deleteExpense],
  ['GET',  /^\/api\/trips\/(\d+)\/settlement$/, true, getSettlement],
  ['POST', /^\/api\/expenses\/(\d+)\/splits$/, true, addSplit],

  ['GET',  /^\/api\/trips\/(\d+)\/checklist$/, true, listChecklist],
  ['POST', /^\/api\/trips\/(\d+)\/checklist$/, true, addChecklist],
  ['PUT',  /^\/api\/checklist\/(\d+)$/,   true, toggleChecklist],
  ['DELETE', /^\/api\/checklist\/(\d+)$/, true, deleteChecklist],

  ['GET',  /^\/api\/notes$/,           true,  listNotes],
  ['POST', /^\/api\/notes$/,           true,  addNote],
  ['PUT',  /^\/api\/notes\/(\d+)$/,    true,  updateNote],
  ['DELETE', /^\/api\/notes\/(\d+)$/,  true,  deleteNote],

  ['POST', /^\/api\/assistant\/chat$/, true,  assistantChat],
  ['GET',  /^\/api\/assistant\/messages$/, true, listAssistant],

  // 高德代理（Owner: zxj）—— key 只在后端，队友统一调这些接口
  ['GET',  /^\/api\/amap\/config$/,     true,  amap.config],
  ['GET',  /^\/api\/amap\/search$/,     true,  amap.search],
  ['GET',  /^\/api\/amap\/detail$/,     true,  amap.detail],
  ['GET',  /^\/api\/amap\/geocode$/,    true,  amap.geocode],
  ['GET',  /^\/api\/amap\/regeo$/,      true,  amap.regeo],
  ['GET',  /^\/api\/amap\/direction$/,  true,  amap.direction],
  ['GET',  /^\/api\/amap\/distance$/,   true,  amap.distance],
];

// 分发请求。返回 true 表示已处理
async function dispatch(req, res, pathname, query) {
  const method = req.method;
  for (const [m, re, needAuth, handler] of routes) {
    if (m !== method) continue;
    const match = pathname.match(re);
    if (!match) continue;
    try {
      const body = (method === 'POST' || method === 'PUT') ? await readBody(req) : {};
      let userId = null;
      if (needAuth) {
        const { userFromRequest } = require('./auth');
        userId = userFromRequest({ headers: req.headers, query });
        if (!userId) { fail(res, '未登录或 token 已过期', 401, 401); return true; }
      }
      const data = await handler({ params: match.slice(1), query, body, userId, req });
      ok(res, data);
    } catch (err) {
      fail(res, err.message || '服务器内部错误', 400, 400);
    }
    return true;
  }
  return false;
}

module.exports = { dispatch, routes };
