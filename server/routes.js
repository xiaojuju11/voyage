// 路由层 —— Voyage 全部业务接口
// 路由表：[方法, 路径正则, 是否需要登录, 处理函数]
// 处理函数签名：(ctx) => { data } 或直接抛错；ctx = { params, query, body, userId, req }

const { db } = require('./db');
const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');
const { login, isMockMode, userFromRequest } = require('./auth');
const { ok, fail, readBody } = require('./http-utils');
const amap = require('./amap');
const llm = require('./llm');
const xhsParser = require('./xhs-parser');
const { readNoteImages } = require('./xhs-vision');
const settlementCalc = require('./settlement-calc');
const routeOrder = require('./route-order');
const qrcode = require('./qrcode');
const cityGuides = require('./city-guides');
const config = require('./config');
const { AppError } = require('./errors');
// 日期函数直接复用前后端共享的 utils/date（有单测），不再各写一份
const { isoOf, parseISO, dayCount: dayCountBetween, todayStr } = require('../utils/date');
const { mapLimit } = require('../utils/pool');

const n = v => Number(v);
const numOrNull = v => {
  if (v === undefined || v === null || v === '') return null;
  const num = Number(v);
  return Number.isFinite(num) ? num : null;
};
const sanitizeCoordPair = (rawLat, rawLng) => {
  const lat = numOrNull(rawLat);
  const lng = numOrNull(rawLng);
  if (lat === null || lng === null || (lat === 0 && lng === 0)) return { lat: null, lng: null };
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) throw AppError.badRequest('经纬度超出有效范围');
  return { lat, lng };
};
const roundMoney = v => Math.round((Number(v) || 0) * 100) / 100;

// ---------- 事务 ----------
// 把「BEGIN → 执行 → COMMIT，出错 ROLLBACK」的样板收进一个函数，
// 7 处多步写入不再各写一遍 try/catch，也避免有人漏写 ROLLBACK。
function withTransaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------- 行程天数同步 ----------
// 新建行程时必须按日期范围生成 trip_days，否则「当日计划」页会空白；
// 改日期时同样要补新天、改已有天的日期；只有确定没有安排的空天才允许删掉，绝不误删用户数据。
const MAX_DAYS = 60;

function dayCount(startDate, endDate) {
  return Math.min(Math.max(dayCountBetween(startDate, endDate), 1), MAX_DAYS);
}

function syncDays(tripId, startDate, endDate, prune) {
  const total = dayCount(startDate, endDate);
  const start = parseISO(startDate);
  const existing = db.prepare('SELECT id, day_index FROM trip_days WHERE trip_id=?').all(tripId);

  const upsert = db.prepare(`INSERT INTO trip_days (trip_id, day_index, date) VALUES (?,?,?)
    ON CONFLICT(trip_id, day_index) DO UPDATE SET date=excluded.date`);
  for (let i = 1; i <= total; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    d.setDate(d.getDate() + (i - 1));
    upsert.run(tripId, i, isoOf(d));
  }

  // 缩短行程时若有安排或备忘，回滚整次日期修改。
  if (prune) {
    existing.filter(d => d.day_index > total).forEach(d => {
      const used = db.prepare('SELECT COUNT(*) AS c FROM day_items WHERE day_id=?').get(d.id).c;
      const note = db.prepare('SELECT 1 FROM notes WHERE trip_id=? AND day=?').get(tripId, d.day_index);
      if (used || note) throw AppError.conflict('第 ' + d.day_index + ' 天还有安排或备忘，请先移到保留的日期');
      db.prepare('DELETE FROM trip_days WHERE id=?').run(d.id);
    });
  }
  return total;
}

// ---------- 输入校验工具（边界处绝不信任客户端数据） ----------
function requiredText(v, label, maxLen = 200) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) throw AppError.badRequest('缺少' + label);
  if (s.length > maxLen) throw AppError.badRequest(label + '不能超过 ' + maxLen + ' 字');
  return s;
}
function positiveAmount(v) {
  const amount = Number(v);
  if (!Number.isSafeInteger(Math.round(amount * 100)) || amount < 0.01 || Math.round(amount * 100) / 100 !== amount) throw AppError.badRequest('金额必须大于 0，最多两位小数');
  return Math.round(amount * 100) / 100; // 保留两位小数，避免浮点误差
}
function validDate(v, label) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !parseISO(s)) {
    throw AppError.badRequest(label + '格式应为 YYYY-MM-DD');
  }
  return s;
}

// ---------- 分页 ----------
// 约定：列表接口统一返回 { list, total, limit, offset, hasMore }。
// 不传 limit 时不截断（limit 回填成 total），老调用方只看 total 也能拿到全量，行为可预期；
// 传了才真正分页，避免「默认只返回 20 条」把已有页面的数据静默截断。
const PAGE_DEFAULT = 20;
const PAGE_MAX = 100;

function pageParams(query) {
  const q = query || {};
  const hasLimit = q.limit !== undefined && q.limit !== '';
  const rawLimit = Number(q.limit);
  const limit = hasLimit && Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.floor(rawLimit), 1), PAGE_MAX)
    : null;
  const rawOffset = Number(q.offset);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset, paged: limit !== null };
}

// 把「查好的行 / 总数」组装成统一的分页结构
function pageResult(rows, total, params, defaultLimit) {
  const limit = params.paged ? params.limit : (defaultLimit || total);
  return {
    list: rows,
    total,
    limit,
    offset: params.offset,
    hasMore: params.offset + rows.length < total
  };
}

// ---------- 归属校验（防止越权操作他人数据）----------
// 这些子表没有 user_id，但都能沿 trip_id / day_id 回溯到 trips.user_id。
// 所有按 id 改删的子表资源都必须先过这一关，否则登录用户猜 id 就能操作别人的数据。
function assertTripOwner(tripId, userId) {
  const row = db.prepare('SELECT user_id FROM trips WHERE id=? AND deleted_at IS NULL').get(n(tripId));
  if (!row) throw AppError.notFound('行程不存在');
  if (row.user_id !== userId) throw AppError.forbidden('无权操作该行程数据');
  return row;
}
function assertExpenseOwner(expenseId, userId) {
  const row = db.prepare('SELECT e.*, t.user_id FROM expenses e JOIN trips t ON t.id=e.trip_id WHERE e.id=?').get(n(expenseId));
  if (!row) throw AppError.notFound('账目不存在');
  if (row.user_id !== userId) throw AppError.forbidden('无权操作该账目');
  return row;
}
function assertChecklistOwner(itemId, userId) {
  const row = db.prepare('SELECT c.*, t.user_id FROM checklists c JOIN trips t ON t.id=c.trip_id WHERE c.id=?').get(n(itemId));
  if (!row) throw AppError.notFound('清单项不存在');
  if (row.user_id !== userId) throw AppError.forbidden('无权操作该清单项');
  return row;
}
function assertDayItemOwner(itemId, userId) {
  const row = db.prepare('SELECT i.*, t.user_id FROM day_items i JOIN trip_days d ON d.id=i.day_id JOIN trips t ON t.id=d.trip_id WHERE i.id=?').get(n(itemId));
  if (!row) throw AppError.notFound('安排不存在');
  if (row.user_id !== userId) throw AppError.forbidden('无权操作该安排');
  return row;
}

// ---------- 各业务处理函数 ----------

async function authLogin(ctx) {
  const result = await login(ctx.body.code);
  return { ...result, mockMode: isMockMode };
}

const AVATAR_DIR = config.AVATAR_DIR;
const AVATAR_PREFIX = '/uploads/avatars/';
const AVATAR_NAME_RE = /^[a-zA-Z0-9_-]+\.(jpg|png|webp|gif)$/;
const AVATAR_MAX_BYTES = 600 * 1024;
const ITEM_MEDIA_DIR = config.ITEM_MEDIA_DIR;
const ITEM_MEDIA_PREFIX = '/uploads/items/';
const ITEM_MAX_IMAGES = 4;

function isAllowedItemImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  if (s.startsWith(ITEM_MEDIA_PREFIX)) return AVATAR_NAME_RE.test(s.slice(ITEM_MEDIA_PREFIX.length));
  return /^(?:https?|cloud):\/\/[^\s"'<>]{1,1000}$/i.test(s);
}

function parseImagesJson(raw, maxCount = ITEM_MAX_IMAGES) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(isAllowedItemImageUrl).slice(0, maxCount);
  try {
    const arr = JSON.parse(String(raw));
    return Array.isArray(arr) ? arr.filter(isAllowedItemImageUrl).slice(0, maxCount) : [];
  } catch {
    return [];
  }
}

function sanitizeImagesInput(raw, maxCount = ITEM_MAX_IMAGES) {
  if (!Array.isArray(raw)) throw AppError.badRequest('images 必须是数组');
  const out = [];
  for (const item of raw) {
    const s = String(item || '').trim().slice(0, 1000);
    if (!s) continue;
    if (!isAllowedItemImageUrl(s)) throw AppError.badRequest('包含无效的图片备注地址');
    if (!out.includes(s)) out.push(s);
    if (out.length >= maxCount) break;
  }
  return out;
}

function formatDayItem(row) {
  if (!row) return row;
  return {
    ...row,
    images: parseImagesJson(row.images),
    checked_in_at: row.checked_in_at || '',
    checkin_lat: row.checkin_lat ?? null,
    checkin_lng: row.checkin_lng ?? null,
    checkin_note: row.checkin_note || '',
    checkin_post_id: row.checkin_post_id ?? null
  };
}

function uploadItemImage(ctx) {
  const raw = String((ctx.body && ctx.body.dataUrl) || '').trim();
  const match = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!match) throw AppError.badRequest('请上传 PNG / JPG / WebP / GIF 格式的图片');
  const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  if (!buf.length) throw AppError.badRequest('图片内容为空');
  if (buf.length > AVATAR_MAX_BYTES) throw AppError.badRequest('单张图片请不超过 600KB');
  const ext = detectImageExt(buf);
  if (!ext) throw AppError.badRequest('文件不是有效的图片格式');

  fs.mkdirSync(ITEM_MEDIA_DIR, { recursive: true });
  const filename = `${ctx.userId}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(ITEM_MEDIA_DIR, filename), buf);
  return { url: ITEM_MEDIA_PREFIX + filename };
}

function detectImageExt(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
      buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) return 'png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buf.subarray(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function removeLocalAvatarFile(avatarUrl) {
  if (typeof avatarUrl !== 'string' || !avatarUrl.startsWith(AVATAR_PREFIX)) return;
  const filename = avatarUrl.slice(AVATAR_PREFIX.length);
  if (!AVATAR_NAME_RE.test(filename)) return;
  try {
    const filePath = path.join(AVATAR_DIR, filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function isAllowedAvatarUrl(url) {
  if (!url) return true;
  if (url.startsWith(AVATAR_PREFIX)) return AVATAR_NAME_RE.test(url.slice(AVATAR_PREFIX.length));
  return /^(?:https?|cloud):\/\/[^\s"'<>]{1,1000}$/i.test(url);
}

function getProfile(ctx) {
  const u = db.prepare('SELECT id, nickname, avatar, bio, created_at FROM users WHERE id = ?').get(ctx.userId);
  if (!u) throw AppError.notFound('用户不存在');
  const tripCount = db.prepare('SELECT COUNT(*) AS c FROM trips WHERE user_id = ? AND deleted_at IS NULL').get(ctx.userId).c;
  const publishedCount = db.prepare('SELECT COUNT(*) AS c FROM trips WHERE user_id = ? AND deleted_at IS NULL AND is_public = 1').get(ctx.userId).c;
  const trashedCount = db.prepare('SELECT COUNT(*) AS c FROM trips WHERE user_id = ? AND deleted_at IS NOT NULL').get(ctx.userId).c;
  const favCount = db.prepare('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?').get(ctx.userId).c;
  const likesReceived = db.prepare(`SELECT COUNT(*) AS c FROM trip_likes l
    JOIN trips t ON t.id = l.trip_id WHERE t.user_id = ? AND t.deleted_at IS NULL`).get(ctx.userId).c;
  return {
    ...u,
    bio: u.bio || '',
    stats: {
      trips: tripCount,
      published: publishedCount,
      trashed: trashedCount,
      favorites: favCount,
      likes: likesReceived
    }
  };
}

function updateProfile(ctx) {
  const b = ctx.body;
  if (b.nickname !== undefined) {
    const nickname = requiredText(b.nickname, '昵称', 30);
    db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(nickname, ctx.userId);
  }
  if (b.bio !== undefined) {
    const bio = String(b.bio || '').trim().slice(0, 120);
    db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(bio, ctx.userId);
  }
  if (b.avatar !== undefined) {
    const avatar = String(b.avatar || '').trim().slice(0, 1000);
    if (!isAllowedAvatarUrl(avatar)) throw AppError.badRequest('头像地址无效');
    const prev = db.prepare('SELECT avatar FROM users WHERE id = ?').get(ctx.userId);
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatar, ctx.userId);
    if (prev && prev.avatar && prev.avatar !== avatar) removeLocalAvatarFile(prev.avatar);
  }
  return getProfile(ctx);
}

function uploadAvatar(ctx) {
  const raw = String((ctx.body && ctx.body.dataUrl) || '').trim();
  const match = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(raw);
  if (!match) throw AppError.badRequest('请上传 PNG / JPG / WebP / GIF 格式的头像图片');
  const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  if (!buf.length) throw AppError.badRequest('头像图片内容为空');
  if (buf.length > AVATAR_MAX_BYTES) throw AppError.badRequest('图片太大，请换一张不超过 600KB 的图片');
  const ext = detectImageExt(buf);
  if (!ext) throw AppError.badRequest('文件不是有效的图片格式');

  fs.mkdirSync(AVATAR_DIR, { recursive: true });
  const filename = `${ctx.userId}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const fullPath = path.join(AVATAR_DIR, filename);
  fs.writeFileSync(fullPath, buf);

  const prev = db.prepare('SELECT avatar FROM users WHERE id = ?').get(ctx.userId);
  const nextUrl = AVATAR_PREFIX + filename;
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(nextUrl, ctx.userId);
  if (prev && prev.avatar && prev.avatar !== nextUrl) removeLocalAvatarFile(prev.avatar);
  return getProfile(ctx);
}

// 本行程的参与人：本人 ∪ 行程成员表 ∪ 付过款的人 ∪ 被分摊过的人 ∪ 结算还款人。
// 记账选分摊人、结算展示都靠它，避免把全站用户都暴露出来。
// 只依赖 tripId 与 ownerId 两个值，调用方不必为它专门构造 { id, user_id } 临时对象。
function tripMemberIds(tripId, ownerId) {
  const ids = new Set([ownerId]);
  db.prepare('SELECT user_id FROM trip_members WHERE trip_id=?')
    .all(tripId).forEach(r => ids.add(r.user_id));
  db.prepare('SELECT DISTINCT payer_id FROM expenses WHERE trip_id=? AND payer_id IS NOT NULL')
    .all(tripId).forEach(r => ids.add(r.payer_id));
  db.prepare(`SELECT DISTINCT s.user_id FROM expense_splits s
    JOIN expenses e ON e.id=s.expense_id WHERE e.trip_id=?`).all(tripId)
    .forEach(r => ids.add(r.user_id));
  db.prepare('SELECT from_user_id, to_user_id FROM settlement_payments WHERE trip_id=?')
    .all(tripId).forEach(r => { ids.add(r.from_user_id); ids.add(r.to_user_id); });
  return ids;
}

function listMembers(ctx) {
  const trip = getTrip(ctx);
  const ids = [...tripMemberIds(trip.id, trip.user_id)];
  const rows = ids.length
    ? db.prepare(`SELECT id, nickname FROM users WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids)
    : [];
  return rows.map(u => ({
    id: u.id,
    nickname: u.nickname || ('成员' + u.id),
    is_owner: u.id === trip.user_id,
    is_me: u.id === ctx.userId
  }));
}

// 为行程添加旅伴：输入昵称即可创建轻量旅伴账号并绑定到 trip_members，让新建行程也能多人 AA 分摊
function addMember(ctx) {
  const trip = getTrip(ctx);
  const nickname = requiredText(ctx.body.nickname, '旅伴昵称', 30);
  const existingIds = [...tripMemberIds(trip.id, trip.user_id)];
  const dup = existingIds.length && db.prepare(
    `SELECT id FROM users WHERE id IN (${existingIds.map(() => '?').join(',')}) AND nickname=?`
  ).get(...existingIds, nickname);
  if (dup) throw AppError.conflict('该旅伴已在行程中');

  let memberId = null;
  withTransaction(() => {
    // 复用默认的「旅伴」开发占位账号（若存在且尚未加入本行程）
    if (nickname === '旅伴') {
      const def = db.prepare("SELECT id FROM users WHERE openid='mock-dev-user-2'").get();
      if (def && !existingIds.includes(def.id)) memberId = def.id;
    }
    if (!memberId) {
      const openid = 'companion-' + trip.id + '-' + crypto.randomBytes(4).toString('hex');
      const r = db.prepare('INSERT INTO users (openid, nickname) VALUES (?, ?)').run(openid, nickname);
      memberId = Number(r.lastInsertRowid);
    }
    db.prepare('INSERT OR IGNORE INTO trip_members (trip_id, user_id) VALUES (?, ?)').run(trip.id, memberId);
  });

  return {
    member: { id: memberId, nickname, is_owner: false, is_me: false },
    members: listMembers(ctx)
  };
}

function removeMember(ctx) {
  const trip = getTrip(ctx);
  const uid = n(ctx.params[1]);
  if (!Number.isInteger(uid) || uid <= 0) throw AppError.badRequest('成员 id 无效');
  if (uid === trip.user_id) throw AppError.badRequest('行程创建者不可移除');

  const usedInExp = db.prepare('SELECT 1 FROM expenses WHERE trip_id=? AND payer_id=? LIMIT 1').get(trip.id, uid);
  const usedInSplit = db.prepare(`SELECT 1 FROM expense_splits s JOIN expenses e ON e.id=s.expense_id
    WHERE e.trip_id=? AND s.user_id=? LIMIT 1`).get(trip.id, uid);
  const usedInPay = db.prepare('SELECT 1 FROM settlement_payments WHERE trip_id=? AND (from_user_id=? OR to_user_id=?) LIMIT 1')
    .get(trip.id, uid, uid);
  if (usedInExp || usedInSplit || usedInPay) {
    throw AppError.badRequest('该成员已有账目或结算记录，不能移除');
  }

  db.prepare('DELETE FROM trip_members WHERE trip_id=? AND user_id=?').run(trip.id, uid);
  return listMembers(ctx);
}

function listTrips(ctx) {
  const status = ctx.query.status ? String(ctx.query.status) : '';
  const onlyPublic = ctx.query.public === '1' || ctx.query.public === 'true';
  const sql = onlyPublic
    ? 'SELECT * FROM trips WHERE user_id = ? AND deleted_at IS NULL AND is_public = 1 ORDER BY published_at DESC, id DESC'
    : 'SELECT * FROM trips WHERE user_id = ? AND deleted_at IS NULL ORDER BY start_date DESC';
  const rows = db.prepare(sql).all(ctx.userId)
    .map(t => ({ ...t, status: deriveTripStatus(t.start_date, t.end_date) }));
  return status ? rows.filter(t => t.status === status) : rows;
}

function getTrip(ctx) {
  const t = db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(n(ctx.params[0]), ctx.userId);
  if (!t) throw AppError.notFound('行程不存在');
  if (!t.cover && t.city && amap.keyConfigured()) {
    const days = db.prepare('SELECT id FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(t.id);
    const items = days.length
      ? db.prepare(`SELECT i.name, i.category FROM day_items i JOIN trip_days d ON d.id = i.day_id
          WHERE d.trip_id = ? ORDER BY d.day_index, i.sort_order, i.id`).all(t.id)
      : [];
    const hint = firstScenicSpotName([{ items }]);
    backfillTripCoverIfEmpty(t.id, t.city, hint);
  }
  return { ...t, status: deriveTripStatus(t.start_date, t.end_date) };
}

function checkTripInput(b) {
  const title = requiredText(b.title, '行程标题', 100);
  const city = requiredText(b.city, '目的地', 100);
  const startDate = validDate(b.start_date, '开始日期');
  const endDate = validDate(b.end_date, '结束日期');
  if (endDate < startDate) throw AppError.badRequest('结束日期不能早于开始日期');
  if (dayCountBetween(startDate, endDate) > MAX_DAYS) throw AppError.badRequest('单次行程最多 ' + MAX_DAYS + ' 天');
  const budget = Number(b.budget || 0);
  if (!Number.isFinite(budget) || budget < 0) throw AppError.badRequest('预算不能为负数');
  return { title, city, startDate, endDate, budget };
}

function deriveTripStatus(startDate, endDate) {
  const today = isoOf(new Date());
  if (endDate < today) return 'past';
  if (startDate <= today && today <= endDate) return 'ongoing';
  return 'upcoming';
}

// 自动为目的地城市/核心景点匹配真实地标封面图（本地景点库优先 → 高德景点实图 → 空字符串回退中性风景）
const cityCoverCache = new Map();
const coverBackfillRunning = new Set();

function firstScenicSpotName(days) {
  if (!Array.isArray(days)) return '';
  const skipRe = /站$|机场|码头|酒店|住宿|宾馆|民宿|客栈|餐厅|面线糊|沙茶面|火锅|晚餐|午餐|早餐|返程|漫步|步行街|骑行/;
  for (const d of days) {
    const items = d && Array.isArray(d.items) ? d.items : [];
    const hit = items.find(it => {
      if (!it || !it.name) return false;
      const cat = String(it.category || '').trim();
      const name = String(it.name || '').trim();
      if (skipRe.test(name)) return false;
      return /景点|风景|名胜|古迹|公园|博物馆|乐园/.test(cat);
    });
    if (hit) return String(hit.name).trim();
  }
  return '';
}

function normalizeSpotMatch(text) {
  return String(text || '').replace(/风景名胜区|风景区|旅游区|景区|公园|遗址/g, '').replace(/\s+/g, '').trim();
}

async function resolveCityCover(rawCity, rawSpotHint) {
  const city = String(rawCity || '').trim().replace(/市$/, '');
  const spotHint = String(rawSpotHint || '').trim();
  if (!city || city === '旅行地') return '';
  const cacheKey = spotHint ? `${city}::${spotHint}` : city;
  if (cityCoverCache.has(cacheKey)) return cityCoverCache.get(cacheKey);

  try {
    if (spotHint) {
      const spotRow = db.prepare(`SELECT cover FROM spots
        WHERE (city = ? OR city = ?) AND name LIKE ? AND cover LIKE 'https://%'
        ORDER BY rating DESC, id ASC LIMIT 1`).get(city, city + '市', `%${spotHint}%`);
      if (spotRow && spotRow.cover) {
        cityCoverCache.set(cacheKey, spotRow.cover);
        return spotRow.cover;
      }
    } else {
      const dbRow = db.prepare(`SELECT cover FROM spots
        WHERE (city = ? OR city = ?) AND cover LIKE 'https://%'
        ORDER BY rating DESC, id ASC LIMIT 1`).get(city, city + '市');
      if (dbRow && dbRow.cover) {
        cityCoverCache.set(cacheKey, dbRow.cover);
        return dbRow.cover;
      }
    }
  } catch (e) {}

  if (!amap.keyConfigured()) return '';

  const guide = cityGuides.findGuide(city);
  const landmark = guide ? (cityGuides.guideSpots(guide)[0] || '') : '';
  const queries = [];
  // 具体景点：允许全类型检索（覆盖博物馆/古迹/建筑等），且强制要求名称匹配，绝不误用无关景点图
  if (spotHint) queries.push({ keyword: `${city} ${spotHint}`, target: spotHint, strict: true, allTypes: '1' });
  if (landmark && landmark !== spotHint) queries.push({ keyword: `${city} ${landmark}`, target: landmark, strict: false });
  if (!queries.length) queries.push({ keyword: `${city} 旅游景点`, target: '', strict: false });
  else if (spotHint) queries.push({ keyword: `${city} 旅游景点`, target: '', strict: false });

  for (const q of queries) {
    const targetNorm = normalizeSpotMatch(q.target);
    try {
      const res = await Promise.race([
        amap.search({ query: { keyword: q.keyword, scenic: '1', allTypes: q.allTypes, page: 1 } }),
        new Promise(resolve => setTimeout(() => resolve(null), 8000))
      ]);
      const junkSubPoi = /停车场|地下车库|出入口|检票|售票处?|卫生间|厕所|公交站|地铁站|[东西南北正]门$|入口$|出口$/;
      const matchRank = (p) => {
        if (!targetNorm) return 0;
        const name = normalizeSpotMatch(p.name);
        if (!name) return 0;
        if (name === targetNorm) return 2;
        if (name.includes(targetNorm) || targetNorm.includes(name)) return 1;
        return 0;
      };
      let list = (res && Array.isArray(res.list) ? res.list : [])
        .map((p, idx) => ({ p, idx, rank: matchRank(p) }))
        .filter(({ p }) => p && !junkSubPoi.test(String(p.name || '')) && Array.isArray(p.photos) && p.photos.length && /^https:\/\//i.test(p.photos[0].url));
      if (q.strict) list = list.filter(x => x.rank > 0);
      list.sort((a, b) => {
        if (a.rank !== b.rank) return b.rank - a.rank;
        const aOfficial = /store\.is\.autonavi\.com/i.test(a.p.photos[0].url) ? 1 : 0;
        const bOfficial = /store\.is\.autonavi\.com/i.test(b.p.photos[0].url) ? 1 : 0;
        if (aOfficial !== bOfficial) return bOfficial - aOfficial;
        if (a.idx !== b.idx) return a.idx - b.idx;
        return (b.p.rating || 0) - (a.p.rating || 0);
      });
      const url = list[0] ? list[0].p.photos[0].url : '';
      if (url) {
        if (cityCoverCache.size >= 200) cityCoverCache.delete(cityCoverCache.keys().next().value);
        cityCoverCache.set(cacheKey, url);
        return url;
      }
    } catch (e) {}
  }
  return '';
}

function backfillTripCoverIfEmpty(tripId, city, spotHint) {
  const tid = Number(tripId);
  if (!tid || !city || coverBackfillRunning.has(tid)) return;
  coverBackfillRunning.add(tid);
  resolveCityCover(city, spotHint)
    .then(url => {
      if (!url) return;
      db.prepare("UPDATE trips SET cover = ? WHERE id = ? AND (cover IS NULL OR cover = '')").run(url, tid);
    })
    .catch(() => {})
    .finally(() => { coverBackfillRunning.delete(tid); });
}

async function createTrip(ctx, initialPlan = null) {
  const b = ctx.body;
  const v = checkTripInput(b);
  const status = b.status || deriveTripStatus(v.startDate, v.endDate);
  const { lat, lng } = sanitizeCoordPair(b.lat, b.lng);
  const spotHint = initialPlan && Array.isArray(initialPlan.days) ? firstScenicSpotName(initialPlan.days) : '';
  const cover = String(b.cover || '').trim() || await resolveCityCover(v.city, spotHint);
  return withTransaction(() => {
    const r = db.prepare(`INSERT INTO trips (user_id,title,city,start_date,end_date,transport,cover,budget,status,lat,lng)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(ctx.userId, v.title, v.city, v.startDate, v.endDate,
        b.transport || '', cover, v.budget, status,
        lat, lng);
    // 按日期范围生成每天的记录，保证「当日计划」页开箱即有 D1/D2/D3
    syncDays(Number(r.lastInsertRowid), v.startDate, v.endDate, false);
    const trip = getTrip({ ...ctx, params: [String(r.lastInsertRowid)] });
    if (initialPlan) {
      const { days, coords } = initialPlan;
      const { created } = insertPlan(trip.id, days, coords);
      if (created !== days.reduce((sum, day) => sum + day.items.length, 0)) {
        throw AppError.badRequest('部分安排无效，未创建行程');
      }
    }
    return trip;
  });
}

async function updateTrip(ctx) {
  const id = n(ctx.params[0]);
  const cur = getTrip(ctx);
  const b = ctx.body;
  // 合并后用统一规则校验，避免部分更新绕过日期/金额检查
  const v = checkTripInput({ ...cur, ...b });
  const datesChanged = v.startDate !== cur.start_date || v.endDate !== cur.end_date;
  const cityChanged = v.city !== cur.city;
  const status = b.status !== undefined
    ? b.status
    : (datesChanged ? deriveTripStatus(v.startDate, v.endDate) : cur.status);
  const { lat, lng } = b.lat !== undefined || b.lng !== undefined || cityChanged
    ? sanitizeCoordPair(b.lat, b.lng) : cur;
  let cover = b.cover !== undefined ? String(b.cover || '').trim() : (cur.cover || '');
  if (b.cover === undefined && (cityChanged || !cover)) {
    const resolved = await resolveCityCover(v.city);
    if (resolved) cover = resolved;
    else if (cityChanged) cover = '';
  }
  return withTransaction(() => {
    db.prepare(`UPDATE trips SET title=?,city=?,start_date=?,end_date=?,transport=?,cover=?,budget=?,status=?,lat=?,lng=?
      WHERE id=? AND user_id=?`).run(v.title, v.city, v.startDate, v.endDate,
        b.transport ?? cur.transport, cover, v.budget, status,
        lat, lng, id, ctx.userId);
    // 只有日期改了才同步天数，避免改预算/标题时顺手改动现有行程天数
    if (datesChanged) syncDays(id, v.startDate, v.endDate, true);
    return getTrip(ctx);
  });
}

function deleteTrip(ctx) {
  const r = db.prepare("UPDATE trips SET deleted_at = datetime('now'), is_public = 0 WHERE id = ? AND user_id = ? AND deleted_at IS NULL")
    .run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw AppError.notFound('行程不存在');
  return { deleted: true, trashed: true };
}

function listTrash(ctx) {
  const rows = db.prepare(`SELECT t.*,
      (SELECT COUNT(*) FROM trip_days d WHERE d.trip_id = t.id) AS day_count,
      (SELECT COUNT(*) FROM day_items i JOIN trip_days d ON d.id = i.day_id WHERE d.trip_id = t.id) AS item_count
    FROM trips t
    WHERE t.user_id = ? AND t.deleted_at IS NOT NULL
    ORDER BY t.deleted_at DESC, t.id DESC`).all(ctx.userId);
  return rows.map(t => ({ ...t, status: deriveTripStatus(t.start_date, t.end_date) }));
}

function restoreTrip(ctx) {
  const id = n(ctx.params[0]);
  const r = db.prepare('UPDATE trips SET deleted_at = NULL WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
    .run(id, ctx.userId);
  if (!r.changes) throw AppError.notFound('回收站中未找到该行程');
  return getTrip(ctx);
}

function permanentDeleteTrip(ctx) {
  const r = db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw AppError.notFound('行程不存在');
  return { deleted: true, permanent: true };
}

// ---------- 攻略广场（发布 / 浏览 / 点赞 / 一键抄作业） ----------
function publishTrip(ctx) {
  const trip = getTrip(ctx);
  const b = ctx.body || {};
  const isPublic = b.public === undefined ? (trip.is_public ? 0 : 1) : (b.public ? 1 : 0);
  const summary = b.summary !== undefined
    ? String(b.summary || '').trim().slice(0, 160)
    : (trip.guide_summary || '');
  if (isPublic) {
    const itemCount = db.prepare(`SELECT COUNT(*) AS c FROM day_items i
      JOIN trip_days d ON d.id = i.day_id WHERE d.trip_id = ?`).get(trip.id).c;
    if (!itemCount) throw AppError.badRequest('请先添加至少 1 个行程安排再发布到攻略广场');
  }
  db.prepare(`UPDATE trips SET is_public = ?, published_at = CASE WHEN ? = 1 THEN COALESCE(published_at, datetime('now')) ELSE NULL END,
      guide_summary = ? WHERE id = ? AND user_id = ?`).run(isPublic, isPublic, summary, trip.id, ctx.userId);
  return getTrip(ctx);
}

function optionalUserId(ctx) {
  try {
    const uid = userFromRequest({ headers: ctx.req.headers, query: ctx.query });
    if (uid && db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) return uid;
  } catch (e) {}
  return null;
}

function listGuides(ctx) {
  const viewerId = optionalUserId(ctx);
  const city = String(ctx.query.city || '').trim();
  const keyword = String(ctx.query.keyword || '').trim();
  const limit = Math.min(Math.max(Number(ctx.query.limit) || 20, 1), 50);
  const offset = Math.max(Number(ctx.query.offset) || 0, 0);

  const cityRows = db.prepare(`SELECT DISTINCT city FROM trips
    WHERE is_public = 1 AND deleted_at IS NULL AND city != '' ORDER BY city`).all();
  const cities = cityRows.map(r => r.city);

  const where = ['t.is_public = 1', 't.deleted_at IS NULL'];
  const params = [];
  if (city) {
    where.push('t.city = ?');
    params.push(city);
  }
  if (keyword) {
    where.push('(t.title LIKE ? OR t.city LIKE ? OR t.guide_summary LIKE ?)');
    const like = '%' + keyword + '%';
    params.push(like, like, like);
  }
  const whereSql = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS c FROM trips t WHERE ${whereSql}`).get(...params).c;

  const rows = db.prepare(`SELECT t.id, t.user_id, t.title, t.city, t.cover, t.start_date, t.end_date,
      t.guide_summary, t.copy_count, t.published_at,
      u.nickname AS author_name, u.avatar AS author_avatar,
      (SELECT COUNT(*) FROM trip_days d WHERE d.trip_id = t.id) AS day_count,
      (SELECT COUNT(*) FROM day_items i JOIN trip_days d ON d.id = i.day_id WHERE d.trip_id = t.id) AS item_count,
      (SELECT COUNT(*) FROM trip_likes l WHERE l.trip_id = t.id) AS like_count
    FROM trips t LEFT JOIN users u ON u.id = t.user_id
    WHERE ${whereSql}
    ORDER BY like_count DESC, t.published_at DESC, t.id DESC
    LIMIT ? OFFSET ?`).all(...params, limit, offset);

  const likedSet = new Set();
  if (viewerId && rows.length) {
    const ids = rows.map(r => r.id);
    db.prepare(`SELECT trip_id FROM trip_likes WHERE user_id = ? AND trip_id IN (${ids.map(() => '?').join(',')})`)
      .all(viewerId, ...ids).forEach(r => likedSet.add(r.trip_id));
  }

  const list = rows.map(r => ({
    id: r.id,
    title: r.title,
    city: r.city,
    cover: r.cover || '',
    summary: r.guide_summary || '',
    start_date: r.start_date,
    end_date: r.end_date,
    day_count: r.day_count || Math.max(1, dayCountBetween(r.start_date, r.end_date)),
    item_count: r.item_count || 0,
    like_count: r.like_count || 0,
    copy_count: r.copy_count || 0,
    liked_by_me: likedSet.has(r.id),
    is_mine: viewerId !== null && r.user_id === viewerId,
    author_name: r.author_name || '旅行者',
    author_avatar: r.author_avatar || '',
    published_at: r.published_at || ''
  }));

  return { list, total, cities, hasMore: offset + list.length < total };
}

function getGuide(ctx) {
  const viewerId = optionalUserId(ctx);
  const id = n(ctx.params[0]);
  const r = db.prepare(`SELECT t.id, t.user_id, t.title, t.city, t.cover, t.transport, t.start_date, t.end_date,
      t.guide_summary, t.copy_count, t.published_at,
      u.nickname AS author_name, u.avatar AS author_avatar, u.bio AS author_bio,
      (SELECT COUNT(*) FROM trip_likes l WHERE l.trip_id = t.id) AS like_count
    FROM trips t LEFT JOIN users u ON u.id = t.user_id
    WHERE t.id = ? AND t.is_public = 1 AND t.deleted_at IS NULL`).get(id);
  if (!r) throw AppError.notFound('攻略不存在或已下架');

  const days = db.prepare('SELECT id, day_index, date, weather, temp FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(r.id);
  const items = db.prepare(`SELECT i.day_id, i.time, i.name, i.category, i.note, i.duration, i.lat, i.lng, i.images
    FROM day_items i JOIN trip_days d ON d.id = i.day_id
    WHERE d.trip_id = ? ORDER BY i.day_id, i.sort_order, i.id`).all(r.id);
  const byDay = new Map();
  items.forEach(it => {
    if (!byDay.has(it.day_id)) byDay.set(it.day_id, []);
    byDay.get(it.day_id).push({
      time: it.time || '',
      name: it.name,
      category: it.category || '',
      note: it.note || '',
      duration: it.duration || '',
      lat: it.lat ?? null,
      lng: it.lng ?? null,
      images: parseImagesJson(it.images)
    });
  });
  const liked = !!(viewerId && db.prepare('SELECT 1 FROM trip_likes WHERE trip_id = ? AND user_id = ?').get(r.id, viewerId));

  return {
    id: r.id,
    title: r.title,
    city: r.city,
    cover: r.cover || '',
    transport: r.transport || '',
    summary: r.guide_summary || '',
    start_date: r.start_date,
    end_date: r.end_date,
    day_count: days.length,
    item_count: items.length,
    like_count: r.like_count || 0,
    copy_count: r.copy_count || 0,
    liked_by_me: liked,
    is_mine: viewerId !== null && r.user_id === viewerId,
    author_name: r.author_name || '旅行者',
    author_avatar: r.author_avatar || '',
    author_bio: r.author_bio || '',
    published_at: r.published_at || '',
    days: days.map(d => {
      const dayItems = byDay.get(d.id) || [];
      return {
        day_index: d.day_index,
        date: d.date,
        route: buildDayRoute(dayItems),
        items: dayItems
      };
    })
  };
}

function toggleGuideLike(ctx) {
  const id = n(ctx.params[0]);
  const exists = db.prepare('SELECT 1 FROM trips WHERE id = ? AND is_public = 1 AND deleted_at IS NULL').get(id);
  if (!exists) throw AppError.notFound('攻略不存在或已下架');
  const cur = db.prepare('SELECT id FROM trip_likes WHERE trip_id = ? AND user_id = ?').get(id, ctx.userId);
  let liked = false;
  if (cur) {
    db.prepare('DELETE FROM trip_likes WHERE id = ?').run(cur.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO trip_likes (trip_id, user_id) VALUES (?, ?)').run(id, ctx.userId);
    liked = true;
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM trip_likes WHERE trip_id = ?').get(id).c;
  return { liked, like_count: likeCount };
}

function copyGuide(ctx) {
  const id = n(ctx.params[0]);
  const src = db.prepare('SELECT * FROM trips WHERE id = ? AND is_public = 1 AND deleted_at IS NULL').get(id);
  if (!src) throw AppError.notFound('攻略不存在或已下架');

  const srcDays = db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(src.id);
  const srcItems = db.prepare(`SELECT i.*, d.day_index FROM day_items i
    JOIN trip_days d ON d.id = i.day_id WHERE d.trip_id = ? ORDER BY d.day_index, i.sort_order, i.id`).all(src.id);

  const dayCount = Math.max(1, srcDays.length || dayCountBetween(src.start_date, src.end_date));
  const rawStart = ctx.body && ctx.body.start_date ? String(ctx.body.start_date).trim() : '';
  const startDate = rawStart ? validDate(rawStart, '出发日期') : isoOf(new Date(Date.now() + 86400000));
  const startDt = parseISO(startDate);
  const endDt = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + dayCount - 1);
  const endDate = isoOf(endDt);
  const title = String((ctx.body && ctx.body.title) || '').trim().slice(0, 100) || (src.title + '（我的行程）').slice(0, 100);
  const status = deriveTripStatus(startDate, endDate);

  return withTransaction(() => {
    const r = db.prepare(`INSERT INTO trips (user_id, title, city, start_date, end_date, transport, cover, budget, status, lat, lng)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`).run(
      ctx.userId, title, src.city, startDate, endDate, src.transport || '', src.cover || '', status, src.lat ?? null, src.lng ?? null
    );
    const newTripId = Number(r.lastInsertRowid);
    syncDays(newTripId, startDate, endDate, false);
    const newDays = db.prepare('SELECT id, day_index FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(newTripId);
    const dayMap = new Map(newDays.map(d => [d.day_index, d.id]));
    const ins = db.prepare(`INSERT INTO day_items (day_id, time, name, category, note, duration, lat, lng, images, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const orderByDay = new Map();
    for (const it of srcItems) {
      const targetDayId = dayMap.get(it.day_index);
      if (!targetDayId) continue;
      const ord = (orderByDay.get(targetDayId) || 0) + 1;
      orderByDay.set(targetDayId, ord);
      ins.run(targetDayId, it.time || '', it.name, it.category || '', it.note || '', it.duration || '',
        it.lat ?? null, it.lng ?? null, JSON.stringify(parseImagesJson(it.images)), ord);
    }
    db.prepare('UPDATE trips SET copy_count = COALESCE(copy_count, 0) + 1 WHERE id = ?').run(src.id);
    return getTrip({ ...ctx, params: [String(newTripId)] });
  });
}

// ---------- 社区图文帖子（小红书式笔记 / 攻略） ----------
const POST_MAX_IMAGES = 6;
const POST_MAX_TAGS = 6;

function parseTagsJson(raw) {
  if (!raw) return [];
  try {
    const arr = Array.isArray(raw) ? raw : JSON.parse(String(raw));
    if (!Array.isArray(arr)) return [];
    return arr.map(s => String(s || '').trim().slice(0, 16)).filter(Boolean).slice(0, POST_MAX_TAGS);
  } catch {
    return [];
  }
}

function sanitizeTagsInput(raw) {
  if (raw === undefined || raw === null) return [];
  const arr = Array.isArray(raw)
    ? raw
    : String(raw).split(/[,，\s#]+/);
  const out = [];
  for (const item of arr) {
    const s = String(item || '').trim().replace(/^#/, '').slice(0, 16);
    if (!s) continue;
    if (!out.includes(s)) out.push(s);
    if (out.length >= POST_MAX_TAGS) break;
  }
  return out;
}

function listPosts(ctx) {
  const viewerId = optionalUserId(ctx);
  const q = ctx.query || {};
  const where = [];
  const args = [];
  if (q.city) {
    where.push('p.city = ?');
    args.push(String(q.city).trim());
  }
  if (q.q) {
    const like = '%' + String(q.q).trim() + '%';
    where.push('(p.title LIKE ? OR p.content LIKE ? OR p.city LIKE ? OR p.tags LIKE ?)');
    args.push(like, like, like, like);
  }
  if (q.mine === '1') {
    if (!viewerId) throw new AppError('请先登录', 401, 401);
    where.push('p.user_id = ?');
    args.push(viewerId);
  }
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) AS c FROM posts p' + cond).get(...args).c;
  const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 60);
  const offset = Math.max(Number(q.offset) || 0, 0);

  const rows = db.prepare(`SELECT p.id, p.user_id, p.title, p.content, p.city, p.images, p.tags, p.trip_id, p.created_at,
      u.nickname AS author_name, u.avatar AS author_avatar,
      t.title AS trip_title, t.is_public AS trip_is_public, t.share_code AS trip_share_code,
      (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS like_count,
      (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id) AS comment_count
    FROM posts p
    LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN trips t ON t.id = p.trip_id AND t.deleted_at IS NULL
    ${cond}
    ORDER BY p.id DESC
    LIMIT ? OFFSET ?`).all(...args, limit, offset);

  const likedSet = new Set();
  if (viewerId && rows.length) {
    const ids = rows.map(r => r.id);
    db.prepare(`SELECT post_id FROM post_likes WHERE user_id = ? AND post_id IN (${ids.map(() => '?').join(',')})`)
      .all(viewerId, ...ids).forEach(x => likedSet.add(x.post_id));
  }

  const cityRows = db.prepare("SELECT DISTINCT city FROM posts WHERE city <> '' ORDER BY city").all();
  const list = rows.map(r => {
    const images = parseImagesJson(r.images, POST_MAX_IMAGES);
    return {
      id: r.id,
      type: 'post',
      title: r.title,
      content: r.content || '',
      city: r.city || '',
      images,
      cover: images[0] || '',
      tags: parseTagsJson(r.tags),
      trip_id: r.trip_id || null,
      trip_title: r.trip_is_public || (viewerId !== null && r.user_id === viewerId) ? (r.trip_title || '') : '',
      trip_is_public: !!r.trip_is_public,
      like_count: r.like_count || 0,
      comment_count: r.comment_count || 0,
      liked_by_me: likedSet.has(r.id),
      is_mine: viewerId !== null && r.user_id === viewerId,
      author_name: r.author_name || '旅行者',
      author_avatar: r.author_avatar || '',
      created_at: r.created_at || ''
    };
  });

  return {
    list,
    cities: cityRows.map(c => c.city),
    total,
    limit,
    offset,
    hasMore: offset + list.length < total
  };
}

function getPost(ctx) {
  const viewerId = optionalUserId(ctx);
  const id = n(ctx.params[0]);
  const r = db.prepare(`SELECT p.id, p.user_id, p.title, p.content, p.city, p.images, p.tags, p.trip_id, p.created_at,
      u.nickname AS author_name, u.avatar AS author_avatar, u.bio AS author_bio,
      t.title AS trip_title, t.city AS trip_city, t.is_public AS trip_is_public, t.deleted_at AS trip_deleted_at,
      (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS like_count
    FROM posts p
    LEFT JOIN users u ON u.id = p.user_id
    LEFT JOIN trips t ON t.id = p.trip_id
    WHERE p.id = ?`).get(id);
  if (!r) throw AppError.notFound('帖子不存在或已删除');

  const liked = !!(viewerId && db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?').get(r.id, viewerId));
  const comments = db.prepare(`SELECT c.id, c.user_id, c.content, c.created_at,
      u.nickname AS author_name, u.avatar AS author_avatar
    FROM post_comments c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ? ORDER BY c.id ASC`).all(r.id).map(c => ({
    id: c.id,
    content: c.content,
    created_at: c.created_at || '',
    author_name: c.author_name || '旅行者',
    author_avatar: c.author_avatar || '',
    is_mine: viewerId !== null && (c.user_id === viewerId || r.user_id === viewerId)
  }));

  const isMine = viewerId !== null && r.user_id === viewerId;
  const tripVisible = r.trip_id && !r.trip_deleted_at && (r.trip_is_public || isMine);

  return {
    id: r.id,
    type: 'post',
    title: r.title,
    content: r.content || '',
    city: r.city || '',
    images: parseImagesJson(r.images, POST_MAX_IMAGES),
    tags: parseTagsJson(r.tags),
    trip: tripVisible ? { id: r.trip_id, title: r.trip_title || '', city: r.trip_city || '', is_public: !!r.trip_is_public } : null,
    like_count: r.like_count || 0,
    comment_count: comments.length,
    liked_by_me: liked,
    is_mine: isMine,
    author_name: r.author_name || '旅行者',
    author_avatar: r.author_avatar || '',
    author_bio: r.author_bio || '',
    created_at: r.created_at || '',
    comments
  };
}

function createPost(ctx) {
  const b = ctx.body || {};
  const title = requiredText(b.title, '标题', 40);
  const content = String(b.content || '').trim().slice(0, 2000);
  const city = String(b.city || '').trim().slice(0, 20);
  const images = b.images === undefined ? [] : sanitizeImagesInput(b.images, POST_MAX_IMAGES);
  const tags = sanitizeTagsInput(b.tags);
  let tripId = null;
  if (b.trip_id !== undefined && b.trip_id !== null && b.trip_id !== '') {
    const tid = n(b.trip_id);
    const own = db.prepare('SELECT id FROM trips WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(tid, ctx.userId);
    if (!own) throw AppError.badRequest('关联的行程不存在');
    tripId = own.id;
  }
  if (!content && !images.length) throw AppError.badRequest('请填写正文内容或至少上传一张图片');
  const r = db.prepare(`INSERT INTO posts (user_id, title, content, city, images, tags, trip_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.userId, title, content, city, JSON.stringify(images), JSON.stringify(tags), tripId
  );
  return getPost({ ...ctx, params: [String(r.lastInsertRowid)] });
}

function deletePost(ctx) {
  const id = n(ctx.params[0]);
  const row = db.prepare('SELECT id, user_id FROM posts WHERE id = ?').get(id);
  if (!row) throw AppError.notFound('帖子不存在或已删除');
  if (row.user_id !== ctx.userId) throw AppError.forbidden('只能删除自己发布的帖子');
  db.prepare('DELETE FROM posts WHERE id = ?').run(id);
  return { deleted: true };
}

function togglePostLike(ctx) {
  const id = n(ctx.params[0]);
  const exists = db.prepare('SELECT 1 FROM posts WHERE id = ?').get(id);
  if (!exists) throw AppError.notFound('帖子不存在或已删除');
  const cur = db.prepare('SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?').get(id, ctx.userId);
  let liked = false;
  if (cur) {
    db.prepare('DELETE FROM post_likes WHERE id = ?').run(cur.id);
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)').run(id, ctx.userId);
    liked = true;
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM post_likes WHERE post_id = ?').get(id).c;
  return { liked, like_count: likeCount };
}

function addPostComment(ctx) {
  const id = n(ctx.params[0]);
  const exists = db.prepare('SELECT 1 FROM posts WHERE id = ?').get(id);
  if (!exists) throw AppError.notFound('帖子不存在或已删除');
  const content = requiredText((ctx.body || {}).content, '评论内容', 300);
  const r = db.prepare('INSERT INTO post_comments (post_id, user_id, content) VALUES (?, ?, ?)').run(id, ctx.userId, content);
  const row = db.prepare(`SELECT c.id, c.content, c.created_at, u.nickname AS author_name, u.avatar AS author_avatar
    FROM post_comments c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?`).get(Number(r.lastInsertRowid));
  return {
    id: row.id,
    content: row.content,
    created_at: row.created_at || '',
    author_name: row.author_name || '旅行者',
    author_avatar: row.author_avatar || '',
    is_mine: true
  };
}

function deletePostComment(ctx) {
  const postId = n(ctx.params[0]);
  const cid = n(ctx.params[1]);
  const row = db.prepare(`SELECT c.id, c.user_id, p.user_id AS post_owner
    FROM post_comments c JOIN posts p ON p.id = c.post_id
    WHERE c.id = ? AND c.post_id = ?`).get(cid, postId);
  if (!row) throw AppError.notFound('评论不存在');
  if (row.user_id !== ctx.userId && row.post_owner !== ctx.userId) {
    throw AppError.forbidden('无权删除该评论');
  }
  db.prepare('DELETE FROM post_comments WHERE id = ?').run(cid);
  return { deleted: true };
}

// ---------- 只读分享 ----------
// 分享码字母表去掉了 0/1/o/i/l：手抄、念给朋友时不会出错。8 位共 31^8 种组合。
const SHARE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const SHARE_LEN = 8;

function newShareCode() {
  let code = '';
  for (let i = 0; i < SHARE_LEN; i += 1) code += SHARE_ALPHABET[crypto.randomInt(SHARE_ALPHABET.length)];
  return code;
}

// 开启分享。已有码直接复用 —— 已经转发出去的卡片不能因为再点一次就失效。
function createShare(ctx) {
  const trip = getTrip(ctx);
  if (trip.share_code) return { share_code: trip.share_code, reused: true };

  // 撞码概率极低，但仍按唯一索引兜底重试
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newShareCode();
    if (db.prepare('SELECT 1 FROM trips WHERE share_code=?').get(code)) continue;
    const r = db.prepare('UPDATE trips SET share_code=? WHERE id=? AND user_id=?')
      .run(code, trip.id, ctx.userId);
    if (r.changes) return { share_code: code, reused: false };
  }
  throw AppError.conflict('生成分享码失败，请重试');
}

// 关闭分享：置空后旧链接立即失效
function revokeShare(ctx) {
  const trip = getTrip(ctx);
  db.prepare('UPDATE trips SET share_code=NULL WHERE id=?').run(trip.id);
  return { shared: false };
}

// 分享码校验 + 取行程。码格式不对、码不存在、码已关闭，一律同一句话，
// 避免被拿来探测「哪些分享码是有效的」。
function findSharedTrip(rawCode) {
  const code = String(rawCode || '').trim().toLowerCase();
  if (!new RegExp('^[' + SHARE_ALPHABET + ']{' + SHARE_LEN + '}$').test(code)) {
    throw AppError.notFound('分享不存在或已关闭');
  }

  const trip = db.prepare(`SELECT t.id, t.title, t.city, t.start_date, t.end_date, t.transport, t.cover,
      t.share_code, t.lat, t.lng, u.nickname AS owner
    FROM trips t LEFT JOIN users u ON u.id = t.user_id
    WHERE t.share_code = ? AND t.deleted_at IS NULL`).get(code);
  if (!trip) throw AppError.notFound('分享不存在或已关闭');
  return trip;
}

// 只读快照（免登录）。这是唯一对外开口的接口，必须显式挑字段：
// 不给 trip.id / user_id / budget / status，不给账目、分摊、备忘、清单 —— 那些是私人的。
// 连 items 的 id、经纬度都不给，前端渲染用不着，少一个字段就少一分被爬的风险。
function buildDayRoute(items) {
  const names = (items || []).map(it => it && it.name).filter(Boolean);
  if (names.length >= 2) return names.join(' → ');
  return names[0] || '';
}

function getSharedTrip(ctx) {
  const trip = findSharedTrip(ctx.params[0]);

  const days = db.prepare(`SELECT id, day_index, date, weather, temp, route
    FROM trip_days WHERE trip_id = ? ORDER BY day_index`).all(trip.id);
  const items = db.prepare(`SELECT i.day_id, i.time, i.name, i.category, i.note, i.duration, i.images
    FROM day_items i JOIN trip_days d ON d.id = i.day_id
    WHERE d.trip_id = ? ORDER BY i.day_id, i.sort_order`).all(trip.id);

  const byDay = new Map();
  items.forEach(it => {
    if (!byDay.has(it.day_id)) byDay.set(it.day_id, []);
    byDay.get(it.day_id).push({
      time: it.time || '',
      name: it.name,
      category: it.category || '',
      note: it.note || '',
      duration: it.duration || '',
      images: parseImagesJson(it.images)
    });
  });

  return {
    title: trip.title,
    city: trip.city,
    start_date: trip.start_date,
    end_date: trip.end_date,
    transport: trip.transport || '',
    cover: trip.cover || '',
    owner: trip.owner || '一位旅行者',
    day_count: days.length,
    item_count: items.length,
    days: days.map(d => {
      const dayItems = byDay.get(d.id) || [];
      return {
        date: d.date,
        weather: d.weather || '',
        temp: d.temp || '',
        route: buildDayRoute(dayItems),
        items: dayItems
      };
    })
  };
}

function copySharedTrip(ctx) {
  const src = findSharedTrip(ctx.params[0]);
  const srcDays = db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(src.id);
  const srcItems = db.prepare(`SELECT i.*, d.day_index FROM day_items i
    JOIN trip_days d ON d.id = i.day_id WHERE d.trip_id = ? ORDER BY d.day_index, i.sort_order, i.id`).all(src.id);

  const daysTotal = Math.max(1, srcDays.length || dayCountBetween(src.start_date, src.end_date));
  const rawStart = ctx.body && ctx.body.start_date ? String(ctx.body.start_date).trim() : '';
  const startDate = rawStart ? validDate(rawStart, '出发日期') : (src.start_date || isoOf(new Date(Date.now() + 86400000)));
  const startDt = parseISO(startDate);
  const endDt = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate() + daysTotal - 1);
  const endDate = isoOf(endDt);
  const title = String((ctx.body && ctx.body.title) || '').trim().slice(0, 100) || (src.title + '（来自好友）').slice(0, 100);
  const status = deriveTripStatus(startDate, endDate);

  return withTransaction(() => {
    const r = db.prepare(`INSERT INTO trips (user_id, title, city, start_date, end_date, transport, cover, budget, status, lat, lng)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`).run(
      ctx.userId, title, src.city, startDate, endDate, src.transport || '', src.cover || '', status, src.lat ?? null, src.lng ?? null
    );
    const newTripId = Number(r.lastInsertRowid);
    syncDays(newTripId, startDate, endDate, false);
    const newDays = db.prepare('SELECT id, day_index FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(newTripId);
    const dayMap = new Map(newDays.map(d => [d.day_index, d.id]));
    const ins = db.prepare(`INSERT INTO day_items (day_id, time, name, category, note, duration, lat, lng, images, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const orderByDay = new Map();
    for (const it of srcItems) {
      const targetDayId = dayMap.get(it.day_index);
      if (!targetDayId) continue;
      const ord = (orderByDay.get(targetDayId) || 0) + 1;
      orderByDay.set(targetDayId, ord);
      ins.run(targetDayId, it.time || '', it.name, it.category || '', it.note || '', it.duration || '',
        it.lat ?? null, it.lng ?? null, it.images || '[]', ord);
    }
    return getTrip({ ...ctx, params: [String(newTripId)] });
  });
}

// 海报用的二维码点阵（免登录）。
// 只给 0/1 点阵而不给 PNG：海报整张都在本地 canvas 里合成，点阵能直接 fillRect，
// 既不用等网络图片加载，也不受 downloadFile 域名白名单限制（真机上这步最容易失败）。
// rows 行优先，每行 size 个字符，'1' 表示深色模块。
function shareQr(ctx) {
  const trip = findSharedTrip(ctx.params[0]);
  const code = trip.share_code;
  const link = config.SHARE_BASE_URL ? config.SHARE_BASE_URL + '/s/' + code : code;
  const qr = qrcode.encode(link);

  const rows = [];
  for (let r = 0; r < qr.size; r += 1) {
    let line = '';
    for (let c = 0; c < qr.size; c += 1) line += qr.modules[r * qr.size + c] ? '1' : '0';
    rows.push(line);
  }

  return {
    code,
    text: link,
    // 没配 SHARE_BASE_URL 时内容是纯分享码，扫出来只是文本，海报文案要相应改成「手动输入」
    clickable: !!config.SHARE_BASE_URL,
    version: qr.version,
    size: qr.size,
    rows
  };
}

function listDays(ctx) {
  const tripId = n(ctx.params[0]);
  getTrip(ctx); // 鉴权：确认是本人行程
  const days = db.prepare('SELECT * FROM trip_days WHERE trip_id = ? ORDER BY day_index').all(tripId);
  if (!days.length) return [];
  // 一次取回全部安排再按 day_id 分组，避免「每天一条 SQL」的 N+1
  const items = db.prepare(`SELECT i.* FROM day_items i
    JOIN trip_days d ON d.id = i.day_id
    WHERE d.trip_id = ? ORDER BY i.day_id, i.sort_order`).all(tripId);
  const byDay = new Map();
  items.forEach(it => {
    if (!byDay.has(it.day_id)) byDay.set(it.day_id, []);
    byDay.get(it.day_id).push(formatDayItem(it));
  });
  return days.map(d => {
    const dayItems = byDay.get(d.id) || [];
    return { ...d, route: buildDayRoute(dayItems), items: dayItems };
  });
}

function assertDayOwner(dayId, userId) {
  const day = db.prepare('SELECT d.*, t.user_id, t.city FROM trip_days d JOIN trips t ON t.id=d.trip_id WHERE d.id=? AND t.deleted_at IS NULL').get(n(dayId));
  if (!day) throw AppError.notFound('当天不存在');
  if (day.user_id !== userId) throw AppError.forbidden('无权操作该行程');
  return day;
}

// 静默补全景点坐标：手加时间轴项没带经纬度时尝试走高德地理编码（限 1200ms），失败不阻塞保存
async function tryGeocodeCoords(name, city) {
  if (!name || !city || !amap.keyConfigured()) return null;
  try {
    const timer = new Promise(resolve => setTimeout(() => resolve(null), 2500));
    const res = await Promise.race([
      amap.geocode({ query: { address: name, city } }),
      timer
    ]);
    const loc = res && res.location;
    if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
      return { lat: loc.lat, lng: loc.lng };
    }
  } catch (e) { /* 地理编码是增强项，查不到或超时不阻塞写库 */ }
  return null;
}

function listItems(ctx) {
  const day = assertDayOwner(ctx.params[0], ctx.userId);
  return db.prepare('SELECT * FROM day_items WHERE day_id = ? ORDER BY sort_order, id').all(day.id).map(formatDayItem);
}

async function addItem(ctx) {
  const b = ctx.body;
  const name = requiredText(b.name, '安排名称', 100);
  const day = assertDayOwner(ctx.params[0], ctx.userId);
  let { lat, lng } = sanitizeCoordPair(b.lat, b.lng);
  if ((lat === null || lng === null) && day.city) {
    const geo = await tryGeocodeCoords(name, day.city);
    if (geo) { lat = geo.lat; lng = geo.lng; }
  }
  const images = b.images === undefined ? [] : sanitizeImagesInput(b.images);
  const max = db.prepare('SELECT MAX(sort_order) m FROM day_items WHERE day_id=?').get(day.id).m || 0;
  const r = db.prepare(`INSERT INTO day_items (day_id,time,name,category,note,duration,lat,lng,images,sort_order)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(day.id, b.time || '', name, b.category || '', b.note || '',
      b.duration || '', lat, lng, JSON.stringify(images), b.sort_order || max + 1);
  if (day.city && (!b.category || /景点|风景|名胜|古迹|公园|博物馆|乐园/.test(String(b.category)))) {
    const tripRow = db.prepare('SELECT id, cover FROM trips WHERE id = ?').get(day.trip_id);
    if (tripRow && !tripRow.cover) backfillTripCoverIfEmpty(tripRow.id, day.city, name);
  }
  return formatDayItem(db.prepare('SELECT * FROM day_items WHERE id=?').get(Number(r.lastInsertRowid)));
}

async function updateItem(ctx) {
  const id = n(ctx.params[0]);
  const cur = assertDayItemOwner(id, ctx.userId); // 校验与取行合并成一次查询
  const b = ctx.body;
  const name = b.name === undefined ? cur.name : requiredText(b.name, '安排名称', 100);
  const hasIncomingCoords = b.lat !== undefined || b.lng !== undefined;
  let lat = cur.lat;
  let lng = cur.lng;
  if (hasIncomingCoords) {
    if (b.lat === null && b.lng === null) {
      lat = null;
      lng = null;
    } else {
      const cleaned = sanitizeCoordPair(b.lat === undefined ? cur.lat : b.lat, b.lng === undefined ? cur.lng : b.lng);
      if (cleaned.lat !== null && cleaned.lng !== null) {
        lat = cleaned.lat;
        lng = cleaned.lng;
      }
    }
  }
  if (b.name !== undefined && b.name !== cur.name && !hasIncomingCoords) {
    const day = db.prepare('SELECT t.city FROM trip_days d JOIN trips t ON t.id=d.trip_id WHERE d.id=?').get(cur.day_id);
    if (day && day.city) {
      const geo = await tryGeocodeCoords(name, day.city);
      if (geo) { lat = geo.lat; lng = geo.lng; }
    }
  }
  const images = b.images === undefined ? parseImagesJson(cur.images) : sanitizeImagesInput(b.images);
  db.prepare(`UPDATE day_items SET time=?,name=?,category=?,note=?,duration=?,lat=?,lng=?,images=?,sort_order=? WHERE id=?`)
    .run(b.time ?? cur.time, name, b.category ?? cur.category, b.note ?? cur.note,
      b.duration ?? cur.duration, lat, lng, JSON.stringify(images), b.sort_order ?? cur.sort_order, id);
  return formatDayItem(db.prepare('SELECT * FROM day_items WHERE id=?').get(id));
}

function deleteItem(ctx) {
  const id = n(ctx.params[0]);
  assertDayItemOwner(id, ctx.userId);
  db.prepare('DELETE FROM day_items WHERE id=?').run(id);
  return { deleted: true };
}

// 景点到达打卡：记录定位/时间/感言/图片，可选一键同步发帖到「好去处」广场
function checkinItem(ctx) {
  const id = n(ctx.params[0]);
  const cur = assertDayItemOwner(id, ctx.userId);
  const b = ctx.body || {};
  const { lat, lng } = sanitizeCoordPair(b.lat, b.lng);
  const note = String(b.note || '').trim().slice(0, 500);
  const existingImgs = parseImagesJson(cur.images, ITEM_MAX_IMAGES);
  const addedImgs = b.images === undefined ? [] : sanitizeImagesInput(b.images, POST_MAX_IMAGES);
  const mergedItemImgs = [...new Set(existingImgs.concat(addedImgs))].slice(0, ITEM_MAX_IMAGES);
  const shareToSquare = !!b.share_to_square;
  const now = new Date().toISOString();

  const dayMeta = db.prepare(`SELECT d.trip_id, d.day_index, t.city, t.title AS trip_title
    FROM trip_days d JOIN trips t ON t.id = d.trip_id WHERE d.id = ?`).get(cur.day_id);

  let createdPost = null;
  withTransaction(() => {
    let postId = cur.checkin_post_id ?? null;
    if (shareToSquare) {
      const postImgs = [...new Set(addedImgs.concat(existingImgs))].slice(0, POST_MAX_IMAGES);
      const defaultTitle = (dayMeta && dayMeta.city ? dayMeta.city + ' · ' : '') + cur.name + ' 打卡';
      const title = String(b.title || defaultTitle).trim().slice(0, 40) || cur.name.slice(0, 40);
      const content = note || `已到达「${cur.name}」打卡！`;
      const tags = sanitizeTagsInput(b.tags);
      if (!tags.includes('打卡')) tags.unshift('打卡');
      const r = db.prepare(`INSERT INTO posts (user_id, title, content, city, images, tags, trip_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        ctx.userId,
        title,
        content,
        (dayMeta && dayMeta.city) || '',
        JSON.stringify(postImgs),
        JSON.stringify(tags.slice(0, POST_MAX_TAGS)),
        (dayMeta && dayMeta.trip_id) || null
      );
      postId = Number(r.lastInsertRowid);
    }

    db.prepare(`UPDATE day_items SET checked_in_at=?, checkin_lat=?, checkin_lng=?, checkin_note=?,
      checkin_post_id=?, images=? WHERE id=?`).run(
      now, lat, lng, note, postId, JSON.stringify(mergedItemImgs), id
    );
    if (shareToSquare && postId) {
      createdPost = getPost({ ...ctx, params: [String(postId)] });
    }
  });

  const item = formatDayItem(db.prepare('SELECT * FROM day_items WHERE id=?').get(id));
  return { item, post: createdPost };
}

// 取消打卡（保留已发布到广场的历史帖子，仅清除行程打卡状态）
function uncheckinItem(ctx) {
  const id = n(ctx.params[0]);
  assertDayItemOwner(id, ctx.userId);
  db.prepare('UPDATE day_items SET checked_in_at=NULL, checkin_lat=NULL, checkin_lng=NULL, checkin_note=? WHERE id=?')
    .run('', id);
  return { item: formatDayItem(db.prepare('SELECT * FROM day_items WHERE id=?').get(id)) };
}

// 一天结束总结分享到「好去处」广场：自动汇聚当日打卡站点、路线与配图
function publishDaySummary(ctx) {
  const day = assertDayOwner(ctx.params[0], ctx.userId);
  const b = ctx.body || {};
  const trip = db.prepare('SELECT id, title, city FROM trips WHERE id=?').get(day.trip_id);
  const items = db.prepare('SELECT * FROM day_items WHERE day_id=? ORDER BY sort_order, id').all(day.id);
  if (!items.length && !String(b.content || '').trim()) {
    throw AppError.badRequest('当天还没有安排或总结内容');
  }

  const checked = items.filter(it => it.checked_in_at);
  const sourceItems = checked.length ? checked : items;
  const autoImgs = [];
  for (const it of sourceItems) {
    for (const u of parseImagesJson(it.images, ITEM_MAX_IMAGES)) {
      if (!autoImgs.includes(u)) autoImgs.push(u);
      if (autoImgs.length >= POST_MAX_IMAGES) break;
    }
    if (autoImgs.length >= POST_MAX_IMAGES) break;
  }
  const incomingImgs = b.images === undefined ? [] : sanitizeImagesInput(b.images, POST_MAX_IMAGES);
  const finalImgs = [...new Set(incomingImgs.concat(autoImgs))].slice(0, POST_MAX_IMAGES);

  const city = (trip && trip.city) || '';
  const defaultTitle = `${city || (trip && trip.title) || '旅行'} D${day.day_index} 总结`.slice(0, 40);
  const title = String(b.title || defaultTitle).trim().slice(0, 40) || defaultTitle;
  const routeNames = sourceItems.map(x => x.name).filter(Boolean).join(' → ');
  const autoContent = [
    checked.length ? `今天共打卡了 ${checked.length}/${items.length} 个地点：` : '今日行程路线：',
    routeNames,
    ...sourceItems.filter(x => x.checkin_note).map(x => `· ${x.name}：${x.checkin_note}`)
  ].filter(Boolean).join('\n').slice(0, 2000);
  const content = String(b.content || '').trim().slice(0, 2000) || autoContent;

  const tags = sanitizeTagsInput(b.tags);
  if (!tags.includes('当日总结')) tags.unshift('当日总结');
  if (city && !tags.includes(city)) tags.push(city);

  const r = db.prepare(`INSERT INTO posts (user_id, title, content, city, images, tags, trip_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.userId,
    title,
    content,
    city,
    JSON.stringify(finalImgs),
    JSON.stringify(tags.slice(0, POST_MAX_TAGS)),
    day.trip_id
  );
  return getPost({ ...ctx, params: [String(r.lastInsertRowid)] });
}

// 保存用户手动调整后的时间轴顺序：传 { item_ids: [...] }，事务内重排 sort_order
function saveDayOrder(ctx) {
  const day = assertDayOwner(ctx.params[0], ctx.userId);
  const raw = Array.isArray(ctx.body.item_ids) ? ctx.body.item_ids : [];
  if (!raw.length) throw AppError.badRequest('缺少 item_ids');

  const existing = db.prepare('SELECT id FROM day_items WHERE day_id=? ORDER BY sort_order, id').all(day.id);
  const validSet = new Set(existing.map(x => x.id));
  const ordered = [];
  const seen = new Set();
  for (const v of raw) {
    const id = n(v);
    if (!validSet.has(id)) throw AppError.badRequest('存在不属于当天的安排 id');
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  // 防止客户端漏传某些条目导致丢失顺序：未传的条目原样接在末尾
  existing.forEach(x => { if (!seen.has(x.id)) ordered.push(x.id); });

  const upd = db.prepare('UPDATE day_items SET sort_order=? WHERE id=?');
  withTransaction(() => {
    ordered.forEach((id, idx) => upd.run(idx + 1, id));
  });
  return { items: db.prepare('SELECT * FROM day_items WHERE day_id=? ORDER BY sort_order, id').all(day.id).map(formatDayItem) };
}

// 单日路线优化：按时段角色（早餐→上午→午餐→下午→晚餐→夜景→住宿）分段做最近邻 + 2-opt，
// 同步更新 sort_order 和各时段内升序时间，避免早餐排到晚上、住宿排在中间、时间乱序。
function reorderDay(ctx) {
  const day = assertDayOwner(ctx.params[0], ctx.userId);
  const dayId = day.id;

  const items = db.prepare('SELECT * FROM day_items WHERE day_id=? ORDER BY sort_order, id').all(dayId);
  const plan = routeOrder.optimizeOrder(items);

  if (plan.changed) {
    const upd = db.prepare('UPDATE day_items SET sort_order=?, time=? WHERE id=?');
    withTransaction(() => {
      plan.order.forEach((it, i) => upd.run(i + 1, it.time || '', it.id));
    });
  }

  const round = v => Math.round(v * 100) / 100;
  return {
    items: db.prepare('SELECT * FROM day_items WHERE day_id=? ORDER BY sort_order, id').all(dayId).map(formatDayItem),
    before: round(plan.before),
    after: round(plan.after),
    saved: round(plan.saved),
    changed: plan.changed,
    positioned: plan.positioned,
    skipped: plan.skipped
  };
}

// 只在搜索时补充内置攻略，不写入公共地点表，不给攻略地点推断分数。
function guideMatches(query, rows) {
  const matches = [];
  const names = new Set(rows.map(row => row.city.replace(/市$/, '') + ':' + row.name));
  for (const city of cityGuides.cityNames()) {
    const guide = cityGuides.findGuide(city);
    for (const day of guide.days) for (const item of day.items) {
      if (item.category !== '景点' || /或|漫步与返程/.test(item.name)) continue;
      if (!city.includes(query) && !item.name.includes(query)) continue;
      const key = city + ':' + item.name;
      if (names.has(key)) continue;
      names.add(key);
      matches.push({ id: 'guide:' + key, name: item.name, city, category: '景点',
        description: item.note, source: 'guide', rating: null });
    }
  }
  return matches;
}

function listSpots(ctx) {
  const q = ctx.query || {};
  // 过滤条件下推到 SQL：原来是把整表读进内存再 filter，地点库补到上百条后既慢又浪费内存
  const where = [];
  const args = [];
  if (q.scenic === '1') where.push("category NOT IN ('交通','住宿','餐饮','购物')");
  if (q.city) { where.push('city = ?'); args.push(String(q.city)); }
  if (q.q) {
    where.push('(name LIKE ? OR city LIKE ? OR category LIKE ?)');
    const like = '%' + String(q.q) + '%';
    args.push(like, like, like);
  }
  const cond = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) AS c FROM spots' + cond).get(...args).c;

  const params = pageParams(q);
  // 次级排序键必须有：rating 相同的行顺序不稳定，翻页时会重复或漏行
  const sql = 'SELECT * FROM spots' + cond + ' ORDER BY rating DESC, id ASC'
    + (params.paged ? ' LIMIT ? OFFSET ?' : '');
  const rows = params.paged
    ? db.prepare(sql).all(...args, params.limit, params.offset)
    : db.prepare(sql).all(...args);
  if (q.scenic === '1' && q.q && !params.offset) {
    const extras = guideMatches(String(q.q), rows).slice(0, Math.max(0, (params.limit || 40) - rows.length));
    return pageResult(rows.concat(extras), total + extras.length, params);
  }
  return pageResult(rows, total, params);
}

function getSpot(ctx) {
  const s = db.prepare('SELECT * FROM spots WHERE id = ?').get(n(ctx.params[0]));
  if (!s) throw AppError.notFound('地点不存在');
  return s;
}

// 从高德把某个城市的景点批量补进本地地点库：已存在（同名同城）自动跳过。
// 目的：种子数据只有 4 条，收藏/地点详情太单薄；补一次就有几十条真实 POI。
async function importSpots(ctx) {
  const city = requiredText(ctx.body.city, '城市', 50);
  const keyword = String(ctx.body.keyword || '景点').slice(0, 30);

  const result = await amap.search({ query: { keyword, city, page: 1 } });
  const list = (result && result.list) || [];
  const exists = db.prepare('SELECT 1 FROM spots WHERE name=? AND city=?');
  const ins = db.prepare(`INSERT INTO spots (name,city,category,address,hours,ticket,cover,rating)
    VALUES (?,?,?,?,?,?,?,?)`);

  let added = 0;
  withTransaction(() => {
    list.forEach(p => {
      const name = String(p.name || '').trim().slice(0, 100);
      if (!name || exists.get(name, city)) return;
      ins.run(name, city, p.category || '景点', p.address || '', p.hours || '', '', '', p.rating || 0);
      added += 1;
    });
  });

  return { city, scanned: list.length, added };
}

function listFavorites(ctx) {
  const params = pageParams(ctx.query);
  const total = db.prepare('SELECT COUNT(*) AS c FROM favorites WHERE user_id=?').get(ctx.userId).c;
  const sql = `SELECT f.*, s.name spot_name, s.category spot_category, s.city spot_city, s.address, s.cover, s.rating
    FROM favorites f LEFT JOIN spots s ON s.id=f.spot_id
    WHERE f.user_id=? ORDER BY f.created_at DESC, f.id DESC`
    + (params.paged ? ' LIMIT ? OFFSET ?' : '');
  const rows = params.paged
    ? db.prepare(sql).all(ctx.userId, params.limit, params.offset)
    : db.prepare(sql).all(ctx.userId);
  return pageResult(rows, total, params);
}

function addFavorite(ctx) {
  const b = ctx.body;
  let spotId = numOrNull(b.spot_id);
  if (spotId !== null) {
    if (!Number.isInteger(spotId) || spotId <= 0 || !db.prepare('SELECT 1 FROM spots WHERE id=?').get(spotId)) {
      throw AppError.notFound('地点不存在');
    }
  } else if (b.name) {
    const name = requiredText(b.name, '地点名称', 100);
    const city = String(b.city || '').trim().slice(0, 50);
    const existing = db.prepare('SELECT id FROM spots WHERE name=? AND city=?').get(name, city);
    if (existing) {
      spotId = existing.id;
    } else {
      const rating = Number.isFinite(Number(b.rating)) && Number(b.rating) > 0 && Number(b.rating) <= 5 ? Number(b.rating) : 0;
      const ins = db.prepare('INSERT INTO spots (name,city,category,address,hours,ticket,cover,rating) VALUES (?,?,?,?,?,?,?,?)')
        .run(name, city, String(b.category || '景点').slice(0, 30), String(b.address || '').slice(0, 200),
          String(b.hours || '').slice(0, 100), String(b.ticket || '').slice(0, 50), String(b.cover || '').slice(0, 500), rating);
      spotId = Number(ins.lastInsertRowid);
    }
  } else {
    throw AppError.badRequest('缺少地点 id 或名称');
  }
  // 同一地点不重复收藏
  const dup = db.prepare('SELECT id FROM favorites WHERE user_id=? AND spot_id=?').get(ctx.userId, spotId);
  if (dup) throw AppError.conflict('该地点已收藏');
  const r = db.prepare('INSERT INTO favorites (user_id,spot_id,city,note) VALUES (?,?,?,?)')
    .run(ctx.userId, spotId, b.city || '', b.note || '');
  return db.prepare('SELECT * FROM favorites WHERE id=?').get(Number(r.lastInsertRowid));
}

function removeFavorite(ctx) {
  const r = db.prepare('DELETE FROM favorites WHERE id = ? AND user_id = ?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw AppError.notFound('收藏不存在');
  return { deleted: true };
}

// 预算汇总：按分类聚合支出，算出已花/剩余。getBudget 与 assistant 的行程上下文共用，
// 避免两处各写一遍同样的聚合 SQL。
function budgetSummary(trip) {
  const rows = db.prepare('SELECT category, ROUND(SUM(amount), 2) total, COUNT(*) count FROM expenses WHERE trip_id=? GROUP BY category').all(trip.id);
  const spent = roundMoney(rows.reduce((s, r) => s + Number(r.total || 0), 0));
  return { budget: trip.budget, spent, remaining: roundMoney(Number(trip.budget || 0) - spent), categories: rows };
}

function getBudget(ctx) {
  const trip = getTrip(ctx); // 一次查询拿到鉴权 + budget，不再重复 SELECT
  return budgetSummary(trip);
}

function listExpenses(ctx) {
  const tripId = n(ctx.params[0]);
  getTrip(ctx);
  const params = pageParams(ctx.query);
  const total = db.prepare('SELECT COUNT(*) AS c FROM expenses WHERE trip_id=?').get(tripId).c;
  const sql = `SELECT e.*, u.nickname payer FROM expenses e LEFT JOIN users u ON u.id=e.payer_id
    WHERE e.trip_id=? ORDER BY e.spent_on DESC, e.id DESC`
    + (params.paged ? ' LIMIT ? OFFSET ?' : '');
  const rows = params.paged
    ? db.prepare(sql).all(tripId, params.limit, params.offset)
    : db.prepare(sql).all(tripId);
  return pageResult(rows, total, params);
}

// 兼容两种入参：participants 数组优先（[{user_id, share, amount}]），
// 其次是 participant_ids + participant_shares / participant_amounts 映射（以 user_id 为键）
function normalizeParticipants(b) {
  const raw = Array.isArray(b.participants) ? b.participants : null;
  if (raw && raw.length) {
    return raw
      .map(p => ({
        user_id: Number(p && p.user_id),
        share: p && p.share !== undefined ? Number(p.share) : 1,
        amount: p && p.amount !== undefined && p.amount !== null ? Number(p.amount) : null
      }))
      .filter(p => Number.isInteger(p.user_id) && p.user_id > 0);
  }
  const ids = (Array.isArray(b.participant_ids) ? b.participant_ids : [])
    .map(Number).filter(v => Number.isInteger(v) && v > 0);
  const shareMap = b.participant_shares && typeof b.participant_shares === 'object' ? b.participant_shares : {};
  const amountMap = b.participant_amounts && typeof b.participant_amounts === 'object' ? b.participant_amounts : {};
  return ids.map(id => ({
    user_id: id,
    share: shareMap[id] === undefined ? 1 : Number(shareMap[id]),
    amount: amountMap[id] === undefined ? null : Number(amountMap[id])
  }));
}

// 分摊统一入口：none 返回 null（不写 splits）；
// 纯函数抛的 Error 统一转成 400，避免算法层的校验错误落到 500
function splitExpense(amount, splitType, list) {
  const type = String(splitType || 'none');
  if (type === 'none') return null;
  if (!list.length) throw AppError.badRequest('请至少选择一位分摊人');
  if (new Set(list.map(p => p.user_id)).size !== list.length) throw AppError.badRequest('分摊人不能重复');
  if (type === 'by_custom') {
    if (list.some(p => !Number.isFinite(p.amount) || p.amount < 0 || Math.round(p.amount * 100) / 100 !== p.amount)) {
      throw AppError.badRequest('自定义金额需为每位分摊人填写');
    }
  }
  if (type === 'by_share') {
    if (list.some(p => !Number.isFinite(p.share) || p.share <= 0)) {
      throw AppError.badRequest('分摊份额必须大于 0');
    }
  }
  try {
    // participants 与 customAmounts 传同一份数组：按份额看 share，自定义看 amount
    return settlementCalc.calculateSplit(amount, type, list, list);
  } catch (err) {
    throw AppError.badRequest(err.message);
  }
}

function encodeSplitMeta(splitType, participants) {
  if (!splitType || splitType === 'none' || !participants || !participants.length) return '';
  return JSON.stringify(participants.map(p => ({
    user_id: p.user_id,
    share: p.share,
    amount: p.amount
  })));
}

function addExpense(ctx) {
  const owned = assertTripOwner(ctx.params[0], ctx.userId); // 一次查询：鉴权 + 拿 user_id
  const b = ctx.body;
  const category = requiredText(b.category, '分类', 50);
  const amount = positiveAmount(b.amount);
  const spentOn = b.spent_on ? validDate(b.spent_on, '消费日期') : todayStr();

  // 可选：顺手把分摊一起写掉。split_type 支持 none / equal / by_head / by_share / by_custom
  const tripId = n(ctx.params[0]);
  const splitType = String(b.split_type || 'none');
  const participants = normalizeParticipants(b);
  const allowed = tripMemberIds(tripId, owned.user_id);
  const payerId = b.payer_id != null && b.payer_id !== '' ? n(b.payer_id) : ctx.userId;
  if (!allowed.has(payerId)) throw AppError.badRequest('付款人不在本次行程中');
  participants.forEach(p => {
    if (!allowed.has(p.user_id)) throw AppError.badRequest('分摊人不在本次行程中');
  });
  const shares = splitExpense(amount, splitType, participants);
  const splitMeta = encodeSplitMeta(splitType, participants);

  const requestId = b.request_id == null ? null : requiredText(b.request_id, '请求标识', 80);
  if (requestId) {
    const existing = db.prepare('SELECT * FROM expenses WHERE trip_id=? AND request_id=?').get(tripId, requestId);
    if (existing) return existing;
  }
  const expenseId = withTransaction(() => {
    const r = db.prepare(`INSERT INTO expenses (trip_id,category,amount,note,spent_on,payer_id,split_type,split_meta,request_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(tripId, category, amount, b.note || '', spentOn, payerId, splitType, splitMeta, requestId);
    const newId = Number(r.lastInsertRowid);
    if (shares) {
      const ins = db.prepare('INSERT INTO expense_splits (expense_id,user_id,amount) VALUES (?,?,?)');
      shares.forEach(x => ins.run(newId, x.user_id, x.amount));
    }
    return newId;
  });
  return db.prepare('SELECT * FROM expenses WHERE id=?').get(expenseId);
}

// 单笔账目详情：编辑页回填用，带出分摊明细（user_id / share / amount）、分摊方式和付款人。
// 只回本人行程内的账目，避免越权读取。
function getExpense(ctx) {
  const e = assertExpenseOwner(ctx.params[0], ctx.userId);
  const splits = db.prepare('SELECT user_id, amount FROM expense_splits WHERE expense_id=? ORDER BY user_id')
    .all(e.id);
  let metaMap = {};
  if (e.split_meta) {
    try {
      const parsed = JSON.parse(e.split_meta);
      if (Array.isArray(parsed)) {
        parsed.forEach(p => { if (p && p.user_id) metaMap[String(p.user_id)] = p; });
      }
    } catch (_) {}
  }
  const storedType = e.split_type && ['none', 'equal', 'by_head', 'by_share', 'by_custom'].includes(e.split_type)
    ? e.split_type
    : null;
  const splitType = !splits.length ? 'none' : (storedType && storedType !== 'none' ? storedType : 'equal');
  return {
    id: e.id,
    trip_id: e.trip_id,
    category: e.category,
    amount: e.amount,
    note: e.note,
    spent_on: e.spent_on,
    payer_id: e.payer_id,
    split_type: splitType,
    participants: splits.map(s => {
      const m = metaMap[String(s.user_id)];
      return {
        user_id: s.user_id,
        share: m && Number(m.share) > 0 ? Number(m.share) : 1,
        amount: s.amount
      };
    })
  };
}

function updateExpense(ctx) {
  const id = n(ctx.params[0]);
  const cur = assertExpenseOwner(id, ctx.userId);
  const b = ctx.body;
  const category = b.category === undefined ? cur.category : requiredText(b.category, '分类', 50);
  const amount = b.amount === undefined ? cur.amount : positiveAmount(b.amount);
  const spentOn = b.spent_on === undefined ? cur.spent_on : validDate(b.spent_on, '消费日期');

  const allowed = tripMemberIds(cur.trip_id, cur.user_id);
  const payerId = b.payer_id != null && b.payer_id !== '' ? n(b.payer_id) : cur.payer_id;
  if (payerId != null && !allowed.has(payerId)) throw AppError.badRequest('付款人不在本次行程中');

  // 金额变了要联动重算分摊，否则结算页还是旧金额的比例，明细和账目对不上。
  const splitType = b.split_type !== undefined ? String(b.split_type) : null;
  const incoming = normalizeParticipants(b);
  incoming.forEach(p => {
    if (!allowed.has(p.user_id)) throw AppError.badRequest('分摊人不在本次行程中');
  });

  let shares = [];          // 新的分摊明细；空数组 = 清掉旧分摊
  let recalcSplits = false; // 是否需要重写 splits；false = 保持原分摊不动
  let nextSplitType = cur.split_type || 'none';
  let nextSplitMeta = cur.split_meta || '';

  if (splitType !== null || incoming.length) {
    recalcSplits = true;
    nextSplitType = splitType || 'equal';
    if (!incoming.length && nextSplitType !== 'none') throw AppError.badRequest('请至少选择一位分摊人');
    shares = splitExpense(amount, nextSplitType, incoming) || []; // none → []（清掉）
    nextSplitMeta = encodeSplitMeta(nextSplitType, incoming);
  } else if (amount !== cur.amount) {
    if (cur.split_type === 'by_custom') throw AppError.badRequest('修改总额时请重新填写自定义分摊金额');
    // 金额变了但没带分摊参数：若原为按份额且有权重保留则按份额重算，否则用原分摊人按 equal 重算
    const list = db.prepare('SELECT user_id FROM expense_splits WHERE expense_id=? ORDER BY user_id').all(id);
    if (list.length) {
      recalcSplits = true;
      let prevMeta = [];
      if (cur.split_type === 'by_share' && cur.split_meta) {
        try { prevMeta = JSON.parse(cur.split_meta) || []; } catch (_) { prevMeta = []; }
      }
      if (cur.split_type === 'by_share' && Array.isArray(prevMeta) && prevMeta.length) {
        shares = splitExpense(amount, 'by_share', prevMeta) || [];
      } else {
        nextSplitType = 'equal';
        nextSplitMeta = encodeSplitMeta('equal', list.map(x => ({ user_id: x.user_id, share: 1 })));
        shares = splitExpense(amount, 'equal', list) || [];
      }
    }
  }

  withTransaction(() => {
    db.prepare('UPDATE expenses SET category=?,amount=?,note=?,spent_on=?,payer_id=?,split_type=?,split_meta=? WHERE id=?')
      .run(category, amount, b.note ?? cur.note, spentOn, payerId, nextSplitType, nextSplitMeta, id);
    if (recalcSplits) {
      db.prepare('DELETE FROM expense_splits WHERE expense_id=?').run(id);
      const ins = db.prepare('INSERT INTO expense_splits (expense_id,user_id,amount) VALUES (?,?,?)');
      shares.forEach(x => ins.run(id, x.user_id, x.amount));
    }
  });
  return db.prepare('SELECT * FROM expenses WHERE id=?').get(id);
}

function deleteExpense(ctx) {
  assertExpenseOwner(ctx.params[0], ctx.userId);
  const r = db.prepare('DELETE FROM expenses WHERE id=?').run(n(ctx.params[0]));
  if (!r.changes) throw AppError.notFound('账目不存在');
  return { deleted: true };
}

function getSettlement(ctx) {
  const tripId = n(ctx.params[0]);
  assertTripOwner(tripId, ctx.userId);
  const rows = db.prepare(`SELECT e.category, e.amount, e.note, s.user_id, s.amount share, u.nickname
    FROM expenses e JOIN expense_splits s ON s.expense_id=e.id JOIN users u ON u.id=s.user_id
    WHERE e.trip_id=? ORDER BY e.id`).all(tripId);
  const byUser = {};
  for (const r of rows) {
    byUser[r.user_id] = byUser[r.user_id] || { user_id: r.user_id, nickname: r.nickname, total: 0 };
    byUser[r.user_id].total = roundMoney(byUser[r.user_id].total + Number(r.share || 0));
  }
  return { details: rows, summary: Object.values(byUser) };
}

// 统一结算计算：汇总账目、分摊、还款记录，并附带可读昵称的已还款列表
function computeSettlementPlan(tripId) {
  const expenses = db.prepare('SELECT id, amount, payer_id FROM expenses WHERE trip_id=?').all(tripId);
  const splits = db.prepare(`SELECT s.expense_id, s.user_id, s.amount
    FROM expense_splits s JOIN expenses e ON e.id=s.expense_id WHERE e.trip_id=?`).all(tripId);
  const payments = db.prepare('SELECT id, from_user_id, to_user_id, amount, note, created_at FROM settlement_payments WHERE trip_id=? ORDER BY id DESC').all(tripId);

  const ids = new Set();
  expenses.forEach(e => { if (e.payer_id != null) ids.add(e.payer_id); });
  splits.forEach(s => ids.add(s.user_id));
  payments.forEach(p => { ids.add(p.from_user_id); ids.add(p.to_user_id); });

  const members = ids.size
    ? db.prepare(`SELECT id, nickname FROM users WHERE id IN (${[...ids].map(() => '?').join(',')})`).all(...ids)
    : [];
  const nameMap = {};
  members.forEach(m => { nameMap[m.id] = m.nickname || ('成员' + m.id); });

  const plan = settlementCalc.buildPlan(expenses, splits, members, payments);
  plan.payments = payments.map(p => ({
    id: p.id,
    from_user_id: p.from_user_id,
    from_nickname: nameMap[p.from_user_id] || ('成员' + p.from_user_id),
    to_user_id: p.to_user_id,
    to_nickname: nameMap[p.to_user_id] || ('成员' + p.to_user_id),
    amount: p.amount,
    note: p.note || '',
    created_at: p.created_at
  }));
  return plan;
}

// 重新分摊某笔账目：先清空旧分摊再按新方式写入，整体一个事务。
// split_type 支持 equal / by_head / by_share / by_custom（算法见 settlement-calc.js）。
function autoSplit(ctx) {
  const expenseId = n(ctx.params[0]);
  const expense = assertExpenseOwner(expenseId, ctx.userId);
  const b = ctx.body;
  const splitType = String(b.split_type || 'equal');
  const list = normalizeParticipants(b);
  if (!list.length) throw AppError.badRequest('请至少选择一位分摊人');

  // expense 来自上面的归属校验，已带 trip_id 与 user_id，不必再查一次 trips
  const allowed = tripMemberIds(expense.trip_id, expense.user_id);
  list.forEach(p => {
    if (!allowed.has(p.user_id)) throw AppError.badRequest('分摊人不在本次行程中');
  });

  const shares = splitExpense(expense.amount, splitType, list);
  const splitMeta = encodeSplitMeta(splitType, list);

  withTransaction(() => {
    db.prepare('UPDATE expenses SET split_type=?, split_meta=? WHERE id=?').run(splitType, splitMeta, expenseId);
    db.prepare('DELETE FROM expense_splits WHERE expense_id=?').run(expenseId);
    const ins = db.prepare('INSERT INTO expense_splits (expense_id,user_id,amount) VALUES (?,?,?)');
    shares.forEach(x => ins.run(expenseId, x.user_id, x.amount));
  });

  return computeSettlementPlan(expense.trip_id);
}

function addSplit(ctx) {
  const b = ctx.body;
  const expenseId = n(ctx.params[0]);
  const expense = assertExpenseOwner(expenseId, ctx.userId);
  const userId = n(b.user_id);
  if (!Number.isInteger(userId) || userId <= 0) throw AppError.badRequest('缺少有效的 user_id');
  const allowed = tripMemberIds(expense.trip_id, expense.user_id);
  if (!allowed.has(userId)) throw AppError.badRequest('分摊人不在本次行程中');
  const amount = positiveAmount(b.amount);
  // trip_id 来自上面的归属校验结果，不信任客户端传值（防越权/串数据）
  db.prepare('INSERT INTO expense_splits (expense_id,user_id,amount) VALUES (?,?,?)')
    .run(expenseId, userId, amount);
  return getSettlement({ ...ctx, params: [String(expense.trip_id)] });
}

// 结算方案（谁该转给谁、转多少）—— 在原有「分摊汇总」之上补一步净额结算。
function getSettlementPlan(ctx) {
  const tripId = n(ctx.params[0]);
  assertTripOwner(tripId, ctx.userId);
  return computeSettlementPlan(tripId);
}

function addSettlementPayment(ctx) {
  const tripId = n(ctx.params[0]);
  const owned = assertTripOwner(tripId, ctx.userId);
  const b = ctx.body;
  const fromId = n(b.from_user_id);
  const toId = n(b.to_user_id);
  if (!Number.isInteger(fromId) || !Number.isInteger(toId) || fromId <= 0 || toId <= 0 || fromId === toId) {
    throw AppError.badRequest('付款人与收款人必须为不同的有效成员');
  }
  const allowed = tripMemberIds(tripId, owned.user_id);
  if (!allowed.has(fromId) || !allowed.has(toId)) {
    throw AppError.badRequest('成员不在本次行程中');
  }
  const amount = positiveAmount(b.amount);
  const note = String(b.note || '').trim().slice(0, 100);
  db.prepare('INSERT INTO settlement_payments (trip_id, from_user_id, to_user_id, amount, note) VALUES (?,?,?,?,?)')
    .run(tripId, fromId, toId, amount, note);
  return computeSettlementPlan(tripId);
}

function deleteSettlementPayment(ctx) {
  const tripId = n(ctx.params[0]);
  const pid = n(ctx.params[1]);
  assertTripOwner(tripId, ctx.userId);
  const r = db.prepare('DELETE FROM settlement_payments WHERE id=? AND trip_id=?').run(pid, tripId);
  if (!r.changes) throw AppError.notFound('还款记录不存在');
  return computeSettlementPlan(tripId);
}


function listChecklist(ctx) {
  assertTripOwner(ctx.params[0], ctx.userId);
  return db.prepare('SELECT * FROM checklists WHERE trip_id=? ORDER BY sort_order').all(n(ctx.params[0]));
}

function addChecklist(ctx) {
  assertTripOwner(ctx.params[0], ctx.userId);
  const text = requiredText(ctx.body.text, '清单内容', 200);
  const max = db.prepare('SELECT MAX(sort_order) m FROM checklists WHERE trip_id=?').get(n(ctx.params[0])).m || 0;
  const r = db.prepare('INSERT INTO checklists (trip_id,text,sort_order) VALUES (?,?,?)')
    .run(n(ctx.params[0]), text, max + 1);
  return db.prepare('SELECT * FROM checklists WHERE id=?').get(Number(r.lastInsertRowid));
}

function toggleChecklist(ctx) {
  const item = assertChecklistOwner(ctx.params[0], ctx.userId);
  const done = ctx.body.done !== undefined ? ctx.body.done : (item.done ? 0 : 1);
  db.prepare('UPDATE checklists SET done=? WHERE id=?').run(done ? 1 : 0, item.id);
  return db.prepare('SELECT * FROM checklists WHERE id=?').get(item.id);
}

function deleteChecklist(ctx) {
  assertChecklistOwner(ctx.params[0], ctx.userId);
  db.prepare('DELETE FROM checklists WHERE id=?').run(n(ctx.params[0]));
  return { deleted: true };
}

// 出行清单模板 —— 借鉴开源项目 youzhijianmain 的「标签选择器 + 预设清单」：
// 新手不知道要带什么，一键套用通用模板，已存在的同名项自动跳过，可重复点击不会产生重复。
const CHECKLIST_TEMPLATE = [
  '身份证', '学生证', '银行卡 / 现金', '车票 / 机票行程单',
  '手机充电器', '充电宝', '耳机', '相机',
  '换洗衣物', '外套', '舒适的鞋', '睡衣',
  '牙刷 / 毛巾', '护肤品', '防晒霜', '洗漱包',
  '常用药', '创可贴', '晕车药', '驱蚊液',
  '雨伞', '水杯', '纸巾', '行李锁'
];

function applyChecklistTemplate(ctx) {
  const tripId = n(ctx.params[0]);
  assertTripOwner(tripId, ctx.userId);

  const existing = new Set(
    db.prepare('SELECT text FROM checklists WHERE trip_id=?').all(tripId).map(r => r.text)
  );
  let order = db.prepare('SELECT MAX(sort_order) m FROM checklists WHERE trip_id=?').get(tripId).m || 0;
  const ins = db.prepare('INSERT INTO checklists (trip_id,text,sort_order) VALUES (?,?,?)');

  let added = 0;
  withTransaction(() => {
    CHECKLIST_TEMPLATE.forEach(text => {
      if (existing.has(text)) return;
      order += 1;
      ins.run(tripId, text, order);
      added += 1;
    });
  });

  return {
    added,
    skipped: CHECKLIST_TEMPLATE.length - added,
    total: CHECKLIST_TEMPLATE.length
  };
}

function listNotes(ctx) {
  return db.prepare(`SELECT * FROM notes WHERE user_id=? ORDER BY updated_at DESC`).all(ctx.userId);
}

function noteDay(tripId, value) {
  const day = value == null ? 1 : Number(value);
  if (!Number.isInteger(day) || day < 1 || (tripId &&
      !db.prepare('SELECT 1 FROM trip_days WHERE trip_id=? AND day_index=?').get(tripId, day))) {
    throw AppError.badRequest('备忘日期不在行程内');
  }
  return day;
}

function addNote(ctx) {
  const b = ctx.body;
  const title = requiredText(b.title, '标题', 100);
  let tripId = null;
  if (b.trip_id !== undefined && b.trip_id !== null && b.trip_id !== '') {
    tripId = n(b.trip_id);
    if (!Number.isInteger(tripId) || tripId <= 0) throw AppError.badRequest('trip_id 无效');
    assertTripOwner(tripId, ctx.userId);
  }
  const r = db.prepare('INSERT INTO notes (user_id,trip_id,title,body,day) VALUES (?,?,?,?,?)')
    .run(ctx.userId, tripId, title, String(b.body || '').slice(0, 2000), noteDay(tripId, b.day));
  return db.prepare('SELECT * FROM notes WHERE id=?').get(Number(r.lastInsertRowid));
}

function updateNote(ctx) {
  const b = ctx.body;
  const item = db.prepare('SELECT * FROM notes WHERE id=? AND user_id=?').get(n(ctx.params[0]), ctx.userId);
  if (!item) throw AppError.notFound('备忘录不存在');
  const title = b.title === undefined ? item.title : requiredText(b.title, '标题', 100);
  const body = b.body === undefined ? item.body : String(b.body || '').slice(0, 2000);
  db.prepare(`UPDATE notes SET title=?, body=?, day=?, updated_at=datetime('now') WHERE id=?`)
    .run(title, body, b.day === undefined ? item.day : noteDay(item.trip_id, b.day), item.id);
  return db.prepare('SELECT * FROM notes WHERE id=?').get(item.id);
}

function deleteNote(ctx) {
  const r = db.prepare('DELETE FROM notes WHERE id=? AND user_id=?').run(n(ctx.params[0]), ctx.userId);
  if (!r.changes) throw AppError.notFound('备忘录不存在');
  return { deleted: true };
}

// ---------- 住宿（s08 添加住宿弹层）----------
// 一个行程一条住宿；meta 按实际地址与行程晚数动态生成，不再写死「第 1 晚」。
function formatStay(s, trip) {
  if (!s) return null;
  const city = (trip && trip.city) || '';
  const totalDays = trip && trip.start_date && trip.end_date
    ? Math.max(1, dayCountBetween(trip.start_date, trip.end_date))
    : 1;
  const nights = Math.max(0, totalDays - 1);
  const spanText = nights > 0 ? `共 ${nights} 晚` : '当日住宿';
  const place = s.address || (city ? `${city}市区` : '行程住宿');
  return {
    ...s,
    meta: `${place} · ${spanText}`
  };
}

function getStay(ctx) {
  const trip = getTrip(ctx);   // 鉴权：确认是本人行程
  const s = db.prepare('SELECT * FROM stays WHERE trip_id = ?').get(n(ctx.params[0]));
  return formatStay(s, trip);
}

function saveStay(ctx) {
  getTrip(ctx);
  const b = ctx.body;
  const name = requiredText(b.name, '住宿名称', 100);
  const { lat, lng } = sanitizeCoordPair(b.lat, b.lng);
  db.prepare(`INSERT INTO stays (trip_id, name, address, phone, note, lat, lng)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(trip_id) DO UPDATE SET
      name=excluded.name, address=excluded.address, phone=excluded.phone,
      note=excluded.note, lat=excluded.lat, lng=excluded.lng,
      updated_at=datetime('now')`)
    .run(n(ctx.params[0]), name, b.address || '', b.phone || '', b.note || '', lat, lng);
  return getStay(ctx);
}

function deleteStay(ctx) {
  getTrip(ctx);
  const r = db.prepare('DELETE FROM stays WHERE trip_id = ?').run(n(ctx.params[0]));
  return { deleted: r.changes > 0 };
}

// 助手：优先调用真实大模型（基于当前行程数据 + 按需注入高德实时天气）；未配置 key 或调用失败时降级到动态规则回复。
const WEATHER_Q_RE = /天气|气温|温度|下雨|降雨|带伞|雨具|冷不冷|热不热|穿什么|穿搭|晴|多云|阴天|下雪|台风|风大|预报/;

function extractWeatherCity(question, trip) {
  const known = llm.detectCity(question);
  if (known) return known;
  const m = String(question || '').match(/(?:在|去|查一下|看看|请问)?([\u4e00-\u9fa5]{2,5}?)(?:市)?(?:今天|明天|后天|近期|最近|这几天|周末|现在)?(?:的)?(?:天气|气温|温度|下雨|穿什么|冷不冷|热不热|预报)/);
  if (m) {
    const candidate = m[1].replace(/^(?:请问|帮我|查一下|看看|查询|问下|想知道|告诉我)/, '').trim();
    if (candidate.length >= 2 && !/^(?:今天|明天|后天|现在|最近|近期|这几天|周末|当地|那里|这里|那边|目的地|行程|旅行)$/.test(candidate)) {
      return candidate;
    }
  }
  return (trip && trip.city) ? String(trip.city).trim() : '';
}

function formatWeatherContext(fc) {
  if (!fc || !Array.isArray(fc.casts) || !fc.casts.length) return '';
  const lines = fc.casts.slice(0, 4).map(c =>
    `- ${c.date}：白天${c.dayWeather} / 夜间${c.nightWeather}，${c.nightTemp}~${c.dayTemp}℃${c.wind ? '，' + c.wind : ''}`
  );
  return `【实时天气预报】（高德实时数据，城市：${fc.city}，更新时间：${fc.updated || '最新'}，今日日期：${todayStr()}）\n${lines.join('\n')}`;
}

async function fetchLiveWeatherForAssistant(question, trip) {
  if (!WEATHER_Q_RE.test(question) || !amap.keyConfigured()) return null;
  const city = extractWeatherCity(question, trip);
  if (!city) return null;
  try {
    return await Promise.race([
      amap.weather({ query: { city } }),
      new Promise(resolve => setTimeout(() => resolve(null), 3000))
    ]);
  } catch (err) {
    return null;
  }
}

function ruleAnswer(question, tripCtx, weatherData) {
  const trip = tripCtx && tripCtx.trip;
  const budget = tripCtx && tripCtx.budget;
  const days = (tripCtx && tripCtx.days) || [];
  const city = (weatherData && weatherData.city) || (trip && trip.city) || '目的地';

  let budgetText = '';
  if (trip && trip.budget) {
    const spent = budget ? budget.spent : 0;
    const rem = budget ? budget.remaining : (trip.budget - spent);
    budgetText = `「${trip.title}」总预算 ${trip.budget} 元，已记账 ${spent} 元，剩余 ${rem} 元。`;
  } else if (budget && budget.spent > 0) {
    budgetText = `当前已记账支出 ${budget.spent} 元（尚未设置总预算）。`;
  }

  if (WEATHER_Q_RE.test(question)) {
    if (weatherData && Array.isArray(weatherData.casts) && weatherData.casts.length) {
      const today = weatherData.casts[0];
      const next = weatherData.casts[1];
      const tail = next ? `；明天（${next.date}）${next.dayWeather}，${next.nightTemp}~${next.dayTemp}℃` : '';
      return `${weatherData.city}今天（${today.date}）白天${today.dayWeather}，夜间${today.nightWeather}，气温 ${today.nightTemp}~${today.dayTemp}℃${today.wind ? '，' + today.wind : ''}${tail}。出门建议留意温差并视天气备好雨具。`;
    }
    const withWeather = days.filter(d => d.weather).map(d => `第${d.day_index}天 ${d.weather}${d.temp ? ' ' + d.temp : ''}`);
    if (withWeather.length) return `${city}行程天气参考：${withWeather.join('；')}。出门建议随身备伞并留意实时预报。`;
    return trip ? `${city}近期实时天气可在「当日计划 → 天气」中查看，建议出行前留意预报并备好雨具。` : '先选定行程后，我可以结合目的地天气给你穿衣和避雨建议。';
  }
  if (/吃什么|美食|餐厅/.test(question)) {
    const foodItems = [];
    days.forEach(d => (d.items || []).forEach(i => { if (i.category === '餐饮') foodItems.push(i.name); }));
    if (foodItems.length) return `当前日程已安排的餐饮有：${foodItems.join('、')}；也可以在「收藏 → 搜索地点」查找更多${city}美食。`;
    return trip ? `目前日程里还没有「餐饮」安排，可以在「收藏」里搜索${city}本地美食并加入每日计划。` : '先创建或选定目的地行程，我就能结合当地帮你推荐吃什么。';
  }
  if (/路线|怎么走|交通|太赶|压缩|节奏|安排/.test(question)) {
    if (!trip) return '还没有选定行程，可以先在行程页新建或用 AI 生成一份行程，再帮你优化每天路线。';
    const summary = days
      .filter(d => (d.items || []).length > 0)
      .map(d => `第${d.day_index}天(${d.items.length}站)：${d.items.map(i => i.name).join(' → ')}`);
    if (!summary.length) return `「${trip.title}」目前还没有具体日程安排，可以先去当日计划添加地点或用 AI 排程。`;
    const busy = days.filter(d => (d.items || []).length >= 5).map(d => `第${d.day_index}天`);
    const paceTip = busy.length ? `${busy.join('、')}安排较满，可在当日计划点击「一键优化」或删减部分站点。` : '每天站点数量适中，可在当日计划使用「一键优化」减少折返。';
    return `${summary.slice(0, 2).join('；')}。${paceTip}`;
  }
  if (/预算|花多少|多少钱/.test(question)) {
    return budgetText || '当前还没有预算或记账数据，在「旅行账本」记几笔后我就可以帮你核算。';
  }
  if (trip) {
    const totalStops = days.reduce((s, d) => s + (d.items || []).length, 0);
    return `当前查看的是「${trip.title}」（${trip.city}，${trip.start_date} 至 ${trip.end_date}），共 ${days.length} 天、${totalStops} 个日程安排。你可以问我路线节奏、天气或预算情况。`;
  }
  return '目前还没有选定行程，可以先新建或用 AI 生成一段旅程，之后我可以帮你分析天气、路线和预算。';
}

async function assistantChat(ctx) {
  const question = String(ctx.body.question || '').trim();
  if (!question) throw AppError.badRequest('缺少 question');
  // trip_id 可省略，但传了就必须是正整数；"abc" 会被 n() 变 NaN 直接进 SQL 报 500
  const rawTripId = ctx.body.trip_id ?? null;
  const tripId = rawTripId === null ? null : n(rawTripId);
  if (tripId !== null && (!Number.isInteger(tripId) || tripId <= 0)) {
    throw AppError.badRequest('trip_id 无效');
  }

  // 取真实行程上下文（限定本人，避免越权读取）
  let trip = null, budget = null, days = [], expenses = [];
  if (tripId) {
    trip = db.prepare('SELECT * FROM trips WHERE id=? AND user_id=? AND deleted_at IS NULL').get(tripId, ctx.userId) || null;
    if (trip) {
      budget = budgetSummary(trip); // budget 已在 SELECT * 行里，分类聚合复用 budgetSummary
      const dayRows = db.prepare('SELECT * FROM trip_days WHERE trip_id=? ORDER BY day_index').all(tripId);
      const itemRows = dayRows.length
        ? db.prepare(`SELECT i.* FROM day_items i JOIN trip_days d ON d.id=i.day_id
            WHERE d.trip_id=? ORDER BY i.day_id, i.sort_order`).all(tripId)
        : [];
      const itemsByDay = new Map();
      itemRows.forEach(it => {
        if (!itemsByDay.has(it.day_id)) itemsByDay.set(it.day_id, []);
        itemsByDay.get(it.day_id).push(it);
      });
      days = dayRows.map(d => ({ ...d, items: itemsByDay.get(d.id) || [] }));
      expenses = db.prepare('SELECT category, amount, note FROM expenses WHERE trip_id=? ORDER BY id DESC LIMIT 5').all(tripId);
    }
  }

  const storedTripId = trip ? trip.id : null;
  db.prepare('INSERT INTO assistant_messages (user_id,trip_id,role,content) VALUES (?,?,?,?)')
    .run(ctx.userId, storedTripId, 'user', question);

  const tripCtx = { trip, budget, days, expenses };
  const weatherData = await fetchLiveWeatherForAssistant(question, trip);
  const weatherContext = formatWeatherContext(weatherData);
  let answer, source;
  if (llm.isConfigured()) {
    try {
      const baseContext = llm.buildContext(trip, budget, days, expenses);
      const context = weatherContext ? `${baseContext}\n\n${weatherContext}` : baseContext;
      const r = await llm.ask(question, context);
      answer = r.answer;
      source = r.source;
    } catch (err) {
      // 大模型不可用不影响用户体验：记服务端日志，回退规则回复
      console.error('[voyage-server] 大模型调用失败，已降级规则回复:', err && err.message);
      answer = ruleAnswer(question, tripCtx, weatherData);
      source = 'rule';
    }
  } else {
    answer = ruleAnswer(question, tripCtx, weatherData);
    source = 'rule';
  }

  db.prepare('INSERT INTO assistant_messages (user_id,trip_id,role,content) VALUES (?,?,?,?)')
    .run(ctx.userId, storedTripId, 'assistant', answer);
  return { answer, source };
}

function listAssistant(ctx) {
  const raw = ctx.query && ctx.query.trip_id;
  const tid = raw ? n(raw) : null;
  if (tid && Number.isInteger(tid) && tid > 0) {
    return db.prepare(`SELECT role, content, created_at FROM assistant_messages
      WHERE user_id=? AND (trip_id=? OR trip_id IS NULL) ORDER BY id`).all(ctx.userId, tid);
  }
  return db.prepare(`SELECT role, content, created_at FROM assistant_messages
    WHERE user_id=? ORDER BY id`).all(ctx.userId);
}

function clearAssistant(ctx) {
  const raw = ctx.query && ctx.query.trip_id;
  const tid = raw ? n(raw) : null;
  let r;
  if (tid && Number.isInteger(tid) && tid > 0) {
    r = db.prepare('DELETE FROM assistant_messages WHERE user_id=? AND trip_id=?').run(ctx.userId, tid);
  } else {
    r = db.prepare('DELETE FROM assistant_messages WHERE user_id=?').run(ctx.userId);
  }
  return { deleted: r.changes };
}

// ---------- AI 排程（预览 + 导入）----------
// 借鉴开源 travel-road-sage 的「AI 生成攻略」：先生成结构化草稿给用户看，确认后才落库。
// 这样模型出错也不会污染已有行程，用户可以只导入满意的部分。
async function aiPlan(ctx) {
  const trip = getTrip(ctx);
  const b = ctx.body || {};
  const overrideCity = String(b.city || '').trim().slice(0, 50);
  const startDate = b.start_date ? validDate(b.start_date, '开始日期') : trip.start_date;
  const endDate = b.end_date ? validDate(b.end_date, '结束日期') : trip.end_date;
  if (startDate && endDate && endDate < startDate) throw AppError.badRequest('结束日期不能早于开始日期');
  const targetTrip = {
    ...trip,
    city: overrideCity || trip.city,
    start_date: startDate,
    end_date: endDate
  };
  const preferences = String(b.preferences || '').slice(0, 200);
  let spots = db.prepare('SELECT name, category FROM spots WHERE city=? ORDER BY rating DESC LIMIT 12').all(targetTrip.city);
  // 地点库没有该城市时借用内置攻略库的地点当候选，模型输出更有依据
  if (!spots.length) {
    const guide = cityGuides.findGuide(targetTrip.city);
    if (guide) spots = cityGuides.guideSpots(guide).map(name => ({ name, category: '景点' }));
  }
  return llm.planTrip(targetTrip, preferences, spots);
}

// ---------- 快速规划（无需先建行程）----------
// 城市库命中走攻略库，配了大模型 key 则优先模型并拿攻略库压幻觉；
// 都不行退通用模板。days 限 1~10，出发日期缺省为明天。
async function quickPlan(ctx) {
  const city = requiredText(ctx.body.city, '目的地', 50);
  const days = ctx.body.days === undefined ? 3 : Math.trunc(Number(ctx.body.days));
  const startDate = ctx.body.start_date ? validDate(ctx.body.start_date, '出发日期') : '';
  const preferences = String(ctx.body.preferences || '').slice(0, 200);
  return llm.quickPlan({ city, days, startDate, preferences });
}

function plannerCities() {
  return { cities: cityGuides.cityNames() };
}

async function parsePlan(ctx) {
  const b = ctx.body || {};
  const rawText = String(b.text || '').trim();
  const xhsUrl = xhsParser.extractXhsUrl(rawText);
  let parseText = rawText;
  let linkInfo = null;
  let note;

  if (xhsUrl) {
    const extraText = xhsParser.stripXhsBoilerplate(rawText);
    try {
      note = await xhsParser.fetchXhsNote(xhsUrl);
      const parts = [note.text];
      if (extraText && extraText.length >= 6 && !note.text.includes(extraText)) {
        parts.push(extraText);
      }
      parseText = parts.join('\n').slice(0, 4000);
      linkInfo = {
        platform: 'xhs',
        url: note.url,
        title: note.title || '',
        author: note.author || '',
        fetched: true
      };
    } catch (err) {
      // 如果用户粘贴的内容除了短口令外本身就包含较长攻略正文，继续解析正文并附带提醒；
      // 仅贴了链接或短标题时如实报错，绝不拿短标题猜假行程。
      if (extraText.length >= 30) {
        parseText = extraText.slice(0, 4000);
        linkInfo = {
          platform: 'xhs',
          url: xhsUrl,
          title: '',
          author: '',
          fetched: false,
          warning: (err && err.message) || '未能读取该链接，已改用粘贴的文字进行解析'
        };
      } else {
        throw err;
      }
    }
  }

  if (note) {
    const images = await readNoteImages(note.images);
    Object.assign(linkInfo, images);
    const body = [note.desc, xhsParser.stripXhsBoilerplate(rawText)].filter(Boolean).join('\n').trim();
    const imageOnly = !note.desc || /^(?:详细)?(?:攻略|路线|行程|内容|详情)?(?:都|全|请)?(?:见图|看图|在图|如图|在配图|见配图|看配图|图中)/.test(note.desc.trim());
    if (!images.pages.length && (parseText.length < 6 ||
        (imageOnly && !/Day\s*\d|第[一二三四五六七八九十\d]+天|→|->|\d{1,2}[:：]\d{2}/i.test(body)))) {
      throw new AppError((images.warning || '公开页面没有可读的攻略配图。') + '请粘贴包含具体地点的攻略文字。', 422);
    }
  }

  const draft = await llm.parseGuideText({
    text: parseText,
    pages: linkInfo?.pages,
    startDate: b.start_date
  });
  if (!draft.days?.some(d => d.items?.length)) {
    throw new AppError('未识别出明确的旅游地点，请补充景点名称或按天排列的路线。', 422);
  }
  if (draft && Array.isArray(draft.days) && draft.days.length && draft.city && draft.city !== '旅行地' && amap.keyConfigured()) {
    const startDate = draft.days[0].date;
    const endDate = draft.days[draft.days.length - 1].date;
    const coords = await planCoordinates(draft.city, startDate, endDate, draft.days, !!linkInfo?.pages?.length);
    draft.days.forEach(d => {
      (d.items || []).forEach(it => {
        const g = it && it.lat == null && it.lng == null ? coords[it.name] : null;
        if (g) { it.lat = g.lat; it.lng = g.lng; }
      });
    });
  }
  if (draft && Array.isArray(draft.days)) {
    draft.days = draft.days.map(d => ({
      ...d,
      route: buildDayRoute(d.items)
    }));
  }
  if (linkInfo) {
    draft.link_info = linkInfo;
    if (linkInfo.title && (!draft.title || /行程草稿$/.test(draft.title))) {
      draft.title = linkInfo.title.slice(0, 30);
    }
  }
  return draft;
}

async function applyAiPlan(ctx) {
  const trip = getTrip(ctx);
  const days = Array.isArray(ctx.body.days) ? ctx.body.days : [];
  if (!days.length) throw AppError.badRequest('没有可导入的行程');

  const coords = await planCoordinates(trip.city, trip.start_date, trip.end_date, days);
  const result = withTransaction(() => insertPlan(trip.id, days, coords));
  if (!trip.cover && trip.city) {
    backfillTripCoverIfEmpty(trip.id, trip.city, firstScenicSpotName(days));
  }
  return result;
}

async function saveQuickPlan(ctx) {
  const { city, startDate, endDate } = checkTripInput(ctx.body);
  const { days } = ctx.body;
  if (!Array.isArray(days) || !days.length || days.length > 10 ||
      days.some(d => !d || !d.date || d.date < startDate || d.date > endDate ||
        !Array.isArray(d.items) || d.items.length > 8)) {
    throw AppError.badRequest('请检查行程日期和每日安排');
  }
  // 外部请求在事务前完成，避免等待网络期间占用 SQLite 写锁。
  const coords = await planCoordinates(city, startDate, endDate, days);
  return createTrip(ctx, { days, coords });
}

// 图上常见的是景点简称。只匹配同城同名或常见景区后缀，不取附近停车场、分店等结果。
async function imageStopLocation(name, city) {
  const region = city.trim().replace(/市$/, '');
  const clean = text => text.replace(/\s/g, '').replace(/[（）]/g, ch => ch === '（' ? '(' : ')');
  const wanted = clean(name);
  try {
    const result = await amap.search({ query: { keyword: name, city, pageSize: 8 } });
    const candidates = result.list.filter(p => p.location && p.city.replace(/市$/, '') === region);
    const match = candidates.find(p => clean(p.name) === wanted) || candidates.find(p => {
      const label = clean(p.name).replace(/(?:风景名胜区|风景区|景区|遗址公园|公园)$/, '');
      return label === wanted || label === region + wanted;
    });
    if (match) return match.location;
  } catch { /* 部分 Key 只开通了地理编码 */ }
  try {
    const result = await amap.geocode({ query: { address: name, city } });
    if (result.formatted_address.includes(region) && clean(result.formatted_address).includes(wanted)) {
      return result.location;
    }
  } catch { /* 未匹配时保留名称，由用户核对 */ }
  return null;
}

async function planCoordinates(city, startDate, endDate, days, fromImages = false) {
  const coordMap = Object.create(null);
  if (amap.keyConfigured() && city) {
    const names = [];
    days.slice(0, 10).forEach(d => {
      if (!d || !d.date || d.date < startDate || d.date > endDate) return;
      (Array.isArray(d.items) ? d.items : []).slice(0, 8).forEach(it => {
        const nm = String((it && it.name) || '').trim().slice(0, 100);
        if (nm && it.lat == null && it.lng == null && !names.includes(nm)) names.push(nm);
      });
    });
    const targetNames = names.slice(0, 15);
    const budgetMs = Math.min(Math.max(targetNames.length * 450 + 1500, 3000), 8000);
    const deadline = Date.now() + budgetMs;
    const jobs = mapLimit(targetNames, fromImages ? 2 : targetNames.length, async nm => {
      if (Date.now() >= deadline) return;
      const geo = fromImages ? await imageStopLocation(nm, city) : await tryGeocodeCoords(nm, city);
      if (geo && Date.now() <= deadline) coordMap[nm] = geo;
    });
    let timer;
    await Promise.race([
      jobs,
      new Promise(resolve => { timer = setTimeout(resolve, budgetMs); })
    ]).finally(() => clearTimeout(timer));
  }

  return coordMap;
}

// 调用方持有事务。写入前重新读取日期，避免使用地理编码期间已失效的记录。
function insertPlan(tripId, days, coordMap) {
  const rows = db.prepare('SELECT id, date FROM trip_days WHERE trip_id=?').all(tripId);
  const byDate = Object.create(null);
  rows.forEach(r => { byDate[r.date] = r.id; });
  // 一次性聚合各天当前最大 sort_order，避免循环里逐条往返查询
  const maxByDay = {};
  if (rows.length) {
    db.prepare('SELECT day_id, MAX(sort_order) m FROM day_items WHERE day_id IN ('
      + rows.map(() => '?').join(',') + ') GROUP BY day_id').all(...rows.map(r => r.id))
      .forEach(r => { maxByDay[r.day_id] = r.m || 0; });
  }
  const ins = db.prepare(`INSERT INTO day_items (day_id,time,name,category,note,duration,lat,lng,sort_order)
    VALUES (?,?,?,?,?,?,?,?,?)`);

  let created = 0;
  days.slice(0, 10).forEach(d => {
    const dayId = byDate[String((d && d.date) || '')];
    if (!dayId) return; // 日期不在本次行程内，跳过而不是报错
    const items = (Array.isArray(d.items) ? d.items : []).slice(0, 8);
    items.forEach(it => {
      const name = String((it && it.name) || '').trim().slice(0, 100);
      if (!name) return;
      const order = (maxByDay[dayId] || 0) + 1;
      maxByDay[dayId] = order; // 同一天多条要递增，别都写成同一个 order
      const geo = coordMap[name] || {};
      const lat = numOrNull(it.lat) ?? geo.lat ?? null;
      const lng = numOrNull(it.lng) ?? geo.lng ?? null;
      ins.run(dayId, String(it.time || '').slice(0, 20), name,
        String(it.category || '').slice(0, 20), String(it.note || '').slice(0, 200),
        String(it.duration || '').slice(0, 20), lat, lng, order);
      created += 1;
    });
  });
  if (!created) throw AppError.badRequest('没有可导入的有效安排');
  return { created };
}

// ---------- 路由表 ----------
// 每项：[方法, 正则, 需登录, handler]
const routes = [
  ['POST', /^\/api\/auth\/login$/, false, authLogin],
  // 只读分享：唯一免登录的业务读接口，只回脱敏快照（无 id / 金额 / 备忘）
  ['GET',  /^\/api\/share\/([A-Za-z0-9]+)$/, false, getSharedTrip],
  // 海报二维码点阵：同样免登录，只回 0/1 矩阵，不回任何行程内容
  ['GET',  /^\/api\/share\/([A-Za-z0-9]+)\/qr$/, false, shareQr],
  // 一键把分享行程抄作业保存为本人行程（需要登录，不复制预算/账目/备忘/清单）
  ['POST', /^\/api\/share\/([A-Za-z0-9]+)\/copy$/, true, copySharedTrip],

  ['GET',  /^\/api\/profile$/,         true,  getProfile],
  ['PUT',  /^\/api\/profile$/,         true,  updateProfile],
  ['POST', /^\/api\/profile\/avatar$/, true,  uploadAvatar],
  ['POST', /^\/api\/uploads\/image$/,  true,  uploadItemImage],

  ['GET',  /^\/api\/trips$/,           true,  listTrips],
  ['GET',  /^\/api\/trips\/trash$/,    true,  listTrash],
  ['POST', /^\/api\/trips$/,           true,  createTrip],
  ['GET',  /^\/api\/trips\/(\d+)$/,    true,  getTrip],
  ['PUT',  /^\/api\/trips\/(\d+)$/,    true,  updateTrip],
  ['DELETE', /^\/api\/trips\/(\d+)$/,  true,  deleteTrip],
  ['POST', /^\/api\/trips\/(\d+)\/restore$/, true, restoreTrip],
  ['DELETE', /^\/api\/trips\/(\d+)\/permanent$/, true, permanentDeleteTrip],
  ['POST', /^\/api\/trips\/(\d+)\/publish$/, true, publishTrip],
  ['GET',  /^\/api\/trips\/(\d+)\/days$/, true, listDays],

  // 攻略广场（公开读 + 登录点赞/一键抄作业）
  ['GET',  /^\/api\/guides$/,            false, listGuides],
  ['GET',  /^\/api\/guides\/(\d+)$/,     false, getGuide],
  ['POST', /^\/api\/guides\/(\d+)\/like$/, true, toggleGuideLike],
  ['POST', /^\/api\/guides\/(\d+)\/copy$/, true, copyGuide],

  // 社区图文帖子（小红书式笔记）
  ['GET',    /^\/api\/posts$/,                       false, listPosts],
  ['POST',   /^\/api\/posts$/,                       true,  createPost],
  ['GET',    /^\/api\/posts\/(\d+)$/,                false, getPost],
  ['DELETE', /^\/api\/posts\/(\d+)$/,                true,  deletePost],
  ['POST',   /^\/api\/posts\/(\d+)\/like$/,          true,  togglePostLike],
  ['POST',   /^\/api\/posts\/(\d+)\/comments$/,      true,  addPostComment],
  ['DELETE', /^\/api\/posts\/(\d+)\/comments\/(\d+)$/, true, deletePostComment],
  ['GET',  /^\/api\/trips\/(\d+)\/members$/, true, listMembers],
  ['POST', /^\/api\/trips\/(\d+)\/members$/, true, addMember],
  ['DELETE', /^\/api\/trips\/(\d+)\/members\/(\d+)$/, true, removeMember],
  ['POST', /^\/api\/trips\/(\d+)\/share$/, true, createShare],
  ['DELETE', /^\/api\/trips\/(\d+)\/share$/, true, revokeShare],

  // 住宿（Owner: zxj）—— ljy 的 s08 弹层由本地 storage 改为接口
  ['GET',    /^\/api\/trips\/(\d+)\/stay$/, true, getStay],
  ['PUT',    /^\/api\/trips\/(\d+)\/stay$/, true, saveStay],
  ['DELETE', /^\/api\/trips\/(\d+)\/stay$/, true, deleteStay],

  ['GET',  /^\/api\/days\/(\d+)\/items$/, true, listItems],
  ['POST', /^\/api\/days\/(\d+)\/items$/, true, addItem],
  ['PUT',  /^\/api\/days\/(\d+)\/order$/, true, saveDayOrder],
  ['POST', /^\/api\/days\/(\d+)\/reorder$/, true, reorderDay],
  ['POST', /^\/api\/days\/(\d+)\/publish-summary$/, true, publishDaySummary],
  ['PUT',    /^\/api\/items\/(\d+)$/, true, updateItem],
  ['DELETE', /^\/api\/items\/(\d+)$/, true, deleteItem],
  ['POST',   /^\/api\/items\/(\d+)\/checkin$/, true, checkinItem],
  ['DELETE', /^\/api\/items\/(\d+)\/checkin$/, true, uncheckinItem],

  ['GET',  /^\/api\/spots$/,           true,  listSpots],
  ['POST', /^\/api\/spots\/import$/,    true,  importSpots],
  ['GET',  /^\/api\/spots\/(\d+)$/,    true,  getSpot],

  ['GET',  /^\/api\/favorites$/,       true,  listFavorites],
  ['POST', /^\/api\/favorites$/,       true,  addFavorite],
  ['DELETE', /^\/api\/favorites\/(\d+)$/, true, removeFavorite],

  ['GET',  /^\/api\/trips\/(\d+)\/budget$/, true, getBudget],
  ['GET',  /^\/api\/trips\/(\d+)\/expenses$/, true, listExpenses],
  ['POST', /^\/api\/trips\/(\d+)\/expenses$/, true, addExpense],
  ['GET',  /^\/api\/expenses\/(\d+)$/, true, getExpense],
  ['PUT', /^\/api\/expenses\/(\d+)$/, true, updateExpense],
  ['DELETE', /^\/api\/expenses\/(\d+)$/, true, deleteExpense],
  ['GET',  /^\/api\/trips\/(\d+)\/settlement$/, true, getSettlement],
  ['GET',  /^\/api\/trips\/(\d+)\/settlement\/plan$/, true, getSettlementPlan],
  ['POST', /^\/api\/trips\/(\d+)\/settlement\/pay$/, true, addSettlementPayment],
  ['DELETE', /^\/api\/trips\/(\d+)\/settlement\/payments\/(\d+)$/, true, deleteSettlementPayment],
  ['POST', /^\/api\/expenses\/(\d+)\/splits$/, true, addSplit],
  ['POST', /^\/api\/expenses\/(\d+)\/splits\/auto$/, true, autoSplit],

  ['GET',  /^\/api\/trips\/(\d+)\/checklist$/, true, listChecklist],
  ['POST', /^\/api\/trips\/(\d+)\/checklist$/, true, addChecklist],
  ['POST', /^\/api\/trips\/(\d+)\/checklist\/template$/, true, applyChecklistTemplate],
  ['PUT',  /^\/api\/checklist\/(\d+)$/,   true, toggleChecklist],
  ['DELETE', /^\/api\/checklist\/(\d+)$/, true, deleteChecklist],

  ['GET',  /^\/api\/notes$/,           true,  listNotes],
  ['POST', /^\/api\/notes$/,           true,  addNote],
  ['PUT',  /^\/api\/notes\/(\d+)$/,    true,  updateNote],
  ['DELETE', /^\/api\/notes\/(\d+)$/,  true,  deleteNote],

  ['POST', /^\/api\/assistant\/chat$/, true,  assistantChat],
  ['GET',  /^\/api\/assistant\/messages$/, true, listAssistant],
  ['DELETE', /^\/api\/assistant\/messages$/, true, clearAssistant],

  // AI 排程：先预览（不落库），确认后再 apply
  ['POST', /^\/api\/trips\/(\d+)\/ai-plan$/, true, aiPlan],
  ['POST', /^\/api\/trips\/(\d+)\/ai-plan\/apply$/, true, applyAiPlan],
  // 快速规划：不依赖已有行程，城市 + 天数直接出路线
  ['POST', /^\/api\/planner\/quick$/,   true, quickPlan],
  ['POST', /^\/api\/planner\/parse$/,   true, parsePlan],
  ['POST', /^\/api\/planner\/save$/,    true, saveQuickPlan],
  ['GET',  /^\/api\/planner\/cities$/,  true, plannerCities],

  // 高德代理（Owner: zxj）—— key 只在后端，队友统一调这些接口
  ['GET',  /^\/api\/amap\/config$/,     true,  amap.config],
  ['GET',  /^\/api\/amap\/search$/,     true,  amap.search],
  ['GET',  /^\/api\/amap\/detail$/,     true,  amap.detail],
  ['GET',  /^\/api\/amap\/geocode$/,    true,  amap.geocode],
  ['GET',  /^\/api\/amap\/regeo$/,      true,  amap.regeo],
  ['GET',  /^\/api\/amap\/direction$/,  true,  amap.direction],
  ['GET',  /^\/api\/amap\/distance$/,   true,  amap.distance],
  ['GET',  /^\/api\/amap\/weather$/,    true,  amap.weather],
];

// 分发请求。返回 true 表示已处理
async function dispatch(req, res, pathname, query) {
  const method = req.method;
  for (const [m, re, needAuth, handler] of routes) {
    if (m !== method) continue;
    const match = pathname.match(re);
    if (!match) continue;
    try {
      // 先鉴权再读请求体：未登录请求不消耗 IO，也不会先暴露「JSON 格式错误」
      let userId = null;
      if (needAuth) {
        userId = userFromRequest({ headers: req.headers, query });
        if (!userId || !db.prepare('SELECT 1 FROM users WHERE id=?').get(userId)) {
          fail(res, '未登录或 token 已过期', 401, 401);
          return true;
        }
      }
      const body = (method === 'POST' || method === 'PUT') ? await readBody(req) : {};
      const data = await handler({ params: match.slice(1), query, body, userId, req });
      ok(res, data);
    } catch (err) {
      // 业务错误只认类型：AppError 自带状态码（400/403/404/409/413/502/503），文案可安全展示；
      // 其余一律 500，只回通用文案，内部细节仅写服务端日志，避免泄漏 SQL 与文件路径。
      if (err instanceof AppError) {
        fail(res, err.message, err.status, err.code);
      } else {
        const msg = err && err.message ? String(err.message) : '';
        console.error('[voyage-server] 内部错误:', method, pathname, msg);
        fail(res, '服务器内部错误，请稍后重试', 500, 500);
      }
    }
    return true;
  }
  return false;
}

module.exports = { dispatch, routes, getSharedTrip };
