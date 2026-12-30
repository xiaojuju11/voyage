const dns = require('node:dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch (_) {}
const { AppError } = require('./errors');

// 高德地图 Web 服务代理 —— Owner: zxj
//
// 合规说明：高德（AMap）属于中国合规地图服务商白名单；本代理把 key 留在服务端，
// 小程序前端永远看不到 key，也不需要配置 restapi.amap.com 域名。
//
// 申请 key：https://console.amap.com → 应用管理 → 创建应用 → 添加 Key
//           服务平台必须选「Web服务」（不是「微信小程序」），拿到 key 后二选一配置：
//   1）推荐：设置环境变量 AMAP_KEY=你的key，不改任何代码（也不会误提交）
//   2）本地临时：把下面 PLACEHOLDER 常量替换成你的 key，但严禁提交该改动
//
// 未配置 key 时：所有 /api/amap/* 返回明确错误文案，前端据此走本地兜底，不会白屏。
// 本文件不得出现任何真实可用的 key。

const cfg = require('./config');

const PLACEHOLDER = 'Please apply for your own key at the 高德开放平台 and replace this placeholder';
const AMAP_BASE = 'https://restapi.amap.com';
const CACHE_TTL = 5 * 60 * 1000;   // 5 分钟内存缓存，降低 key 的 QPS 消耗
const CACHE_MAX = 200;
const ADCODE_TTL = 24 * 60 * 60 * 1000; // 城市 adcode 几乎不变，缓存 24 小时减少一次串行 geocode
const REQUEST_TIMEOUT = 5000;
// 个人免费版高德 Key 限流约 3 QPS：对真实上游请求做 ~350ms 最小间隔节流，并在触发 QPS 限流时退避重试一次
const MIN_INTERVAL_MS = 350;
const QPS_RETRY_DELAY_MS = 450;
const QPS_MAX_RETRIES = 1;
// 熔断：网络断连立即熔断，单次偶发超时不立刻熔断（连续 2 次超时再进入冷却期），避免冷启动抖动把后续高德请求全部拦死
const BREAKER_COOLDOWN = 30 * 1000;
let breakerUntil = 0;
let consecutiveTimeouts = 0;
let throttleTail = Promise.resolve();
let lastRequestAt = 0;

const cache = new Map();
const inFlight = new Map();
const adcodeCache = new Map();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// 串行预约上游请求时间片：命中缓存 / in-flight 去重的请求不经过这里
async function acquireSlot() {
  const prev = throttleTail;
  let release;
  throttleTail = new Promise(resolve => { release = resolve; });
  await prev;
  try {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
  } finally {
    release();
  }
}

function isQpsError(json, isV4) {
  if (!json || typeof json !== 'object') return false;
  if (isV4) {
    return Number(json.errcode) === 10021
      || /CUQPS_HAS_EXCEEDED_THE_LIMIT/i.test(String(json.errmsg || json.errdetail || ''));
  }
  return String(json.infocode) === '10021'
    || String(json.info || '') === 'CUQPS_HAS_EXCEEDED_THE_LIMIT';
}

function keyConfigured() {
  const k = cfg.AMAP_KEY;
  return !!k && k !== PLACEHOLDER && !/replace this placeholder/.test(k);
}

function requireKey() {
  if (!keyConfigured()) {
    throw new AppError('高德 API key 未配置：请在 server 目录设置环境变量 AMAP_KEY，或替换 amap.js 中的占位符', 503);
  }
  return cfg.AMAP_KEY;
}

function parseLocation(text) {
  const parts = String(text || '').split(',');
  if (parts.length < 2) return null;
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  return Number.isFinite(lng) && Number.isFinite(lat) ? { lng, lat } : null;
}

function normalizePoi(p, full) {
  const field = value => typeof value === 'string' ? value.trim() : '';
  const biz = p.business || p.biz_ext || {};
  const value = biz.rating ?? p.rating;
  const score = Array.isArray(value) ? 0 : Number(value);
  const types = field(p.type).split(';').filter(Boolean);
  const item = {
    id: field(p.id),
    name: field(p.name),
    address: field(p.address) || field(p.adname),
    city: field(p.cityname) || field(p.adname),
    adcode: field(p.adcode),
    category: field(p.typename) || types[types.length - 1] || '',
    location: parseLocation(p.location),
    tel: field(biz.tel) || field(p.tel),
    cost: field(biz.cost) || field(p.cost),
    hours: field(biz.opentime_today) || field(biz.opentime_week) || field(biz.open_time),
    rating: score > 0 && score <= 5 ? score : null
  };
  if (full) item.photos = (Array.isArray(p.photos) ? p.photos : [])
    .filter(photo => photo && /^https?:\/\//i.test(photo.url))
    .map(photo => ({ url: photo.url.replace(/^http:/i, 'https:') }));
  return item;
}

function normalizePath(p) {
  return {
    distance: Number(p.distance || 0),
    duration: Number(p.duration || 0),
    traffic_light: Number(p.traffic_light || 0),
    steps: (p.steps || []).map(s => ({
      instruction: s.instruction || '',
      distance: Number(s.distance || 0),
      duration: Number(s.duration || 0),
      // 高德 driving/walking 的折线字段是 polyline（extensions=all 才返回）；
      // 兼容个别接口版本返回的 path，统一归一为 path，页面 model 只认这一个字段
      path: s.polyline || s.path || ''
    }))
  };
}

// 统一请求高德：带 key、超时、缓存、错误归一化
async function call(path, params, opts) {
  const key = requireKey();
  const isV4 = !!(opts && opts.v4);
  const url = new URL(AMAP_BASE + path);
  url.searchParams.set('key', key);
  if (!isV4) url.searchParams.set('output', 'json');
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    url.searchParams.set(k, String(v));
  }

  const cacheKey = url.toString();   // 仅内存使用，绝不打印（含 key）
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) return cached.value;

  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);

  if (Date.now() < breakerUntil) {
    throw new AppError('高德服务暂时不可用（网络不通，稍后自动重试）', 502);
  }

  const task = (async () => {
    try {
      let attempt = 0;
      while (true) {
        await acquireSlot();
        if (Date.now() < breakerUntil) {
          throw new AppError('高德服务暂时不可用（网络不通，稍后自动重试）', 502);
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
        let json;
        try {
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) throw new AppError('高德服务 HTTP ' + response.status, 502);
          json = await response.json();
        } finally {
          clearTimeout(timer);
        }
        if (isV4) {
          if (Number(json.errcode) !== 0) {
            if (attempt < QPS_MAX_RETRIES && isQpsError(json, true)) {
              attempt += 1;
              await sleep(QPS_RETRY_DELAY_MS);
              continue;
            }
            throw new AppError(json.errmsg || json.errdetail || '高德骑行接口返回异常', 502);
          }
        } else if (String(json.status) !== '1') {
          if (attempt < QPS_MAX_RETRIES && isQpsError(json, false)) {
            attempt += 1;
            await sleep(QPS_RETRY_DELAY_MS);
            continue;
          }
          throw new AppError(json.info || '高德接口返回异常', 502);
        }
        breakerUntil = 0;
        consecutiveTimeouts = 0;
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
        cache.set(cacheKey, { time: Date.now(), value: json });
        return json;
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err && err.name === 'AbortError') {
        consecutiveTimeouts += 1;
        if (consecutiveTimeouts >= 2) breakerUntil = Date.now() + BREAKER_COOLDOWN;
        throw new AppError('高德服务请求超时（' + REQUEST_TIMEOUT / 1000 + ' 秒）', 502);
      }
      consecutiveTimeouts = 0;
      breakerUntil = Date.now() + BREAKER_COOLDOWN;
      // 网络断连、DNS 失败或响应体非 JSON 等外部异常统一归为 502，避免当作 500 内部错误
      throw new AppError('高德服务连接失败，请检查网络', 502);
    } finally {
      inFlight.delete(cacheKey);
    }
  })();

  inFlight.set(cacheKey, task);
  return task;
}

// ---------- 供 routes.js 注册的 handler ----------

// 前端判断 key 是否配置好，未配置时页面可主动隐藏地图相关入口
function config() {
  return { configured: keyConfigured(), provider: 'amap' };
}

// POI 关键词搜索：/v3/place/text
async function search(ctx) {
  const keyword = String(ctx.query.keyword || '').trim();
  if (!keyword) throw AppError.badRequest('缺少 keyword');
  // 景点搜索与通用地点检索分开，避免影响行程编辑、地图选点。
  if (ctx.query.scenic === '1') {
    const known = require('./city-guides').cityNames().find(city => city === keyword.replace(/市$/, ''));
    let region = known || '';
    if (!region) {
      // 高德在城市级别才支持严格限定区域。具体景点直接按名称搜索。
      const geo = await call('/v3/geocode/geo', { address: keyword }).catch(() => null);
      const hit = geo && geo.geocodes && geo.geocodes[0];
      if (hit && ['市', '直辖市', '城市'].includes(hit.level)) region = hit.adcode || keyword;
    }
    const json = await call('/v5/place/text', {
      types: ctx.query.allTypes === '1' ? undefined : '110000',
      keywords: region ? '' : keyword, region,
      city_limit: region ? 'true' : undefined, show_fields: 'business,photos',
      page_num: ctx.query.page || 1, page_size: 20
    });
    return { list: (json.pois || []).map(p => normalizePoi(p, true)).filter(p => p.id && p.name),
      count: Number(json.count || 0) };
  }
  const json = await call('/v3/place/text', {
    keywords: keyword,
    city: ctx.query.city || '',
    page: ctx.query.page || 1,
    offset: ctx.query.pageSize || 20,
    extensions: 'base'
  });
  return { list: (json.pois || []).map(p => normalizePoi(p, false)), count: Number(json.count || 0) };
}

// POI 详情：/v3/place/detail
async function detail(ctx) {
  const id = ctx.query.id;
  if (!id) throw AppError.badRequest('缺少 id');
  const json = await call('/v3/place/detail', { id, extensions: 'all' });
  const p = (json.pois || [])[0];
  if (!p) throw AppError.badRequest('地点不存在');
  return normalizePoi(p, true);
}

// 地理编码：地址 → 经纬度
async function geocode(ctx) {
  const address = String(ctx.query.address || '').trim();
  if (!address) throw AppError.badRequest('缺少 address');
  const json = await call('/v3/geocode/geo', { address, city: ctx.query.city || '' });
  const g = (json.geocodes || [])[0];
  if (!g) throw AppError.badRequest('未找到该地址');
  return {
    location: parseLocation(g.location),
    formatted_address: g.formatted_address || '',
    level: g.level || ''
  };
}

// 逆地理编码：经纬度 → 地址
async function regeo(ctx) {
  const location = ctx.query.location || '';
  if (!/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(location)) {
    throw AppError.badRequest('location 格式应为「经度,纬度」，例如 106.7042,26.5729');
  }
  const json = await call('/v3/geocode/regeo', { location, extensions: 'base' });
  const r = json.regeocode || {};
  return {
    formatted_address: r.formatted_address || '',
    addressComponent: r.addressComponent || {}
  };
}

// 路线规划：驾车 / 步行 / 骑行（骑行使用高德 v4 bicycling 接口，成功码 errcode === 0，路径在 data.paths）
async function direction(ctx) {
  const mode = ctx.query.mode || 'driving';
  if (!['driving', 'walking', 'riding'].includes(mode)) {
    throw AppError.badRequest('mode 仅支持 driving / walking / riding');
  }
  const origin = ctx.query.origin;
  const destination = ctx.query.destination;
  if (!origin || !destination) throw AppError.badRequest('缺少 origin / destination（格式：经度,纬度）');
  if (mode === 'riding') {
    const json = await call('/v4/direction/bicycling', { origin, destination }, { v4: true });
    return { mode, paths: (((json.data || {}).paths) || []).map(normalizePath) };
  }
  // extensions=all 才会返回 steps[].polyline 折线点，否则页面 <map> 的 polyline 画不出线路（全链路测试发现）
  const json = await call('/v3/direction/' + mode, { origin, destination, extensions: 'all' });
  return { mode, paths: (((json.route || {}).paths) || []).map(normalizePath) };
}

// 距离矩阵：批量算距离/耗时，供路线页替换「步行按驾车估算」
// 注意高德官方文档：参数是 origins（复数，多个起点用 | 分隔）+ destination（单数，单个终点）；
// type 必须是数字：0=直线距离，1=驾车导航距离，3=步行距离（仅支持 5km 内）。
async function distance(ctx) {
  const mode = ctx.query.mode === 'walking' ? 'walking' : 'driving';
  const type = mode === 'walking' ? 3 : 1;
  const origins = ctx.query.origins;
  const destination = ctx.query.destination || ctx.query.destinations; // 兼容旧调用方
  if (!origins || !destination) throw AppError.badRequest('缺少 origins / destination（格式：经度,纬度，多个起点用 | 分隔）');
  const json = await call('/v3/distance', { origins, destination, type });
  return {
    mode,
    results: (json.results || []).map(r => ({
      distance: Number(r.distance || 0),
      duration: Number(r.duration || 0)
    }))
  };
}

// 天气：高德天气接口的 city 参数要 adcode（行政区划编码），直接传「贵阳」会报错，
// 所以先用 geocode 把城市名换成 adcode，再取实况 + 未来 4 天预报。
async function weather(ctx) {
  const city = String(ctx.query.city || '').trim();
  if (!city) throw AppError.badRequest('缺少 city');

  const cachedAdcode = adcodeCache.get(city);
  let adcode = cachedAdcode && Date.now() - cachedAdcode.time < ADCODE_TTL ? cachedAdcode.adcode : '';
  if (!adcode) {
    const geo = await call('/v3/geocode/geo', { address: city });
    const g = (geo.geocodes || [])[0];
    if (!g || !g.adcode) throw AppError.notFound('未找到该城市的天气信息');
    adcode = g.adcode;
    if (adcodeCache.size >= CACHE_MAX) adcodeCache.delete(adcodeCache.keys().next().value);
    adcodeCache.set(city, { time: Date.now(), adcode });
  }

  const json = await call('/v3/weather/weatherInfo', { city: adcode, extensions: 'all' });
  const fc = (json.forecasts || [])[0];
  if (!fc) throw AppError.notFound('该城市暂无天气数据');

  return {
    city: fc.city || city,
    adcode,
    updated: fc.reporttime || '',
    casts: (fc.casts || []).map(c => ({
      date: c.date,
      week: c.week || '',
      dayWeather: c.dayweather || '',
      nightWeather: c.nightweather || '',
      dayTemp: Number(c.daytemp),
      nightTemp: Number(c.nighttemp),
      wind: (c.daywind || '') + (c.daypower ? c.daypower + '级' : '')
    }))
  };
}

function resetBreaker() {
  breakerUntil = 0;
  consecutiveTimeouts = 0;
  lastRequestAt = 0;
  throttleTail = Promise.resolve();
  cache.clear();
  inFlight.clear();
  adcodeCache.clear();
}

module.exports = {
  config, search, detail, geocode, regeo, direction, distance, weather, keyConfigured, resetBreaker
};
