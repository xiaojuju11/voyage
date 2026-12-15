// 当前行程解析与跨页缓存一致性管理 —— 统一选定规则与清理边界。
const api = require('./api.js');
const { isoOf, parseISO, midnight } = require('./date.js');

const TRIPS_CACHE_KEY = 'voyage.trips.cache';
const HOME_CACHE_KEY = 'voyage.home.cache';

// 有效的手动选择优先。没有选择时，按进行中、最近出发、最近结束的顺序选择。
function pickActiveTrip(list, preferredId) {
  if (!Array.isArray(list) || !list.length) return null;
  const preferred = preferredId != null && list.find(t => t && String(t.id) === String(preferredId));
  if (preferred) return preferred;
  const today = isoOf(midnight(new Date()));
  let ongoing, upcoming, past;
  for (const t of list) {
    const start = parseISO(t && (t.start_date || t.startDate));
    if (!start) continue;
    const end = parseISO(t.end_date || t.endDate) || start;
    const s = isoOf(start);
    const e = isoOf(end);
    if (s <= today && today <= e) {
      if (!ongoing || s < ongoing.date) ongoing = { trip: t, date: s };
    } else if (s > today) {
      if (!upcoming || s < upcoming.date) upcoming = { trip: t, date: s };
    } else if (!past || e > past.date) past = { trip: t, date: e };
  }
  const picked = ongoing || upcoming || past;
  return picked ? picked.trip : list[0];
}

// 写操作（新建/修改/删除行程、变更日程/成员/账目）后统一清理关联本地缓存，防止多页读到过期数据
function invalidateTripCaches(tripId) {
  if (typeof api.clearCache === 'function') api.clearCache(false);
  const keys = [HOME_CACHE_KEY, TRIPS_CACHE_KEY];
  if (tripId !== undefined && tripId !== null && tripId !== '') {
    const tid = String(tripId);
    keys.push(
      'voyage.trip.cache.' + tid,
      'voyage.ljy.stay.' + tid,
      'voyage.budget.cache.' + tid,
      'voyage.settlement.cache.' + tid,
      'voyage.checklist.cache.' + tid,
      'voyage.members.cache.' + tid
    );
  }
  keys.forEach((k) => {
    try { wx.removeStorageSync(k); } catch (e) {}
  });
}

/**
 * 解析当前行程 id、标题、行程对象与全量行程列表。
 * @param {string|number} [preferredId] 页面已选中的行程 id（如 URL 传入的 tripId）
 * @param {string} [defaultTitle='当前行程'] 无行程数据时的标题兜底
 * @param {object} [options] { skipListWhenKnown: true } 已知 id 时不再请求列表
 * @returns {Promise<{tid: string|number|null, title: string, trip: object|null, trips: array}>}
 */
async function resolveCurrentTrip(preferredId, defaultTitle, options) {
  const app = getApp();
  const globalId = app && app.globalData ? app.globalData.currentTripId : null;
  const rawPreferred = preferredId || globalId;
  const title = defaultTitle || '当前行程';
  const opts = options || {};

  if (opts.skipListWhenKnown && rawPreferred) {
    return { tid: rawPreferred, title, trip: null, trips: [] };
  }

  // 列表请求失败时向上抛出，由调用页自己的 catch 统一处理离线缓存
  const rawList = await api.trips.list();
  // 行程列表返回前可能已经切换了行程，不让迟到的响应覆盖新选择。
  const stillCurrent = app && app.globalData && app.globalData.currentTripId === globalId;
  const trips = Array.isArray(rawList) ? rawList : [];
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key: TRIPS_CACHE_KEY, data: trips });
    else wx.setStorageSync(TRIPS_CACHE_KEY, trips);
  } catch (e) {}

  if (!trips.length) {
    if (stillCurrent) app.globalData.currentTripId = null;
    return { tid: null, title, trip: null, trips: [] };
  }

  const target = pickActiveTrip(trips, rawPreferred);
  const tid = target.id;
  if (stillCurrent) app.globalData.currentTripId = tid;
  return { tid, title: target.title || target.city || title, trip: target, trips };
}

module.exports = { resolveCurrentTrip, pickActiveTrip, invalidateTripCaches, TRIPS_CACHE_KEY };
