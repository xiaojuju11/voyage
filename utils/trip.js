// 当前行程解析：统一「页面已选 id → globalData 缓存 → 行程列表首项」的取值顺序。
// 原 budget / settlement / assistant / expense-edit 四页各写一份，行为易漂移，集中到此处。
const api = require('./api.js');

/**
 * 解析当前行程 id 与标题。
 * @param {string|number} [preferredId] 页面已选中的行程 id（如 URL 传入的 tripId）
 * @param {string} [defaultTitle='当前行程'] 无行程数据时的标题兜底
 * @param {object} [options] { skipListWhenKnown: true } 已知 id 时不再请求列表（保存场景省一次请求）
 * @returns {Promise<{tid: string|number|null, title: string}>}
 */
async function resolveCurrentTrip(preferredId, defaultTitle, options) {
  const app = getApp();
  const globalId = app && app.globalData ? app.globalData.currentTripId : null;
  let tid = preferredId || globalId;
  const title = defaultTitle || '当前行程';
  const opts = options || {};

  // 保存等场景已知 id，无需再拉列表（原 expense-edit 行为）
  if (opts.skipListWhenKnown && tid) {
    return { tid, title };
  }

  // 列表请求失败时向上抛出，由调用页自己的 catch 统一走离线兜底
  const trips = await api.trips.list();
  if (Array.isArray(trips) && trips.length) {
    const target = (tid && trips.find(t => String(t.id) === String(tid))) || trips[0];
    tid = target.id;
    if (app && app.globalData) app.globalData.currentTripId = tid;
    return { tid, title: target.title || target.city || title };
  }
  return { tid, title };
}

module.exports = { resolveCurrentTrip };
