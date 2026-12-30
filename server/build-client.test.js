'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, buildCloud, releaseUrl, cloudTarget } = require('./build-client');

for (const bad of ['', 'http://localhost:3000', 'https://api.example.com', 'https://app.test/api', 'https://127.0.0.1']) {
  assert.throws(() => releaseUrl(bad));
}
assert.throws(() => cloudTarget('', 'voyage-api'));
assert.throws(() => cloudTarget('prod-123', ''));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-build-'));
try {
  const out = build('https://voyage.test/', dir);
  const api = require(path.join(out, 'utils/api.js'));
  assert.equal(api.USE_LOCAL, false);
  assert.equal(api.USE_CLOUD, false);
  assert.equal(api.HOST, 'https://voyage.test');
  assert.equal(require(path.join(out, 'project.config.json')).setting.urlCheck, true);
  for (const file of ['server', 'cloudrun-proxy', 'docs', 'utils/dev-host.local.js', 'project.private.config.json', '.env', '.git', 'travelplan']) {
    assert.equal(fs.existsSync(path.join(out, file)), false);
  }

  // 云托管免域名发布包校验（含 callContainer 与 cloud:// 图片上传）
  const cloudOut = buildCloud('prod-voyage-01', 'voyage-api', dir);
  const containerCalls = [];
  const uploadCalls = [];
  const writtenFiles = new Map();
  let initedEnv = '';
  const prevWx = global.wx;
  global.wx = {
    env: { USER_DATA_PATH: '/mock-user' },
    getStorageSync: k => (k === 'voyage_token' ? 'cloud-tok' : ''),
    setStorageSync: () => {},
    removeStorageSync: () => {},
    getFileSystemManager: () => ({
      writeFileSync: (p, data) => writtenFiles.set(p, data),
      unlinkSync: (p) => writtenFiles.delete(p)
    }),
    cloud: {
      init: ({ env }) => { initedEnv = env; },
      callContainer: (opts) => {
        containerCalls.push(opts);
        opts.success({ statusCode: 200, data: { code: 0, data: { ok: true, path: opts.path }, message: 'ok' } });
      },
      uploadFile: (opts) => {
        uploadCalls.push(opts);
        opts.success({ fileID: 'cloud://prod-voyage-01.mock/' + opts.cloudPath });
      }
    }
  };
  (async () => {
    try {
      const cloudApi = require(path.join(cloudOut, 'utils/api.js'));
      assert.equal(cloudApi.USE_CLOUD, true);
      assert.equal(cloudApi.USE_LOCAL, false);
      assert.equal(fs.existsSync(path.join(cloudOut, 'cloudrun-proxy')), false);

      const res = await cloudApi.get('/posts', { city: '贵阳', q: undefined, limit: 10 });
      assert.equal(initedEnv, 'prod-voyage-01');
      assert.equal(containerCalls.length, 1);
      assert.equal(containerCalls[0].config.env, 'prod-voyage-01');
      assert.equal(containerCalls[0].header['X-WX-SERVICE'], 'voyage-api');
      assert.equal(containerCalls[0].header.Authorization, 'Bearer cloud-tok');
      assert.equal(containerCalls[0].path, '/api/posts?city=%E8%B4%B5%E9%98%B3&limit=10');
      assert.equal(res.ok, true);

      const up = await cloudApi.uploads.image('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
      assert.equal(uploadCalls.length, 1);
      assert.match(up.url, /^cloud:\/\/prod-voyage-01\.mock\/voyage\/items\/.+\.png$/);
      assert.equal(writtenFiles.size, 0);

      console.log('发布包独立编译、域名切换、云托管打包与文件检查通过');
    } finally {
      global.wx = prevWx;
      const target = path.resolve(dir);
      assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
      assert.match(path.basename(target), /^voyage-build-[a-zA-Z0-9]{6}$/);
      fs.rmSync(target, { recursive: true, force: true });
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
} catch (e) {
  fs.rmSync(path.resolve(dir), { recursive: true, force: true });
  throw e;
}
