// 高德代理错误归一化与缓存单测 —— 运行：node --no-warnings server/amap.test.js
const assert = require('node:assert');
const cfg = require('./config');
const amap = require('./amap');
const { AppError } = require('./errors');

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
  const origKey = cfg.AMAP_KEY;
  const origFetch = global.fetch;

  try {
    console.log('\n[1] 未配置 Key 校验');
    await t('AMAP_KEY 为空时抛出 503 AppError', async () => {
      cfg.AMAP_KEY = '';
      assert.strictEqual(amap.keyConfigured(), false);
      await assert.rejects(
        () => amap.search({ query: { keyword: '甲秀楼', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 503 && /未配置/.test(err.message)
      );
    });

    cfg.AMAP_KEY = 'unit-test-amap-key';
    assert.strictEqual(amap.keyConfigured(), true);

    console.log('\n[2] 外部网络与上游异常归类为 502 AppError');
    await t('fetch 网络断连（TypeError: fetch failed）转为 502 友好提示', async () => {
      amap.resetBreaker();
      global.fetch = async () => { throw new TypeError('fetch failed'); };
      await assert.rejects(
        () => amap.search({ query: { keyword: '断网测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && /连接失败/.test(err.message)
      );
      amap.resetBreaker();
      await assert.rejects(
        () => amap.weather({ query: { city: '断网测试城市' } }),
        (err) => err instanceof AppError && err.status === 502 && /连接失败/.test(err.message)
      );
    });

    await t('熔断冷却期内快速失败，不再重复请求上游', async () => {
      let called = 0;
      global.fetch = async () => { called += 1; return { ok: true, status: 200, json: async () => ({ status: '1' }) }; };
      await assert.rejects(
        () => amap.search({ query: { keyword: '熔断测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && /暂时不可用/.test(err.message)
      );
      assert.strictEqual(called, 0);
    });

    await t('fetch AbortError 超时转为 502 超时提示', async () => {
      amap.resetBreaker();
      global.fetch = async () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      };
      await assert.rejects(
        () => amap.search({ query: { keyword: '超时测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && /超时/.test(err.message)
      );
    });

    await t('响应体非合法 JSON（SyntaxError）转为 502 连接失败', async () => {
      amap.resetBreaker();
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError('Unexpected token <'); }
      });
      await assert.rejects(
        () => amap.search({ query: { keyword: '非JSON测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && /连接失败/.test(err.message)
      );
    });

    await t('上游 HTTP 非 2xx 或高德 status!=1 保持 502 AppError', async () => {
      amap.resetBreaker();
      global.fetch = async () => ({ ok: false, status: 504, json: async () => ({}) });
      await assert.rejects(
        () => amap.search({ query: { keyword: 'HTTP错误测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && /504/.test(err.message)
      );

      amap.resetBreaker();
      global.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: '0', info: 'INVALID_USER_KEY' })
      });
      await assert.rejects(
        () => amap.search({ query: { keyword: '业务码错误测试', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && err.message === 'INVALID_USER_KEY'
      );
    });

    console.log('\n[3] 正常返回格式化与内存缓存');
    await t('POI 搜索返回归一化结果且命中内存缓存', async () => {
      amap.resetBreaker();
      let calls = 0;
      global.fetch = async () => {
        calls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: '1',
            count: '1',
            pois: [{
              id: 'B001',
              name: '测试景区',
              address: '测试路 1 号',
              cityname: '贵阳市',
              adcode: '520102',
              typename: '风景名胜',
              location: '106.719,26.571'
            }]
          })
        };
      };
      const first = await amap.search({ query: { keyword: '正常缓存测试', city: '贵阳' } });
      const second = await amap.search({ query: { keyword: '正常缓存测试', city: '贵阳' } });
      assert.strictEqual(calls, 1);
      assert.strictEqual(first.count, 1);
      assert.strictEqual(first.list[0].name, '测试景区');
      assert.deepStrictEqual(first.list[0].location, { lng: 106.719, lat: 26.571 });
      assert.strictEqual(second.list[0].id, 'B001');
    });

    await t('并发相同查询自动合并为一次上游请求（in-flight 去重）', async () => {
      amap.resetBreaker();
      let calls = 0;
      global.fetch = async () => {
        calls += 1;
        await new Promise(r => setTimeout(r, 20));
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: '1', count: '1', pois: [{ id: 'B002', name: '并发测试' }] })
        };
      };
      const [a, b, c] = await Promise.all([
        amap.search({ query: { keyword: '并发去重', city: '贵阳' } }),
        amap.search({ query: { keyword: '并发去重', city: '贵阳' } }),
        amap.search({ query: { keyword: '并发去重', city: '贵阳' } })
      ]);
      assert.strictEqual(calls, 1);
      assert.strictEqual(a.list[0].id, 'B002');
      assert.strictEqual(b.list[0].id, 'B002');
      assert.strictEqual(c.list[0].id, 'B002');
    });

    await t('weather 复用 adcode 缓存且返回未来天气预报', async () => {
      amap.resetBreaker();
      let geoCalls = 0;
      let weatherCalls = 0;
      global.fetch = async (url) => {
        const u = String(url);
        if (u.indexOf('/v3/geocode/geo') >= 0) {
          geoCalls += 1;
          return { ok: true, status: 200, json: async () => ({ status: '1', geocodes: [{ adcode: '520100' }] }) };
        }
        weatherCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: '1',
            forecasts: [{
              city: '贵阳市',
              reporttime: '2026-12-08 12:00:00',
              casts: [{ date: '2026-12-08', week: '2', dayweather: '晴', nightweather: '多云', daytemp: '16', nighttemp: '8' }]
            }]
          })
        };
      };
      const [w1, w2] = await Promise.all([
        amap.weather({ query: { city: '贵阳' } }),
        amap.weather({ query: { city: '贵阳' } })
      ]);
      assert.strictEqual(geoCalls, 1);
      assert.strictEqual(weatherCalls, 1);
      assert.strictEqual(w1.adcode, '520100');
      assert.strictEqual(w2.casts[0].dayWeather, '晴');
    });

    await t('direction riding 走高德 /v4/direction/bicycling 并归一化 errcode/data.paths', async () => {
      amap.resetBreaker();
      let seenUrl = '';
      global.fetch = async (url) => {
        seenUrl = String(url);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            errcode: 0,
            errmsg: 'OK',
            data: {
              paths: [{
                distance: 3200,
                duration: 960,
                steps: [{ instruction: '向东骑行', distance: 3200, duration: 960, polyline: '106.71,26.57;106.73,26.58' }]
              }]
            }
          })
        };
      };
      const res = await amap.direction({ query: { mode: 'riding', origin: '106.71,26.57', destination: '106.73,26.58' } });
      assert.ok(seenUrl.includes('/v4/direction/bicycling'));
      assert.strictEqual(res.mode, 'riding');
      assert.strictEqual(res.paths[0].distance, 3200);
      assert.strictEqual(res.paths[0].steps[0].path, '106.71,26.57;106.73,26.58');

      amap.resetBreaker();
      global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ errcode: 30001, errmsg: 'INVALID_PARAMS' }) });
      await assert.rejects(
        () => amap.direction({ query: { mode: 'riding', origin: '106.71,26.57', destination: '106.73,26.58' } }),
        (err) => err instanceof AppError && err.status === 502 && err.message === 'INVALID_PARAMS'
      );
    });

    console.log('\n[4] QPS 限流节流与退避重试');
    await t('并发不同查询按最小间隔串行节流，避免瞬间打爆高德 QPS', async () => {
      amap.resetBreaker();
      const timestamps = [];
      global.fetch = async () => {
        timestamps.push(Date.now());
        return { ok: true, status: 200, json: async () => ({ status: '1', count: '0', pois: [] }) };
      };
      await Promise.all([
        amap.search({ query: { keyword: '节流A', city: '贵阳' } }),
        amap.search({ query: { keyword: '节流B', city: '贵阳' } }),
        amap.search({ query: { keyword: '节流C', city: '贵阳' } })
      ]);
      assert.strictEqual(timestamps.length, 3);
      assert.ok(timestamps[1] - timestamps[0] >= 300, `间隔过短: ${timestamps[1] - timestamps[0]}ms`);
      assert.ok(timestamps[2] - timestamps[1] >= 300, `间隔过短: ${timestamps[2] - timestamps[1]}ms`);
    });

    await t('v3/v4 触发 QPS 限流时自动退避重试一次并成功', async () => {
      amap.resetBreaker();
      let v3Calls = 0;
      global.fetch = async () => {
        v3Calls += 1;
        if (v3Calls === 1) {
          return { ok: true, status: 200, json: async () => ({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10021' }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: '1', count: '1', pois: [{ id: 'B009', name: '重试成功' }] }) };
      };
      const v3Res = await amap.search({ query: { keyword: 'QPS重试v3', city: '贵阳' } });
      assert.strictEqual(v3Calls, 2);
      assert.strictEqual(v3Res.list[0].name, '重试成功');

      amap.resetBreaker();
      let v4Calls = 0;
      global.fetch = async () => {
        v4Calls += 1;
        if (v4Calls === 1) {
          return { ok: true, status: 200, json: async () => ({ errcode: 10021, errmsg: 'CUQPS_HAS_EXCEEDED_THE_LIMIT' }) };
        }
        return { ok: true, status: 200, json: async () => ({ errcode: 0, errmsg: 'OK', data: { paths: [{ distance: 1200, duration: 300, steps: [] }] } }) };
      };
      const v4Res = await amap.direction({ query: { mode: 'riding', origin: '106.71,26.57', destination: '106.72,26.58' } });
      assert.strictEqual(v4Calls, 2);
      assert.strictEqual(v4Res.paths[0].distance, 1200);
    });

    await t('重试后仍为 QPS 限流时返回 502 且不触发网络熔断', async () => {
      amap.resetBreaker();
      let calls = 0;
      global.fetch = async () => {
        calls += 1;
        if (calls <= 2) {
          return { ok: true, status: 200, json: async () => ({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10021' }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: '1', count: '1', pois: [{ id: 'B010', name: '恢复' }] }) };
      };
      await assert.rejects(
        () => amap.search({ query: { keyword: 'QPS连续失败', city: '贵阳' } }),
        (err) => err instanceof AppError && err.status === 502 && err.message === 'CUQPS_HAS_EXCEEDED_THE_LIMIT'
      );
      assert.strictEqual(calls, 2);
      const next = await amap.search({ query: { keyword: 'QPS后下一条', city: '贵阳' } });
      assert.strictEqual(next.list[0].id, 'B010');
    });

    console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
    if (fail > 0) process.exit(1);
  } finally {
    cfg.AMAP_KEY = origKey;
    global.fetch = origFetch;
  }
})();
