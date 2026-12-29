// 前端 utils/api.js 与 utils/pool.js 单元测试 —— 运行：node --no-warnings server/api-client.test.js
const assert = require('node:assert');

const store = { voyage_token: 'test-token' };
const networkCalls = [];

global.wx = {
  getStorageSync: k => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: k => { delete store[k]; },
  getDeviceInfo: () => ({ platform: 'devtools' }),
  request: ({ url, method, data, header, timeout, success }) => {
    networkCalls.push({ url, method, data, header, timeout });
    setTimeout(() => {
      if (url.indexOf('/api/amap/config') >= 0) {
        return success({ statusCode: 200, data: { code: 0, data: { configured: true, provider: 'amap' } } });
      }
      if (url.indexOf('/api/trips') >= 0 && method === 'GET') {
        return success({ statusCode: 200, data: { code: 0, data: [{ id: 1, title: '测试行程' }] } });
      }
      if (url.indexOf('/api/trips') >= 0 && method === 'POST') {
        return success({ statusCode: 200, data: { code: 0, data: { id: 2 } } });
      }
      return success({ statusCode: 200, data: { code: 0, data: { ok: true } } });
    }, 15);
  }
};

const api = require('../utils/api');
const { mapLimit } = require('../utils/pool');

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

(async () => {
  console.log('\n[1] utils/api.js 并发去重与静态缓存');
  await t('并发相同 GET 请求合并为一次 wx.request', async () => {
    const before = networkCalls.length;
    const [a, b, c] = await Promise.all([api.trips.list(), api.trips.list(), api.trips.list()]);
    assert.strictEqual(networkCalls.length - before, 1);
    assert.strictEqual(a[0].id, 1);
    assert.strictEqual(b[0].id, 1);
    assert.strictEqual(c[0].id, 1);
  });

  await t('静态只读接口 amap.config 命中 TTL 缓存', async () => {
    api.clearCache();
    const before = networkCalls.length;
    const r1 = await api.amap.config();
    const r2 = await api.amap.config();
    assert.strictEqual(networkCalls.length - before, 1);
    assert.strictEqual(r1.configured, true);
    assert.strictEqual(r2.configured, true);
  });

  await t('2.5 秒内重复 GET 命中热点缓存，noCache 可强制穿透', async () => {
    api.clearCache(true);
    const before = networkCalls.length;
    await api.trips.list();
    await api.trips.list();
    assert.strictEqual(networkCalls.length - before, 1);

    await api.get('/trips', undefined, { noCache: true });
    assert.strictEqual(networkCalls.length - before, 2);
  });

  await t('写操作清理非静态 GET 缓存，但保留静态 amap.config 缓存', async () => {
    await api.amap.config();
    const beforeCached = networkCalls.length;
    await api.get('/trips', undefined, { cacheTtl: 60000 });
    await api.get('/trips', undefined, { cacheTtl: 60000 });
    assert.strictEqual(networkCalls.length - beforeCached, 0);

    await api.trips.create({ title: '新行程' });
    const afterWrite = networkCalls.length;
    await api.get('/trips', undefined, { cacheTtl: 60000 });
    assert.strictEqual(networkCalls.length - afterWrite, 1);

    const beforeConfig = networkCalls.length;
    await api.amap.config();
    assert.strictEqual(networkCalls.length, beforeConfig);
  });

  await t('share 只读 GET 免登录，share.copy 携带 Authorization token', async () => {
    await api.share.get('abcd1234');
    const getCall = networkCalls[networkCalls.length - 1];
    assert.strictEqual(getCall.method, 'GET');
    assert.strictEqual(getCall.header.Authorization, undefined);

    await api.share.copy('abcd1234');
    const copyCall = networkCalls[networkCalls.length - 1];
    assert.strictEqual(copyCall.method, 'POST');
    assert.strictEqual(copyCall.header.Authorization, 'Bearer test-token');
  });

  console.log('\n[2] utils/pool.js mapLimit');
  await t('严格限制最大并发数并保持返回顺序', async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([10, 20, 30, 40, 50], 2, async (v) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise(r => setTimeout(r, 15));
      running -= 1;
      return v + 1;
    });
    assert.strictEqual(peak, 2);
    assert.deepStrictEqual(out, [11, 21, 31, 41, 51]);
  });

  await t('空数组直接返回空数组，失败时立即 reject', async () => {
    const empty = await mapLimit([], 3, async x => x);
    assert.deepStrictEqual(empty, []);
    await assert.rejects(
      () => mapLimit([1, 2, 3], 2, async (x) => {
        if (x === 2) throw new Error('stop');
        return x;
      }),
      /stop/
    );
  });

  console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
  if (fail > 0) process.exit(1);
})();
