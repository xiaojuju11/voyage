// 助手大模型接入 —— Owner: zxj
//
// 设计目标：
//   1. 用「合理使用 AI」完成作业要求：助手不是写死 if/else，而是真的能调用大模型。
//   2. 没配 key 或大模型不可用时自动降级到规则回复，期末演示永远能跑通。
//   3. key 只存在服务端环境变量，绝不下发到小程序、绝不写进日志。
//
// 配置（全部可选，不配置就是规则模式）：
//   LLM_API_KEY  大模型 API key，留空则走规则回复
//   LLM_BASE_URL OpenAI 兼容地址，默认 https://api.openai.com/v1
//   LLM_MODEL    模型名，默认 gpt-4o-mini
//   LLM_TIMEOUT  超时毫秒，默认 12000
//
// 兼容任何 OpenAI Chat Completions 服务：OpenAI / DeepSeek / 通义 / 智谱 / 本地 Ollama 等。

const config = require('./config');
const { AppError } = require('./errors');
const cityGuides = require('./city-guides');
const amap = require('./amap');
const { isoOf, parseISO, dayCount, todayStr } = require('../utils/date');

const LLM_API_KEY = config.LLM_API_KEY;
const LLM_BASE_URL = config.LLM_BASE_URL;
const LLM_MODEL = config.LLM_MODEL;
const LLM_TIMEOUT = config.LLM_TIMEOUT;

const SYSTEM_PROMPT = [
  '你是「Voyage 旅行手账」小程序里的智能旅行助手，语气亲切简洁，像旅伴一样给建议。',
  '回答控制在 3 句话以内，优先基于给定的行程数据回答，不要编造数据。',
  '如果用户问的内容不在行程数据里，可以给出通用旅行建议，但不要声称查到了实时信息。',
  '金额单位为人民币元，日期格式为 YYYY-MM-DD。'
].join('\n');

function isConfigured() {
  return !!LLM_API_KEY;
}

// 把结构化行程数据压成简短上下文，避免 token 浪费
function buildContext(trip, budget, days, expenses) {
  if (!trip) return '当前没有选定行程。';
  const lines = [
    `行程：${trip.title}，目的地 ${trip.city}，${trip.start_date} 至 ${trip.end_date}，交通 ${trip.transport || '未定'}`,
    trip.budget ? `总预算 ${trip.budget} 元` : '未设置预算'
  ];
  if (budget) {
    lines.push(`已花 ${budget.spent} 元，剩余 ${budget.remaining} 元`);
    const cats = (budget.categories || []).map(c => `${c.category} ${c.total}`).join('、');
    if (cats) lines.push(`分类支出：${cats}`);
  }
  if (days && days.length) {
    for (const d of days) {
      const names = (d.items || []).map(i => `${i.time} ${i.name}`).join('，');
      lines.push(`第${d.day_index}天 ${d.date} ${d.weather || ''}${d.temp || ''}：${names || '暂无安排'}`);
    }
  }
  if (expenses && expenses.length) {
    lines.push(`最近账目：${expenses.slice(0, 5).map(e => `${e.category} ${e.amount}(${e.note || '无备注'})`).join('、')}`);
  }
  return lines.join('\n');
}

// Chat Completions 统一调用：ask（助手问答）与 llmJsonPlan（排程）共用一段样板，
// 超时用 AbortController 控制，timeoutMs 可按场景放宽（排程输出体量大）。
async function chatCall({ system, user, temperature, maxTokens, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(LLM_BASE_URL + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + LLM_API_KEY
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('大模型 HTTP ' + res.status);
    const json = await res.json();
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (!content || !String(content).trim()) throw new Error('大模型返回空内容');
    return String(content).trim();
  } catch (err) {
    // 文案带上真实超时值：以前排程报错写的是 12s，实际却等了 35s，排查时会误导
    if (err && err.name === 'AbortError') throw new Error('大模型响应超时（' + timeoutMs + 'ms）');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// 返回 { answer, source }；失败时抛错，由调用方决定降级
async function ask(question, context) {
  const answer = await chatCall({
    system: SYSTEM_PROMPT,
    user: `【行程数据】\n${context}\n\n【用户问题】\n${question}`,
    temperature: 0.7,
    maxTokens: 400,
    timeoutMs: LLM_TIMEOUT
  });
  return { answer, source: 'llm' };
}

// ---------- 结构化行程生成（借鉴开源 travel-road-sage 的「AI 生成攻略」） ----------
// 与聊天不同：这里要求模型只输出 JSON，服务端校验后返回「日期 + 时间轴」结构，
// 用户在小程序里预览确认后再写入数据库，避免模型幻觉直接污染行程。

const PLAN_SYSTEM = [
  '你是旅行规划师。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。',
  'JSON 结构：{"title":"行程标题","days":[{"date":"YYYY-MM-DD","items":[{"time":"HH:MM","name":"地点名","category":"景点","note":"一句话理由","duration":"2h"}]}]}',
  '规则：日期必须来自给定列表；每天 3-5 个安排，按时间先后排序；category 只能是 景点/餐饮/交通/住宿/购物 之一；',
  'name 不超过 20 字，note 不超过 40 字；优先使用用户提供的候选地点，不要编造门票价格和营业时间。'
].join('\n');

const MAX_PLAN_DAYS = 10;

function dateList(startDate, endDate) {
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  if (!start || !end) return [];
  // 含头含尾、封顶 10 天；用日历 setDate 递推避免夏令时漂移
  const total = Math.min(dayCount(start, end), MAX_PLAN_DAYS);
  const out = [];
  for (let i = 0; i < total; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    d.setDate(d.getDate() + i);
    out.push(isoOf(d));
  }
  return out;
}

const clip = (v, n) => String(v === undefined || v === null ? '' : v).trim().slice(0, n);

// 解析模型输出：兼容 ```json 包裹、前后多余文字
function parseJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型未返回 JSON');
  return JSON.parse(s.slice(start, end + 1));
}

function normalizePlan(raw, dates, fallbackTitle) {
  const map = {};
  (raw && Array.isArray(raw.days) ? raw.days : []).forEach(d => {
    if (d && dates.indexOf(d.date) >= 0) map[d.date] = d;
  });

  const days = dates.map(date => {
    const d = map[date] || {};
    const items = (Array.isArray(d.items) ? d.items : [])
      .slice(0, 6)
      .map(it => ({
        time: clip(it && it.time, 10),
        name: clip(it && it.name, 30),
        category: clip(it && it.category, 10),
        note: clip(it && it.note, 60),
        duration: clip(it && it.duration, 10)
      }))
      .filter(it => it.name);
    return { date, items };
  });

  return { title: clip((raw && raw.title) || fallbackTitle, 30), days };
}

// 用高德实时拉取目的地景点与餐饮候选，供 LLM 压幻觉及降级组装真实路线
async function fetchAmapCandidates(city) {
  if (!city || !amap.keyConfigured()) return { spots: [], foods: [] };
  const safeSearch = (keyword) => Promise.race([
    amap.search({ query: { keyword, city, page: 1, pageSize: 10 } })
      .then(res => (res && res.list) || [])
      .catch(() => []),
    new Promise(resolve => setTimeout(() => resolve([]), 3000))
  ]);

  const [rawSpots, rawFoods] = await Promise.all([safeSearch('旅游景点'), safeSearch('特色美食')]);
  const mapList = (list, defaultCat) => {
    const seen = new Set();
    return list
      .filter(p => p && p.name && !seen.has(p.name) && seen.add(p.name))
      .map(p => ({
        name: clip(p.name, 24),
        category: defaultCat,
        note: clip(p.address || p.category || '', 40),
        lat: p.location && Number.isFinite(p.location.lat) ? p.location.lat : null,
        lng: p.location && Number.isFinite(p.location.lng) ? p.location.lng : null
      }));
  };

  return {
    spots: mapList(rawSpots, '景点'),
    foods: mapList(rawFoods, '餐饮')
  };
}

// 为 LLM 产出的条目补全来自高德候选的坐标（同名命中即附带，方便路线页直接绘点）
function attachCoords(plan, poiList) {
  if (!plan || !Array.isArray(plan.days) || !poiList || !poiList.length) return plan;
  const byName = new Map();
  poiList.forEach(p => {
    if (p && p.name && p.lat != null && p.lng != null && !byName.has(p.name)) {
      byName.set(p.name, { lat: p.lat, lng: p.lng });
    }
  });
  plan.days.forEach(d => {
    (d.items || []).forEach(it => {
      const hit = byName.get(it.name);
      if (hit) {
        it.lat = hit.lat;
        it.lng = hit.lng;
      }
    });
  });
  return plan;
}

// 从真实地点列表（DB / 高德 POI）按天动态组装时间轴；无任何可用地点时仅留自由探索占位
function buildPoiPlan(dates, city, spotPool, foodPool, title, source) {
  const spots = (spotPool || []).filter(s => s && s.name);
  const foods = (foodPool || []).filter(f => f && f.name);
  if (!spots.length && !foods.length) {
    return {
      title,
      days: dates.map(date => ({
        date,
        items: [{
          time: '10:00',
          name: city + '自由探索',
          category: '景点',
          note: '暂未获取到地点库，导入后可手动添加日程',
          duration: '2h'
        }]
      })),
      source: 'rule'
    };
  }

  let si = 0;
  let fi = 0;
  const pickSpot = () => {
    if (!spots.length) return null;
    const item = spots[si % spots.length];
    si += 1;
    return item;
  };
  const pickFood = () => {
    if (!foods.length) return null;
    const item = foods[fi % foods.length];
    fi += 1;
    return item;
  };

  const days = dates.map(date => {
    const items = [];
    const s1 = pickSpot();
    if (s1) items.push({ time: '09:30', name: s1.name, category: s1.category || '景点', note: s1.note || '上午游览', duration: '2h', lat: s1.lat ?? null, lng: s1.lng ?? null });
    const f1 = pickFood();
    if (f1) items.push({ time: '12:30', name: f1.name, category: '餐饮', note: f1.note || '当地特色餐饮', duration: '1.5h', lat: f1.lat ?? null, lng: f1.lng ?? null });
    const s2 = pickSpot();
    if (s2 && (!s1 || s2.name !== s1.name)) {
      items.push({ time: '14:30', name: s2.name, category: s2.category || '景点', note: s2.note || '下午漫步', duration: '2h', lat: s2.lat ?? null, lng: s2.lng ?? null });
    }
    const f2 = pickFood();
    if (f2 && (!f1 || f2.name !== f1.name)) {
      items.push({ time: '18:30', name: f2.name, category: '餐饮', note: f2.note || '晚餐小聚', duration: '1.5h', lat: f2.lat ?? null, lng: f2.lng ?? null });
    }
    return { date, items };
  });

  return { title, days, source };
}

// 未配置 key / 调用失败时的兜底（行程模式）：优先真实候选地点与高德 POI
async function fallbackPlan(trip, spots, amapData) {
  const dates = dateList(trip.start_date, trip.end_date);
  const realAmap = amapData || await fetchAmapCandidates(trip.city);
  const dbSpots = (spots || []).filter(s => s && s.name && s.category !== '餐饮');
  const dbFoods = (spots || []).filter(s => s && s.name && s.category === '餐饮');
  const spotPool = dbSpots.length ? dbSpots.concat(realAmap.spots) : realAmap.spots;
  const foodPool = dbFoods.length ? dbFoods.concat(realAmap.foods) : realAmap.foods;
  const src = realAmap.spots.length ? 'amap' : (dbSpots.length ? 'guide' : 'rule');
  return buildPoiPlan(dates, trip.city, spotPool, foodPool, trip.city + ' · 行程草稿', src);
}

// ---------- 快速规划（无需先建行程）----------
// 用户给「城市 + 几天」，直接出路线。链路：
//   1. 配了 LLM key → 大模型实时生成，优先结合城市攻略库/高德真实地点压幻觉；
//   2. 没配 key 或大模型失败 → 攻略库命中走 guide，否则高德实时搜真实 POI 动态组装（source='amap'）；
//   3. 外部服务均不可用 → 最小自由探索占位（source='rule'）。
function addDaysIso(iso, n) {
  const d = parseISO(iso);
  if (!d) return '';
  d.setDate(d.getDate() + n);
  return isoOf(d);
}

async function quickPlan(input) {
  const city = String(input && input.city || '').trim().slice(0, 50);
  if (!city) throw AppError.badRequest('目的地不能为空');
  // 注意 days=0 是合法输入（应收敛到 1），不能用 || 3 兜底——0 会被当成缺省
  let dayNum = Math.trunc(Number(input && input.days));
  if (!Number.isFinite(dayNum)) dayNum = 3;
  dayNum = Math.min(Math.max(dayNum, 1), 10);
  const preferences = String(input && input.preferences || '').trim().slice(0, 200);
  const startDate = String(input && input.startDate || '').trim() || addDaysIso(todayStr(), 1);
  if (!parseISO(startDate)) {
    throw AppError.badRequest('出发日期无效');
  }

  const dates = [];
  for (let i = 0; i < dayNum; i += 1) dates.push(addDaysIso(startDate, i));

  const guide = cityGuides.findGuide(city);
  const amapData = guide ? { spots: [], foods: [] } : await fetchAmapCandidates(city);

  if (isConfigured()) {
    const candidates = guide
      ? cityGuides.guideSpots(guide).map(name => name + '（景点）').join('、')
      : amapData.spots.slice(0, 10).map(s => s.name + '（景点）')
          .concat(amapData.foods.slice(0, 6).map(f => f.name + '（餐饮）')).join('、');
    const user = [
      '目的地：' + city,
      '日期：' + dates.join('、'),
      preferences ? '偏好：' + preferences : '偏好：无特别要求',
      '安排参考：每天上午 1 个景点，中午餐饮，下午 1~2 个景点或街区，晚上餐饮或夜景，按就近片区编排减少折返',
      candidates ? '候选地点（优先使用，也可补充知名地点）：' + candidates : ''
    ].filter(Boolean).join('\n');

    try {
      const plan = await llmJsonPlan(user, dates, city + '行程');
      return attachCoords(plan, amapData.spots.concat(amapData.foods));
    } catch (err) {
      console.error('[voyage-server] 快速规划大模型失败，降级本地/高德候选:', err && err.message);
    }
  }

  if (guide) return cityGuides.guidePlan(city, dates);
  const liveAmap = (amapData.spots.length || amapData.foods.length) ? amapData : await fetchAmapCandidates(city);
  return buildPoiPlan(dates, city, liveAmap.spots, liveAmap.foods, city + ' · 精选路线', 'amap');
}

// 大模型 JSON 排程调用：planTrip 与 quickPlan 共用；降级与日志由调用方负责
async function llmJsonPlan(user, dates, fallbackTitle) {
  // 排程输出体量大（10 天 × 5 项 ≈ 4000+ token），超时给足，别让 JSON 写到一半被掐断
  const content = await chatCall({
    system: PLAN_SYSTEM,
    user,
    temperature: 0.4,
    maxTokens: 4000,
    timeoutMs: Math.max(LLM_TIMEOUT, 35000)
  });
  const plan = normalizePlan(parseJson(content), dates, fallbackTitle);
  if (!plan.days.some(d => d.items.length)) throw new Error('模型未生成有效安排');
  return Object.assign(plan, { source: 'llm' });
}

async function planTrip(trip, preferences, spots) {
  const dates = dateList(trip.start_date, trip.end_date);
  if (!dates.length) throw AppError.badRequest('行程日期无效');
  const amapData = (!spots || spots.length < 4) ? await fetchAmapCandidates(trip.city) : { spots: [], foods: [] };
  if (!isConfigured()) return fallbackPlan(trip, spots, amapData);

  const combined = (spots || []).map(s => `${s.name}（${s.category || '地点'}）`)
    .concat(amapData.spots.slice(0, 8).map(s => `${s.name}（景点）`))
    .concat(amapData.foods.slice(0, 4).map(f => `${f.name}（餐饮）`));
  const candidates = Array.from(new Set(combined)).join('、');
  const user = [
    `目的地：${trip.city}`,
    `日期：${dates.join('、')}`,
    `交通：${trip.transport || '未定'}`,
    trip.budget ? `预算：${trip.budget} 元` : '',
    preferences ? `偏好：${preferences}` : '偏好：无特别要求',
    candidates ? `候选地点：${candidates}` : ''
  ].filter(Boolean).join('\n');

  try {
    const plan = await llmJsonPlan(user, dates, trip.city + '行程');
    return attachCoords(plan, amapData.spots.concat(amapData.foods));
  } catch (err) {
    console.error('[voyage-server] AI 排程失败，已降级实时地点库:', err && err.message);
    return fallbackPlan(trip, spots, amapData);
  }
}

module.exports = { isConfigured, buildContext, ask, planTrip, quickPlan, LLM_MODEL };
