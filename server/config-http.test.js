'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const { readBody } = require('./http-utils');

// 直接执行真实配置模块，以内存文件替代开发者的 .env。
function config(dotenv, env = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('./config'), 'utf8'), {
    module, __dirname, URL, Buffer, process: { env: { ...env } },
    require: name => name === 'node:fs' ? { existsSync: () => true, readFileSync: () => dotenv } : require(name)
  });
  return module.exports;
}

(async () => {
  const prod = 'NODE_ENV=production\nWX_APPID=demo\nWX_APPSECRET=fixture';
  const keys = prod + '\nJWT_SECRET=' + 'x'.repeat(32);
  assert.throws(() => config('NODE_ENV=production'), /WX_APPID/);
  assert.throws(() => config(prod), /JWT_SECRET/);
  assert.throws(() => config(keys), /CORS_ORIGINS/);
  assert.throws(() => config(keys, { CORS_ORIGINS: ' , ' }), /CORS_ORIGINS/);
  assert.equal(config(keys, { CORS_ORIGINS: 'https://travel.test' }).isProd, true);
  assert.equal(config(prod, { NODE_ENV: 'development' }).isProd, false);
  const deepseek = {
    VISION_MODEL: 'deepseek-flash', LLM_BASE_URL: 'https://api.deepseek.com/v1',
    LLM_API_KEY: 'deepseek-test', DASHSCOPE_API_KEY: 'bailian-test'
  };
  assert.equal(config('', deepseek).VISION_API_KEY, 'deepseek-test');
  assert.equal(config('', deepseek).VISION_BASE_URL, 'https://api.deepseek.com');
  assert.equal(config('', { ...deepseek, VISION_BASE_URL: 'https://api.deepseek.com.example.org' }).VISION_API_KEY, '');
  assert.equal(config('', { ...deepseek, LLM_BASE_URL: 'https://other.test' }).VISION_API_KEY, '');
  assert.equal(config('', { ...deepseek, VISION_MODEL: 'qwen3-vl-plus' }).VISION_API_KEY, 'bailian-test');
  assert.equal(config('', { ...deepseek, VISION_API_KEY: 'vision-test' }).VISION_API_KEY, 'vision-test');
  assert.throws(() => config('PORT=3000.5'), /PORT/);
  assert.throws(() => config('SHARE_BASE_URL=https://travel.test/foo'), /SHARE_BASE_URL/);
  const bytes = Buffer.from(JSON.stringify({ city: '贵阳🌿' }));
  assert.deepEqual(await readBody(Readable.from(Array.from(bytes, b => Buffer.from([b])))), { city: '贵阳🌿' });
  for (const value of ['null', '[]', 'false', '{']) {
    await assert.rejects(readBody(Readable.from([Buffer.from(value)])), { status: 400 });
  }
  await assert.rejects(readBody(Readable.from([Buffer.alloc(1000001)])), { status: 413 });
  console.log('环境配置与请求体解析通过');
})().catch(err => { console.error(err); process.exitCode = 1; });
