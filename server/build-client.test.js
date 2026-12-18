'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, releaseUrl } = require('./build-client');

for (const bad of ['', 'http://localhost:3000', 'https://api.example.com', 'https://app.test/api', 'https://127.0.0.1']) {
  assert.throws(() => releaseUrl(bad));
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voyage-build-'));
try {
  const out = build('https://voyage.test/', dir);
  const api = require(path.join(out, 'utils/api.js'));
  assert.equal(api.USE_LOCAL, false);
  assert.equal(api.HOST, 'https://voyage.test');
  assert.equal(require(path.join(out, 'project.config.json')).setting.urlCheck, true);
  for (const file of ['server', 'docs', 'utils/dev-host.local.js', 'project.private.config.json', '.env', '.git', 'travelplan']) {
    assert.equal(fs.existsSync(path.join(out, file)), false);
  }
  console.log('发布包独立编译、域名切换与文件检查通过');
} finally {
  const target = path.resolve(dir);
  assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
  assert.match(path.basename(target), /^voyage-build-[a-zA-Z0-9]{6}$/);
  fs.rmSync(target, { recursive: true, force: true });
}
