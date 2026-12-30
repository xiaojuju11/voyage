// 统一后端请求封装 —— 全组约定（Owner: zxj，其他人只读不改）
// 所有页面请求后端都调用 api.get / api.post，不要自己另写 wx.request。
// 这样换后端地址、加 token 只需要改这一个文件。
//
// 用法：
//   const api = require('../../utils/api');
//   api.get('/trips').then(res => ...)       // res 是后端 { code, data, message } 里的 data
//   api.post('/trips', { title, city, ... })
//
// 各业务模块的方法在文件末尾，直接 api.trips.list() 这样调用即可。

// 发布构建会生成只包含正式 HTTPS 域名或微信云托管配置的 backend.js。
const backend = require('./backend');
const BASE_URL = backend.releaseUrl || '';
const CLOUD_ENV = String(backend.cloudEnv || '').trim();
const CLOUD_SERVICE = String(backend.cloudService || '').trim();
const USE_CLOUD = !!(CLOUD_ENV && CLOUD_SERVICE);
const USE_LOCAL = !BASE_URL && !USE_CLOUD;
const DEV_HOST = backend.devHost || '';
let cloudInited = false;

function ensureCloudReady() {
  if (!USE_CLOUD || cloudInited) return;
  if (typeof wx !== 'undefined' && wx.cloud && typeof wx.cloud.init === 'function') {
    wx.cloud.init({ env: CLOUD_ENV, traceUser: true });
    cloudInited = true;
  }
}

function buildQueryString(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '';
  const parts = [];
  Object.keys(data).forEach((k) => {
    const v = data[k];
    if (v !== undefined && v !== null) {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
    }
  });
  return parts.join('&');
}

function parseBody(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (e) { return {}; }
  }
  return {};
}

function isDevtools() {
  try {
    const info = typeof wx !== 'undefined' && (
      typeof wx.getDeviceInfo === 'function'
        ? wx.getDeviceInfo()
        : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null)
    );
    return !!(info && info.platform === 'devtools');
  } catch (e) {
    return false;
  }
}

function uniqueHosts(list) {
  const out = [];
  list.forEach((h) => {
    const s = String(h || '').trim().replace(/\/+$/, '');
    if (s && out.indexOf(s) < 0) out.push(s);
  });
  return out;
}

const LOCAL_CANDIDATES = USE_LOCAL
  ? uniqueHosts(isDevtools()
    ? ['http://localhost:3000', 'http://127.0.0.1:3000']
    : [DEV_HOST, 'http://localhost:3000', 'http://127.0.0.1:3000'])
  : [BASE_URL];
let activeHost = LOCAL_CANDIDATES[0] || BASE_URL;
const HOST = activeHost;

const inFlightGets = new Map();
const getCache = new Map();
const GET_CACHE_MAX = 80;
// 短时热点缓存：Tab 切来切去或刚返回上一页时 2.5 秒内复用内存结果，写操作立即失效
const HOT_GET_TTL = 2500;

function stableQueryKey(path, data, skipAuth) {
  if (!data || typeof data !== 'object') return (skipAuth ? 'pub:' : '') + path;
  const keys = Object.keys(data).filter(k => data[k] !== undefined && data[k] !== null && data[k] !== '').sort();
  if (!keys.length) return (skipAuth ? 'pub:' : '') + path;
  return (skipAuth ? 'pub:' : '') + path + '?' + keys.map(k => encodeURIComponent(k) + '=' + encodeURIComponent(String(data[k]))).join('&');
}

function clearCache(includeStatic) {
  // 已发出的请求仍会完成。解除合并并在回包时比对 Promise，避免旧值覆盖写入后的读取。
  inFlightGets.clear();
  if (includeStatic) {
    getCache.clear();
    return;
  }
  for (const k of getCache.keys()) {
    if (k.indexOf('/amap/') !== 0 && k.indexOf('/planner/cities') !== 0) getCache.delete(k);
  }
}

let authHandler = null;
function registerAuth(fn) {
  authHandler = typeof fn === 'function' ? fn : null;
}

function getToken() {
  try { return wx.getStorageSync('voyage_token') || ''; } catch (e) { return ''; }
}

function formatFailMsg(err, targetHost) {
  const msg = String((err && err.errMsg) || '');
  if (!USE_LOCAL) return '连接服务失败，请检查网络后重试';
  if (msg.indexOf('url not in domain list') >= 0) {
    return '域名未在白名单，请在开发者工具右上角「详情 → 本地设置」勾选「不校验合法域名」';
  }
  if (msg.indexOf('timeout') >= 0) {
    return '请求超时，请检查网络或稍后重试';
  }
  if (!msg || msg.indexOf('request:fail') === 0) {
    return '连不上后端服务（' + (targetHost || activeHost) + '），请确认已启动 server/server.js，或检查 utils/dev-host.local.js 中的本机 IP';
  }
  return msg;
}

async function request(path, method = 'GET', data = {}, opts = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isPublicShareRead = upperMethod === 'GET' && path.indexOf('/share/') === 0;
  const skipAuth = !!opts.skipAuth || path === '/auth/login' || isPublicShareRead;
  // wx.request 会把值为 undefined 的字段序列化成字符串 "undefined" 发出去，
  // 后端再拿它当筛选条件（city=undefined、scenic=undefined）就永远查不到数据。
  // 这里统一剔除空值，避免请求带上假参数。
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const clean = {};
    Object.keys(data).forEach(k => {
      if (data[k] !== undefined && data[k] !== null) clean[k] = data[k];
    });
    data = clean;
  }
  const canUseGetOpt = upperMethod === 'GET' && !opts._retried && !opts._host && !opts.noCache;
  const cacheKey = canUseGetOpt ? stableQueryKey(path, data, skipAuth) : '';
  const cacheTtl = typeof opts.cacheTtl === 'number' ? opts.cacheTtl : (canUseGetOpt && !skipAuth ? HOT_GET_TTL : 0);

  if (canUseGetOpt && cacheTtl > 0) {
    const hit = getCache.get(cacheKey);
    if (hit && Date.now() - hit.time < cacheTtl) return hit.value;
  }
  if (canUseGetOpt && inFlightGets.has(cacheKey)) {
    return inFlightGets.get(cacheKey);
  }

  const exec = async () => {
    if (!skipAuth && !getToken() && authHandler) {
      await authHandler({ force: false });
    }

    const header = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token && !skipAuth) header.Authorization = 'Bearer ' + token;
    const triedHosts = Array.isArray(opts._triedHosts) ? opts._triedHosts : [];
    const targetHost = opts._host || activeHost;
    const isLongTask = path.indexOf('/ai-plan') >= 0 || path.indexOf('/planner/') === 0 || path.indexOf('/assistant/chat') >= 0;
    // 高德代理后端 3 秒超时，前端 6 秒兜底，避免死等占满并发连接
    const defaultTimeout = isLongTask ? 60000 : (path.indexOf('/amap/') === 0 ? 6000 : 10000);
    const timeout = typeof opts.timeout === 'number' ? opts.timeout : defaultTimeout;

    return new Promise((resolve, reject) => {
      const onSuccess = (res) => {
        if (USE_LOCAL && targetHost !== activeHost) activeHost = targetHost;
        const body = parseBody(res && res.data);
        const statusCode = Number((res && res.statusCode) || 0);
        if (statusCode === 401) {
          // token 失效：清掉本地态与内存缓存，若未重试过且已注册自动登录则刷新 token 后自动重放一次
          if (!skipAuth && !opts._retried && token && getToken() && token !== getToken()) {
            return request(path, upperMethod, data, { ...opts, _retried: true }).then(resolve, reject);
          }
          if (!skipAuth && token === getToken()) {
            try { wx.removeStorageSync('voyage_token'); } catch (e) {}
          }
          clearCache(true);
          if (!skipAuth && !opts._retried && authHandler) {
            authHandler({ force: true })
              .then(() => request(path, upperMethod, data, Object.assign({}, opts, { _retried: true })))
              .then(resolve, reject);
            return;
          }
          const err = new Error(body.message || '登录已过期，请重新登录');
          err.status = 401;
          err.code = body.code || 401;
          return reject(err);
        }
        if (statusCode >= 200 && statusCode < 300 && body.code === 0) {
          if (canUseGetOpt && cacheTtl > 0 && inFlightGets.get(cacheKey) === promise) {
            if (getCache.size >= GET_CACHE_MAX) getCache.delete(getCache.keys().next().value);
            getCache.set(cacheKey, { time: Date.now(), value: body.data });
          } else if (upperMethod !== 'GET' && !skipAuth) {
            // 写操作后清理非静态 GET 缓存，确保随后读取到最新服务端状态
            clearCache(false);
          }
          resolve(body.data);
        } else {
          const err = new Error(body.message || ('HTTP ' + statusCode));
          err.status = statusCode;
          err.code = body.code;
          reject(err);
        }
      };

      const onFail = (err) => {
        const nextTried = triedHosts.concat(targetHost);
        if (USE_LOCAL && (upperMethod === 'GET' || path === '/auth/login') && LOCAL_CANDIDATES.length > 1) {
          const fallbackHost = LOCAL_CANDIDATES.find(h => nextTried.indexOf(h) < 0);
          if (fallbackHost) {
            request(path, upperMethod, data, Object.assign({}, opts, { _host: fallbackHost, _triedHosts: nextTried }))
              .then(resolve, reject);
            return;
          }
        }
        const hostLabel = USE_LOCAL && nextTried.length > 1 ? nextTried.join(' / ') : targetHost;
        const e = new Error(formatFailMsg(err, hostLabel));
        e.offline = true;
        reject(e);
      };

      if (USE_CLOUD) {
        ensureCloudReady();
        if (!wx.cloud || typeof wx.cloud.callContainer !== 'function') {
          const e = new Error('当前微信版本不支持云托管，请更新微信后重试');
          e.offline = true;
          reject(e);
          return;
        }
        const isQueryMethod = upperMethod === 'GET' || upperMethod === 'DELETE' || upperMethod === 'HEAD';
        const qs = isQueryMethod ? buildQueryString(data) : '';
        const callPath = '/api' + path + (qs ? (path.indexOf('?') >= 0 ? '&' : '?') + qs : '');
        const callOpts = {
          config: { env: CLOUD_ENV },
          path: callPath,
          method: upperMethod,
          header: Object.assign({ 'X-WX-SERVICE': CLOUD_SERVICE }, header),
          timeout,
          success: onSuccess,
          fail: onFail
        };
        if (!isQueryMethod) callOpts.data = data;
        wx.cloud.callContainer(callOpts);
        return;
      }

      wx.request({
        url: targetHost + '/api' + path,
        method: upperMethod,
        data,
        header,
        timeout,
        success: onSuccess,
        fail: onFail
      });
    });
  };

  if (!canUseGetOpt) return exec();
  const promise = Promise.resolve().then(exec).finally(() => {
    if (inFlightGets.get(cacheKey) === promise) inFlightGets.delete(cacheKey);
  });
  inFlightGets.set(cacheKey, promise);
  return promise;
}

const get = (path, data, opts) => request(path, 'GET', data, opts);
const post = (path, data, opts) => request(path, 'POST', data, opts);
const put = (path, data, opts) => request(path, 'PUT', data, opts);
const del = (path, data, opts) => request(path, 'DELETE', data, opts);

// ---------- 业务接口方法（按 17 屏分组，队友直接调用） ----------
function resolveUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^\/uploads\//.test(s)) return (activeHost || BASE_URL) + s;
  return s;
}

// 云托管免域名模式下，将 base64 dataUrl 上传到微信云对象存储，返回 cloud:// 文件 ID 供 <image> 直接渲染
function uploadDataUrlToCloud(dataUrl, folder) {
  ensureCloudReady();
  const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || '').trim());
  if (!m) return Promise.reject(new Error('请上传 PNG / JPG / WebP / GIF 格式的图片'));
  const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  const base64 = m[2].replace(/\s+/g, '');
  const fs = typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null;
  const userDir = typeof wx !== 'undefined' && wx.env && wx.env.USER_DATA_PATH;
  if (!fs || !userDir || !wx.cloud || typeof wx.cloud.uploadFile !== 'function') {
    return Promise.reject(new Error('当前环境不支持云存储图片上传'));
  }
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const filePath = userDir + '/voyage_' + stamp + '.' + ext;
  const cloudPath = 'voyage/' + folder + '/' + stamp + '.' + ext;
  try {
    fs.writeFileSync(filePath, base64, 'base64');
  } catch (e) {
    return Promise.reject(new Error('图片临时写入失败，请重试'));
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => { try { fs.unlinkSync(filePath); } catch (_) {} };
    wx.cloud.uploadFile({
      config: { env: CLOUD_ENV },
      cloudPath,
      filePath,
      success(res) {
        cleanup();
        if (res && res.fileID) resolve(res.fileID);
        else reject(new Error('云存储上传未返回文件地址'));
      },
      fail(err) {
        cleanup();
        reject(new Error((err && err.errMsg) || '图片上传失败，请重试'));
      }
    });
  });
}

const auth = {
  login: code => post('/auth/login', { code }, { skipAuth: true }),
  profile: () => get('/profile'),
  updateProfile: data => put('/profile', data),
  uploadAvatar: dataUrl => (
    USE_CLOUD
      ? uploadDataUrlToCloud(dataUrl, 'avatars').then(fileID => put('/profile', { avatar: fileID }))
      : post('/profile/avatar', { dataUrl })
  )
};

const uploads = {
  image: dataUrl => (
    USE_CLOUD
      ? uploadDataUrlToCloud(dataUrl, 'items').then(fileID => ({ url: fileID }))
      : post('/uploads/image', { dataUrl })
  )
};

const trips = {
  list: params => get('/trips', params),
  trash: () => get('/trips/trash'),
  get: id => get('/trips/' + id),
  create: data => post('/trips', data),
  update: (id, data) => put('/trips/' + id, data),
  remove: id => del('/trips/' + id),
  restore: id => post('/trips/' + id + '/restore', {}),
  removePermanent: id => del('/trips/' + id + '/permanent'),
  publish: (id, data) => post('/trips/' + id + '/publish', data || {}),
  days: (id, options) => get('/trips/' + id + '/days', undefined, options),
  members: id => get('/trips/' + id + '/members'),
  addMember: (id, nickname) => post('/trips/' + id + '/members', { nickname }),
  removeMember: (id, uid) => del('/trips/' + id + '/members/' + uid),
  addItem: (dayId, data) => post('/days/' + dayId + '/items', data),
  saveDayOrder: (dayId, itemIds) => put('/days/' + dayId + '/order', { item_ids: itemIds }),
  // 一键优化当天路线：最近邻 + 2-opt 重排 sort_order，返回 before/after/saved（公里）
  reorderDay: dayId => post('/days/' + dayId + '/reorder', {}),
  // 只读分享：create 返回 { share_code, reused }；revoke 关闭后旧链接立即失效
  share: tripId => post('/trips/' + tripId + '/share', {}),
  revokeShare: tripId => del('/trips/' + tripId + '/share'),
  updateItem: (itemId, data) => put('/items/' + itemId, data),
  removeItem: itemId => del('/items/' + itemId),
  checkin: (itemId, data) => post('/items/' + itemId + '/checkin', data || {}),
  uncheckin: itemId => del('/items/' + itemId + '/checkin'),
  publishDaySummary: (dayId, data) => post('/days/' + dayId + '/publish-summary', data || {})
};

// 住宿（s08）—— 一个行程一条，返回对象带 meta 文案可直接展示
const stays = {
  get: tripId => get('/trips/' + tripId + '/stay'),
  save: (tripId, data) => put('/trips/' + tripId + '/stay', data),
  remove: tripId => del('/trips/' + tripId + '/stay')
};

const spots = {
  list: params => get('/spots', params),
  get: id => get('/spots/' + id),
  // 列表接口统一返回 { list, total, limit, offset, hasMore }，传 limit/offset 才真正分页
  favorites: params => get('/favorites', params),
  // 从高德按城市批量补充地点库（同名同城自动跳过）
  importCity: data => post('/spots/import', data),
  addFavorite: data => post('/favorites', data),
  removeFavorite: id => del('/favorites/' + id)
};

const finance = {
  budget: tripId => get('/trips/' + tripId + '/budget'),
  expenses: (tripId, params) => get('/trips/' + tripId + '/expenses', params),
  addExpense: (tripId, data) => post('/trips/' + tripId + '/expenses', data),
  getExpense: id => get('/expenses/' + id),
  updateExpense: (id, data) => put('/expenses/' + id, data),
  removeExpense: id => del('/expenses/' + id),
  settlement: tripId => get('/trips/' + tripId + '/settlement'),
  // 结算方案：谁该转给谁、转多少（在有「分摊汇总」的基础上补净额结算）
  settlementPlan: tripId => get('/trips/' + tripId + '/settlement/plan'),
  paySettlement: (tripId, data) => post('/trips/' + tripId + '/settlement/pay', data),
  removeSettlementPayment: (tripId, pid) => del('/trips/' + tripId + '/settlement/payments/' + pid),
  addSplit: (expenseId, data) => post('/expenses/' + expenseId + '/splits', data),
  // 按方式自动重分摊（equal / by_head / by_share / by_custom），返回最新结算方案
  autoSplit: (expenseId, data) => post('/expenses/' + expenseId + '/splits/auto', data)
};

// 只读分享快照（免登录）
const share = {
  get: code => get('/share/' + encodeURIComponent(code), {}, { skipAuth: true }),
  // 海报二维码点阵：只回 0/1 矩阵，前端用 canvas 逐格画，不用拉网络图片
  qr: code => get('/share/' + encodeURIComponent(code) + '/qr', {}, { skipAuth: true }),
  copy: (code, data) => post('/share/' + encodeURIComponent(code) + '/copy', data || {})
};

const checklist = {
  list: tripId => get('/trips/' + tripId + '/checklist'),
  add: (tripId, data) => post('/trips/' + tripId + '/checklist', data),
  // 一键套用通用出行模板（已存在的同名项自动跳过）
  applyTemplate: tripId => post('/trips/' + tripId + '/checklist/template'),
  toggle: (id, done) => put('/checklist/' + id, { done }),
  remove: id => del('/checklist/' + id)
};

const notes = {
  list: () => get('/notes'),
  add: data => post('/notes', data),
  update: (id, data) => put('/notes/' + id, data),
  remove: id => del('/notes/' + id)
};

const assistant = {
  chat: (question, tripId) => post('/assistant/chat', { question, trip_id: tripId }),
  messages: tripId => get('/assistant/messages', tripId ? { trip_id: tripId } : {}),
  clear: tripId => del('/assistant/messages' + (tripId ? '?trip_id=' + encodeURIComponent(tripId) : ''))
};

// AI 排程（借鉴 travel-road-sage）：先拿草稿预览，确认后 apply 写入时间轴
// quick：免建行程，城市 + 天数直接出小红书式路线（城市库保底，LLM 优先）
const planner = {
  generate: (tripId, preferences, extra) => post('/trips/' + tripId + '/ai-plan', Object.assign({ preferences }, extra || {})),
  apply: (tripId, days) => post('/trips/' + tripId + '/ai-plan/apply', { days }),
  quick: data => post('/planner/quick', data),
  parse: data => post('/planner/parse', data, { timeout: 120000 }),
  save: data => post('/planner/save', data),
  cities: () => get('/planner/cities', undefined, { cacheTtl: 300000 })
};

// 攻略广场（公开读 + 登录点赞/一键抄作业）
const guides = {
  list: params => get('/guides', params, { skipAuth: !getToken() }),
  get: id => get('/guides/' + id, undefined, { skipAuth: !getToken() }),
  like: id => post('/guides/' + id + '/like', {}),
  copy: (id, data) => post('/guides/' + id + '/copy', data || {})
};

// 社区图文帖子（小红书式笔记：发帖、图片、点赞、评论）
const posts = {
  list: params => get('/posts', params, { skipAuth: !getToken() }),
  get: id => get('/posts/' + id, undefined, { skipAuth: !getToken() }),
  create: data => post('/posts', data),
  remove: id => del('/posts/' + id),
  like: id => post('/posts/' + id + '/like', {}),
  comment: (id, content) => post('/posts/' + id + '/comments', { content }),
  deleteComment: (postId, cid) => del('/posts/' + postId + '/comments/' + cid)
};

// 高德地图代理（Owner: zxj）—— 只调我们自己的后端，key 永远不出现在小程序里。
// 坐标统一用「经度,纬度」字符串；高德与微信 map 组件同为 GCJ-02，无需转换。
// 未配置 key 时 config.configured 为 false，页面应走本地兜底。
const amap = {
  config: () => get('/amap/config', undefined, { cacheTtl: 60000 }),
  search: (keyword, city, page) => get('/amap/search', { keyword, city, page }),
  scenic: keyword => get('/amap/search', { keyword, scenic: '1' }, { timeout: 7500 }),
  detail: id => get('/amap/detail', { id }),
  geocode: (address, city) => get('/amap/geocode', { address, city }),
  regeo: (lng, lat) => get('/amap/regeo', { location: lng + ',' + lat }),
  direction: (origin, destination, mode) => get('/amap/direction', { origin, destination, mode }),
  distance: (origins, destination, mode) => get('/amap/distance', { origins, destination, mode }),
  // 城市天气：返回未来 4 天预报（含日期、白天/夜间天气、气温、风力）
  weather: city => get('/amap/weather', { city }, { cacheTtl: 180000 })
};

module.exports = {
  BASE_URL, HOST, USE_LOCAL, USE_CLOUD, CLOUD_ENV, CLOUD_SERVICE,
  registerAuth, clearCache, resolveUrl, get, post, put, del, request,
  auth, uploads, trips, stays, spots, finance, share, checklist, notes, assistant, planner, guides, posts, amap
};
