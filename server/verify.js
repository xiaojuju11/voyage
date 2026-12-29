'use strict';
const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const suites = [
  'check-client.js', ...readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort(),
  'llm-test.js', 'run-smoke.js', 'chain-test.js'
];
const failed = [];
for (const suite of suites) {
  console.log('\n▶', suite);
  const result = spawnSync(process.execPath, ['--no-warnings', suite], {
    cwd: __dirname, stdio: 'inherit', timeout: 90000, windowsHide: true,
    env: { ...process.env, NODE_ENV: 'test', DB_PATH: ':memory:', AMAP_KEY: '', LLM_API_KEY: '',
      VISION_API_KEY: '', DASHSCOPE_API_KEY: '', XHS_LOCAL_OCR: '0',
      WX_APPSECRET: '', WX_APPID: '', SHARE_BASE_URL: '', PORT: '3000', TOKEN_TTL: '3600', LLM_TIMEOUT: '3000' }
  });
  if (result.error) console.error(result.error);
  if (result.status !== 0) failed.push(suite);
}
console.log('\n通过', suites.length - failed.length, '/', suites.length, '组');
if (failed.length) {
  console.error('未通过', failed.join(', '));
  process.exitCode = 1;
}
