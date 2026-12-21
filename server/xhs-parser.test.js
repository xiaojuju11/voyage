'use strict';
process.env.DB_PATH = ':memory:';
process.env.AMAP_KEY = '';
process.env.LLM_API_KEY = '';
process.env.WX_APPSECRET = '';
process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const xhs = require('./xhs-parser');
const { dispatch } = require('./routes');

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  ✓', name);
  } catch (err) {
    fail += 1;
    console.log('  ✗', name, '→', err && err.message ? err.message : err);
  }
}

function makeRes(status, body, headers = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: k => map.get(String(k).toLowerCase()) || null },
    body: null,
    text: async () => body
  };
}

async function call(method, pathname, body, token) {
  const payload = body == null ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.headers = {};
  if (payload) {
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(Buffer.byteLength(payload));
  }
  if (token) req.headers.authorization = 'Bearer ' + token;

  let statusCode = 200;
  let rawBody = '';
  const res = {
    writeHead(code) { statusCode = code; },
    end(chunk) { if (chunk) rawBody += String(chunk); }
  };
  await dispatch(req, res, pathname, {});
  return { status: statusCode, json: JSON.parse(rawBody || '{}') };
}

(async () => {
  console.log('\n[1] 链接识别与 SSRF 白名单校验');
  await t('能从完整小红书分享口令中提取 xhslink.com 链接', async () => {
    const raw = '78 【成都3天2晚攻略 - 小红书】 😆 abc123 😆 http://xhslink.com/a/Demo123 复制本条信息，打开【小红书】App查看精彩内容！';
    assert.equal(xhs.extractXhsUrl(raw), 'http://xhslink.com/a/Demo123');
  });
  await t('拒绝非白名单域名、内网 IP 与携带账号密码的 URL', async () => {
    assert.equal(xhs.isAllowedXhsUrl('http://127.0.0.1:3000/api/trips'), null);
    assert.equal(xhs.isAllowedXhsUrl('https://evil.com/xiaohongshu.com/explore/123'), null);
    assert.equal(xhs.isAllowedXhsUrl('https://user:pass@www.xiaohongshu.com/explore/123'), null);
    assert.equal(xhs.isAllowedXhsUrl('file:///etc/passwd'), null);
    assert.equal(xhs.isAllowedXhsUrl('https://www.xiaohongshu.com:8443/explore/123'), null);
    assert.ok(xhs.isAllowedXhsUrl('https://www.xiaohongshu.com/explore/65abc?xsec_token=xyz'));
  });

  console.log('\n[2] HTML 内容提取（__INITIAL_STATE__ / OpenGraph / 拦截检测）');
  await t('能安全解析含 undefined 的 window.__INITIAL_STATE__', async () => {
    const html = `<html><head></head><body><script>window.__INITIAL_STATE__ = {"note":{"firstNoteId":"n1","noteDetailMap":{"n1":{"note":{"title":"杭州2日慢游攻略","desc":"Day 1：西湖断桥 → 雷峰塔 → 河坊街\\nDay 2：灵隐寺 → 九溪烟树","user":{"nickname":"小橘"},"tagList":[{"name":"杭州旅游"}]}}}},"extra":undefined}</script></body></html>`;
    const note = xhs.extractNoteFromHtml(html);
    assert.equal(note.blocked, false);
    assert.equal(note.title, '杭州2日慢游攻略');
    assert.equal(note.author, '小橘');
    assert.ok(note.desc.includes('西湖断桥'));
    assert.deepEqual(note.tags, ['杭州旅游']);
  });

  await t('无 INITIAL_STATE 时回退 OpenGraph meta 并解码 HTML 实体', async () => {
    const html = `<html><head>
      <meta property="og:title" content="重庆&amp;成都 2日路线 - 小红书">
      <meta name="description" content="Day 1：宽窄巷子 → 人民公园 → 奎星楼街">
    </head><body></body></html>`;
    const note = xhs.extractNoteFromHtml(html);
    assert.equal(note.title, '重庆&成都 2日路线');
    assert.ok(note.desc.includes('宽窄巷子'));
  });

  await t('识别安全验证 / 登录墙页面并标记 blocked', async () => {
    const html = '<html><head><title>小红书 - 安全验证</title></head><body>请完成验证，拖动滑块登录后查看</body></html>';
    const note = xhs.extractNoteFromHtml(html);
    assert.equal(note.blocked, true);
  });

  console.log('\n[3] 抓取重定向与 /api/planner/parse 集成');
  await t('跟随 xhslink 重定向到 xiaohongshu.com 并提取笔记正文', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url === 'http://xhslink.com/a/Ok1') {
        return makeRes(302, '', { location: 'https://www.xiaohongshu.com/explore/note1' });
      }
      return makeRes(200, `<meta property="og:title" content="成都2日攻略 - 小红书"><meta property="og:description" content="Day 1：宽窄巷子 → 人民公园\\nDay 2：武侯祠 → 锦里古街">`);
    };
    const note = await xhs.fetchXhsNote('http://xhslink.com/a/Ok1', { fetchImpl });
    assert.equal(calls.length, 2);
    assert.equal(note.finalUrl, 'https://www.xiaohongshu.com/explore/note1');
    assert.ok(note.text.includes('宽窄巷子'));
  });

  await t('拒绝跳转到非小红书域名的重定向', async () => {
    const fetchImpl = async () => makeRes(302, '', { location: 'http://127.0.0.1:9999/secret' });
    await assert.rejects(() => xhs.fetchXhsNote('http://xhslink.com/a/Bad', { fetchImpl }), /非小红书域名/);
  });

  await t('遇到 /login 重定向或 HTTP 403 如实返回 422', async () => {
    const f1 = async () => makeRes(302, '', { location: 'https://www.xiaohongshu.com/login?redirect=/explore/1' });
    await assert.rejects(() => xhs.fetchXhsNote('http://xhslink.com/a/Login', { fetchImpl: f1 }), err => err.status === 422);
    const f2 = async () => makeRes(403, 'forbidden');
    await assert.rejects(() => xhs.fetchXhsNote('http://xhslink.com/a/Deny', { fetchImpl: f2 }), err => err.status === 422);
  });

  const login = await call('POST', '/api/auth/login', { code: 'xhs-u1' });
  const token = login.json.data.token;
  const origFetch = global.fetch;

  await t('POST /api/planner/parse 识别链接后返回景点、route 与 link_info', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('xhslink.com')) {
        return makeRes(302, '', { location: 'https://www.xiaohongshu.com/explore/ok2' });
      }
      return makeRes(200, `<script>window.__INITIAL_STATE__ = {"note":{"firstNoteId":"ok2","noteDetailMap":{"ok2":{"note":{"title":"成都2日逛吃","desc":"Day 1：宽窄巷子 → 人民公园鹤鸣茶社 → 奎星楼街\\nDay 2：武侯祠 → 锦里古街","user":{"nickname":"旅人甲"},"tagList":[]}}}}}</script>`);
    };
    try {
      const r = await call('POST', '/api/planner/parse', {
        text: '分享笔记 http://xhslink.com/a/Ok2 复制本条信息，打开【小红书】App查看精彩内容！',
        start_date: '2026-12-25'
      }, token);
      assert.equal(r.status, 200);
      assert.equal(r.json.data.city, '成都');
      assert.equal(r.json.data.link_info.fetched, true);
      assert.equal(r.json.data.link_info.author, '旅人甲');
      assert.ok(r.json.data.days[0].route.includes('宽窄巷子 → 人民公园鹤鸣茶社'));
    } finally {
      global.fetch = origFetch;
    }
  });

  await t('仅贴链接遇到验证墙时返回 422，不编造假行程', async () => {
    global.fetch = async () => makeRes(403, 'captcha');
    try {
      const r = await call('POST', '/api/planner/parse', {
        text: 'http://xhslink.com/a/Blocked',
        start_date: '2026-12-25'
      }, token);
      assert.equal(r.status, 422);
      assert.ok(/正文/.test(r.json.message));
    } finally {
      global.fetch = origFetch;
    }
  });

  await t('链接被拦截但同时粘贴了较长正文时，继续解析正文并附 warning', async () => {
    global.fetch = async () => makeRes(403, 'captcha');
    try {
      const r = await call('POST', '/api/planner/parse', {
        text: 'http://xhslink.com/a/Blocked\n杭州2日慢游攻略\nDay 1：西湖断桥 → 雷峰塔 → 河坊街\nDay 2：灵隐寺 → 九溪烟树',
        start_date: '2026-12-25'
      }, token);
      assert.equal(r.status, 200);
      assert.equal(r.json.data.city, '杭州');
      assert.equal(r.json.data.link_info.fetched, false);
      assert.ok(r.json.data.link_info.warning);
    } finally {
      global.fetch = origFetch;
    }
  });

  console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
  if (fail > 0) process.exit(1);
})();
