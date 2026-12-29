'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
Object.assign(process.env, {
  NODE_ENV: 'test', DB_PATH: ':memory:', WX_APPSECRET: '', AMAP_KEY: '', XHS_LOCAL_OCR: '0',
  VISION_API_KEY: 'vision-fixture', VISION_BASE_URL: 'https://vision.test/v1', VISION_MODEL: 'qwen3-vl-plus',
  LLM_API_KEY: 'text-fixture', LLM_BASE_URL: 'https://text.test/v1', LOG_REQUESTS: '0'
});
const { fetchNoteImage, extractNoteFromHtml } = require('./xhs-parser');
const { readNoteImages, ocrPage } = require('./xhs-vision');
const config = require('./config');
const { listen } = require('./test-server');
const cdn = 'https://sns-webpic-qc.xhscdn.com/';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const image = () => new Response(png, { headers: { 'content-type': 'image/png' } });
const message = content => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });
test('兼容千问在完整 JSON 后重复返回代码块，图片文字内的括号不截断结果', () => {
  const original = { images: [{ index: 1, text: '地图 } "杭州" { 线路', routes: [] }] };
  const raw = JSON.stringify(original);
  assert.deepEqual(require('./llm').parseJson(raw + '\n\n```json\n' + raw + '\n```'), original);
});
const html = note => '<script>window.__INITIAL_STATE__=' +
  JSON.stringify({ note: { firstNoteId: 'n', noteDetailMap: { n: { note } } } }) + '</script>';

test('笔记状态与 OpenGraph 只读取正文配图，保持顺序、去重、过滤非法域名', () => {
  const note = extractNoteFromHtml(html({ imageList: [
    { urlDefault: cdn + '1', urlPre: cdn + 'thumb' },
    { infoList: [{ url: cdn + 'thumb' }, { imageScene: 'WB_DFT', url: cdn + '2' }] },
    { url: cdn + '1' }, { url: 'https://xhscdn.com.evil.test/' }, { url: 'https://example.com/' }
  ], user: { avatar: cdn + 'avatar' } }));
  assert.deepEqual(note.images, [cdn + '1', cdn + '2']);
  const og = extractNoteFromHtml('<meta content="' + cdn + 'a?x=1&amp;y=2" property="og:image">' +
    '<meta property="og:image" content="' + cdn + 'b">');
  assert.deepEqual(og.images, [cdn + 'a?x=1&y=2', cdn + 'b']);
  assert.equal(extractNoteFromHtml('<title>安全验证</title>' + html({ imageList: [cdn + '1'] })).blocked, true);
});

test('图片请求逐跳检查域名，拒绝伪装和过大的响应', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, opts) => {
    calls.push(url);
    assert.equal(opts.redirect, 'manual');
    if (url.endsWith('redirect')) return Response.redirect('https://invalid.test/');
    if (url.endsWith('huge')) return new Response(png, { headers: { 'content-length': '9000000', 'content-type': 'image/png' } });
    return new Response('<html>验证</html>', { headers: { 'content-type': 'image/png' } });
  });
  for (const id of ['redirect', 'huge', 'html']) await assert.rejects(fetchNoteImage(cdn + id));
  assert.equal(calls.length, 3);
});

test('文字模式保留箭头和日期，并按地图编号排序，不把排版当作路线', () => {
  const page = ocrPage(1, '杭 州\nDay 1 ： 西 湖 乛 雷 峰 塔\n第二天\n3 · 河 坊 街\n1 · 灵 隐 寺\n2 · 九 溪 烟 树');
  assert.deepEqual(page.routes, [
    { day: 1, stops: ['西湖', '雷峰塔'] }, { day: 2, stops: ['灵隐寺', '九溪烟树', '河坊街'] }
  ]);
  assert.deepEqual(ocrPage(1, '西湖\n断桥\n岳庙').routes, []);
  assert.deepEqual(ocrPage(1, '③岳庙 ①西湖 ②断桥').routes[0].stops, ['西湖', '断桥', '岳庙']);
});

test('识图超时、无配置和图片失效均不假报识别成功', async t => {
  const fetchMock = t.mock.method(global, 'fetch', async url => {
    if (url === cdn + '1') return image();
    if (url === cdn + '2') return new Response('gone', { status: 403 });
    throw new DOMException('timeout', 'AbortError');
  });
  const result = await readNoteImages([cdn + '1', cdn + '2']);
  assert.equal(result.pages.length, 0);
  assert.match(result.warning, /视觉模型/);
  const saved = config.VISION_API_KEY;
  try {
    config.VISION_API_KEY = '';
    const missing = await readNoteImages([cdn + '1']);
    assert.match(missing.warning, /未启用/);
    assert.equal(fetchMock.mock.callCount(), 3);
  } finally { config.VISION_API_KEY = saved; }
});

test('文字模型未返回行程时，重复配图不重复建天，按配图中标注的日期排序', async t => {
  t.mock.method(global, 'fetch', async () => message({ days: [] }));
  const { parseGuideText } = require('./llm');
  const draft = await parseGuideText({
    text: '杭州两日游\n路线见图', startDate: '2026-12-31',
    pages: [ocrPage(1, 'Day 2: 灵隐寺 → 九溪烟树'), ocrPage(2, 'Day 1: 西湖 → 雷峰塔'),
      ocrPage(3, 'Day 1: 西湖 → 雷峰塔')]
  });
  assert.deepEqual(draft.days.map(d => d.items.map(i => i.name)), [['西湖', '雷峰塔'], ['灵隐寺', '九溪烟树']]);
});

test('预览展示识别原文，导入仅包含用户勾选的地点', t => {
  const oldWx = global.wx;
  const oldPage = global.Page;
  t.after(() => { global.wx = oldWx; global.Page = oldPage; });
  let page;
  global.wx = { pageScrollTo() {} };
  global.Page = p => { page = p; };
  require('../subpages/ai-plan/ai-plan');
  page.setData = patch => Object.assign(page.data, patch);
  page.data.mode = 'parse';
  page.acceptPlan({
    days: [{ date: '2026-12-31', items: [{ name: '西湖' }, { name: '雷峰塔', selected: false }] }],
    link_info: { image_count: 1, pages: [ocrPage(1, 'Day 1: 西湖 → 雷峰塔')] }
  });
  page.toggleImageDetails();
  assert.equal(page.data.showImageDetails, true);
  assert.equal(page.data.imageDetails[0].routes, 'D1 · 西湖 → 雷峰塔');
  assert.deepEqual(page.getSelectedDays()[0].items, [{ name: '西湖' }]);
});

test('链接解析接口合并图文，正文补充时间，路线保留图中方向，失效配图单独提示', async t => {
  const server = require('./server');
  const base = await listen(server);
  t.after(() => server.close());
  const send = global.fetch;
  const post = async (route, data, token) => {
    const res = await send(base + '/api/' + route, { method: 'POST', body: JSON.stringify(data),
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + (token || '') } });
    return res.json();
  };
  const { data: { token } } = await post('auth/login', { code: 'test' });
  let written, seen, unavailable = false;
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url === 'https://www.xiaohongshu.com/explore/demo') {
      return new Response(html({ title: '杭州两日游', desc: unavailable ? '攻略见图' : '09:30 西湖，详见图',
        imageList: [cdn + 'a', cdn + 'b', cdn + 'c'] }));
    }
    if (url.startsWith(cdn)) return unavailable || url.endsWith('b') ? new Response('', { status: 404 }) : image();
    const payload = JSON.parse(opts.body);
    if (url === 'https://vision.test/v1/chat/completions') {
      seen = { payload, key: opts.headers.Authorization };
      return message({ images: [
        { index: 3, text: '第二天', routes: [{ day: 2, stops: ['灵隐寺', '九溪烟树'] }] },
        { index: 1, text: '第一天', routes: [{ day: 1, stops: ['西湖', '雷峰塔', '西湖'] }] }
      ] });
    }
    if (url === 'https://text.test/v1/chat/completions') {
      written = { payload, key: opts.headers.Authorization };
      return message({ city: '杭州', days: [{ items: [{ name: '雷峰塔' }, { name: '西湖', time: '09:30' }, { name: '虚构地点' }] }] });
    }
    throw new Error('unexpected URL');
  });
  const parse = () => post('planner/parse', { text: 'https://www.xiaohongshu.com/explore/demo', start_date: '2026-12-31' }, token);
  const { data } = await parse();
  assert.equal(seen.key, 'Bearer vision-fixture');
  assert.equal(written.key, 'Bearer text-fixture');
  assert.equal(seen.payload.messages[1].content.filter(c => c.image_url?.url.startsWith('data:image/png;base64,')).length, 2);
  assert.ok(!JSON.stringify(written.payload).includes('base64'));
  assert.ok(!JSON.stringify(data).includes(cdn));
  assert.equal(data.link_info.image_count, 3);
  assert.deepEqual(data.link_info.pages.map(i => i.index), [1, 3]);
  assert.match(data.link_info.warning, /1 张/);
  assert.deepEqual(data.days.map(d => d.route), ['西湖 → 雷峰塔', '灵隐寺 → 九溪烟树']);
  assert.equal(data.days[1].date, '2027-01-01');
  assert.equal(data.days[0].items[0].time, '09:30');
  unavailable = true;
  const error = await parse();
  assert.equal(error.code, 422);
  assert.match(error.message, /配图/);
});
