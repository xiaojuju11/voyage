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

// 返回 { answer, source }；失败时抛错，由调用方决定降级
async function ask(question, context) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT);
  try {
    const res = await fetch(LLM_BASE_URL + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + LLM_API_KEY
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0.7,
        max_tokens: 400,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `【行程数据】\n${context}\n\n【用户问题】\n${question}` }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('大模型 HTTP ' + res.status);
    const json = await res.json();
    const answer = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (!answer || !String(answer).trim()) throw new Error('大模型返回空内容');
    return { answer: String(answer).trim(), source: 'llm' };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('大模型响应超时（' + LLM_TIMEOUT + 'ms）');
    throw err;
  } finally {
    clearTimeout(timer);
  }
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

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PLAN_DAYS = 10;

function dateList(startDate, endDate) {
  const start = new Date(String(startDate) + 'T00:00:00');
  const end = new Date(String(endDate) + 'T00:00:00');
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return [];
  const out = [];
  const p = x => (x < 10 ? '0' + x : '' + x);
  for (let i = 0; i < MAX_PLAN_DAYS; i += 1) {
    const d = new Date(start.getTime() + i * DAY_MS);
    if (d > end) break;
    out.push(d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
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

function normalizePlan(raw, dates, trip) {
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

  return {
    title: clip((raw && raw.title) || (trip.city + '行程'), 30),
    days
  };
}

// 未配置 key / 调用失败时的兜底：用候选地点拼一份可用的时间轴，保证功能不白屏
function fallbackPlan(trip, spots) {
  const dates = dateList(trip.start_date, trip.end_date);
  const names = (spots || []).map(s => s.name).filter(Boolean);
  const pool = names.length
    ? names
    : [trip.city + '老城区', trip.city + '博物馆', trip.city + '夜市', trip.city + '公园'];
  const slots = [
    { time: '09:00', category: '景点', duration: '2h' },
    { time: '12:30', category: '餐饮', duration: '1.5h' },
    { time: '15:00', category: '景点', duration: '2h' },
    { time: '18:30', category: '餐饮', duration: '1.5h' }
  ];

  let cursor = 0;
  const days = dates.map(date => {
    const items = slots.map(slot => {
      const name = pool[cursor % pool.length];
      cursor += 1;
      return {
        time: slot.time,
        name,
        category: slot.category,
        note: slot.category === '餐饮' ? '就近找一家本地口味' : '按体力情况灵活调整',
        duration: slot.duration
      };
    });
    return { date, items };
  });
  return { title: trip.city + ' · 轻松排程', days, source: 'rule' };
}

async function planTrip(trip, preferences, spots) {
  const dates = dateList(trip.start_date, trip.end_date);
  if (!dates.length) throw AppError.badRequest('行程日期无效');
  if (!isConfigured()) return fallbackPlan(trip, spots);

  const candidates = (spots || []).map(s => `${s.name}（${s.category || '地点'}）`).join('、');
  const user = [
    `目的地：${trip.city}`,
    `日期：${dates.join('、')}`,
    `交通：${trip.transport || '未定'}`,
    trip.budget ? `预算：${trip.budget} 元` : '',
    preferences ? `偏好：${preferences}` : '偏好：无特别要求',
    candidates ? `候选地点：${candidates}` : ''
  ].filter(Boolean).join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(LLM_TIMEOUT, 20000));
  try {
    const res = await fetch(LLM_BASE_URL + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + LLM_API_KEY
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0.4,
        max_tokens: 1500,
        messages: [
          { role: 'system', content: PLAN_SYSTEM },
          { role: 'user', content: user }
        ]
      }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('大模型 HTTP ' + res.status);
    const json = await res.json();
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    const plan = normalizePlan(parseJson(content), dates, trip);
    // 模型没给出任何安排时不要假装成功，直接走兜底
    if (!plan.days.some(d => d.items.length)) throw new Error('模型未生成有效安排');
    return Object.assign(plan, { source: 'llm' });
  } catch (err) {
    console.error('[voyage-server] AI 排程失败，已降级本地模板:', err && err.message);
    return fallbackPlan(trip, spots);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { isConfigured, buildContext, ask, planTrip, LLM_MODEL };
