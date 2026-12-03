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

const LLM_API_KEY = process.env.LLM_API_KEY || '';
const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const LLM_MODEL = process.env.LLM_MODEL || 'gpt-4o-mini';
const LLM_TIMEOUT = Number(process.env.LLM_TIMEOUT || 12000);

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

module.exports = { isConfigured, buildContext, ask, LLM_MODEL };
