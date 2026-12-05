// 助手 LLM 分支专项测试 —— 无需真实 API key，完全本地可重复运行
//
// 为什么需要它：smoke-test.js 只验证「未配置 key」的降级路径（source=rule），
// 真实大模型分支（source=llm）从未被执行过。本测试用本地假 OpenAI 兼容服务覆盖：
//   1. 配置 LLM_* 后 assistantChat 走大模型，返回 source=llm 与模型内容
//   2. prompt 里确实带上了当前行程的真实数据（预算/城市/时间轴），不是空上下文
//   3. 大模型失败时自动降级 rule，用户侧仍拿到基于真实数据的回复
//   4. 问答两条消息都落库 assistant_messages
//
// 运行：node server/llm-test.js（自动起停假服务与后端，用独立临时数据库）

const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const config = require('./config');

const FAKE_PORT = 3099;
const APP_PORT = 3013;
const FAKE_ANSWER = '【模拟大模型回答】根据你的行程，建议把预算留给餐饮和门票。';
const TEST_DB = path.join(__dirname, 'data', '.llm-test.db');

let failMode = false;
let lastMessages = null;

const fake = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/_last') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(lastMessages || []));
  }
  if (req.method === 'GET' && req.url.startsWith('/_fail')) {
    failMode = /on=1/.test(req.url);
    res.writeHead(200); return res.end('ok');
  }
  if (req.method === 'POST' && req.url.endsWith('/chat/completions')) {
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw); } catch (_) {}
      lastMessages = body.messages || [];
      // 校验鉴权头确实带上了服务端 key（不打印 key 内容）
      const authOk = (req.headers.authorization || '').startsWith('Bearer ');
      if (failMode || !authOk) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'mock failure' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: FAKE_ANSWER } }] }));
    });
    return;
  }
  res.writeHead(404); res.end();
});

async function waitReady(base, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(base + '/api/ready');
      if (r.ok) return true;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}

async function call(base, p, body, token) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(base + p, {
    method: 'POST', headers: h, body: JSON.stringify(body)
  });
  return { status: r.status, json: await r.json() };
}

(async () => {
  let pass = 0, failn = 0;
  const t = (name, cond, extra = '') => {
    if (cond) { pass++; console.log('  ✓', name, extra); }
    else { failn++; console.log('  ✗', name, extra); }
  };

  try { fs.unlinkSync(TEST_DB); } catch (_) {}
  await new Promise(r => fake.listen(FAKE_PORT, r));
  console.log('\n[LLM 分支专项测试] 假大模型服务已启动:', FAKE_PORT);

  const app = spawn(process.execPath, ['--no-warnings', 'server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(APP_PORT),
      DB_PATH: TEST_DB,
      LOG_REQUESTS: 'false',
      LLM_API_KEY: 'local-test-key',
      LLM_BASE_URL: `http://localhost:${FAKE_PORT}/v1`,
      LLM_MODEL: 'mock-model',
      LLM_TIMEOUT: '3000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let appLog = '';
  app.stdout.on('data', d => appLog += d);
  app.stderr.on('data', d => appLog += d);

  const BASE = `http://localhost:${APP_PORT}`;
  const ready = await waitReady(BASE);
  t('后端启动且就绪', ready, ready ? '' : appLog.slice(-200));

  if (ready) {
    const login = await call(BASE, '/api/auth/login', { code: 'llm-test' });
    const token = login.json.data && login.json.data.token;
    t('登录成功', !!token);

    // 动态创建一条测试行程并写入预算、日程和支出，验证模型与规则降级均读取真实库内数据
    const tripRes = await call(BASE, '/api/trips', {
      title: '蓉城周末行', city: '成都', start_date: '2026-09-10', end_date: '2026-09-12', budget: 3200
    }, token);
    const tripId = tripRes.json.data && tripRes.json.data.id;
    t('创建测试行程', !!tripId);

    const daysRes = await (await fetch(BASE + `/api/trips/${tripId}/days`, {
      headers: { Authorization: 'Bearer ' + token }
    })).json();
    const dayId = daysRes.data && daysRes.data[0] && daysRes.data[0].id;
    await call(BASE, `/api/days/${dayId}/items`, { time: '09:30', name: '人民公园', category: '景点' }, token);
    await call(BASE, `/api/trips/${tripId}/expenses`, { category: '餐饮', amount: 1945, note: '餐食住宿' }, token);

    const chat = await call(BASE, '/api/assistant/chat', { question: '预算还剩多少', trip_id: tripId }, token);
    t('走真实大模型分支', chat.json.code === 0 && chat.json.data.source === 'llm',
      'source=' + (chat.json.data && chat.json.data.source));
    t('返回模型内容', chat.json.data && chat.json.data.answer === FAKE_ANSWER);

    const last = await (await fetch(`http://localhost:${FAKE_PORT}/_last`)).json();
    const sys = (last[0] || {}).content || '';
    const usr = (last[1] || {}).content || '';
    t('system prompt 含角色设定', /Voyage 旅行手账/.test(sys));
    t('上下文含真实城市与行程名', /成都/.test(usr) && /蓉城周末行/.test(usr));
    t('上下文含真实预算 3200', /3200/.test(usr));
    t('上下文含真实已花 1945', /1945/.test(usr));
    t('上下文含时间轴地点', /人民公园/.test(usr));
    t('上下文含用户原始问题', /预算还剩多少/.test(usr));

    const msgs = await (await fetch(BASE + '/api/assistant/messages', {
      headers: { Authorization: 'Bearer ' + token }
    })).json();
    const tail = (msgs.data || []).slice(-2);
    t('问答两条消息落库', tail.length === 2 && tail[0].role === 'user' && tail[1].role === 'assistant');

    // 切换假服务为失败，验证自动降级
    await fetch(`http://localhost:${FAKE_PORT}/_fail?on=1`);
    const down = await call(BASE, '/api/assistant/chat', { question: '预算还剩多少', trip_id: tripId }, token);
    t('大模型失败自动降级', down.json.code === 0 && down.json.data.source === 'rule',
      'source=' + (down.json.data && down.json.data.source));
    t('降级回复仍基于真实数据', /3200|1945|1255/.test((down.json.data || {}).answer || ''));
    t('降级时用户无感（仍有答案）', !!(down.json.data || {}).answer);

    // 有效签名但用户已不存在（如数据库重置后旧缓存 token）→ 一律返回 401，而非 404/500
    const body = Buffer.from(JSON.stringify({ uid: 999999, exp: Math.floor(Date.now() / 1000) + 3600 }))
      .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const sig = crypto.createHmac('sha256', config.JWT_SECRET).update(body).digest()
      .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const orphanToken = body + '.' + sig;
    const orphanProf = await fetch(BASE + '/api/profile', { headers: { Authorization: 'Bearer ' + orphanToken } });
    t('不存在用户 token 查资料返回 401', orphanProf.status === 401, 'status=' + orphanProf.status);
    const orphanTrip = await call(BASE, '/api/trips', { title: '孤儿', city: '北京', start_date: '2026-10-01', end_date: '2026-10-02' }, orphanToken);
    t('不存在用户 token 建行程返回 401（不爆 500 FK）', orphanTrip.status === 401, 'status=' + orphanTrip.status);
  }

  await new Promise((resolve) => {
    app.once('exit', resolve);
    app.kill();
    setTimeout(resolve, 600);
  });
  await new Promise(r => fake.close(r));
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch (_) {}
  }
  console.log('\n===== 结果: ' + pass + ' 通过 / ' + failn + ' 失败 =====');
  process.exit(failn ? 1 : 0);
})().catch(e => {
  console.error('测试异常', e);
  try { fs.unlinkSync(TEST_DB); } catch (_) {}
  process.exit(2);
});
