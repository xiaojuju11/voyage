'use strict';

const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');
const fs = require('node:fs');
const path = require('node:path');

// 1x1 透明 PNG
const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

(async () => {
  const baseUrl = await startTestServer();
  const config = require('./config');
  const loginRes = await fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'avatar-test' })
  });
  const loginBody = await loginRes.json();
  assert.equal(loginBody.code, 0);
  const token = loginBody.data.token;
  const authHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };

  // 1) 上传合法 PNG 头像
  const upRes = await fetch(baseUrl + '/api/profile/avatar', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ dataUrl: PNG_1X1 })
  });
  const upBody = await upRes.json();
  assert.equal(upRes.status, 200);
  assert.equal(upBody.code, 0);
  const avatarPath = upBody.data.avatar;
  assert.match(avatarPath, /^\/uploads\/avatars\/[a-zA-Z0-9_-]+\.png$/);

  // 2) 访问静态头像 URL 返回正确类型与缓存头
  const imgRes = await fetch(baseUrl + avatarPath);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/png');
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');
  const bytes = Buffer.from(await imgRes.arrayBuffer());
  assert.equal(bytes[0], 0x89);
  assert.equal(bytes[1], 0x50);

  // 3) 拒绝伪造文件头
  const fakeRes = await fetch(baseUrl + '/api/profile/avatar', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ dataUrl: 'data:image/png;base64,' + Buffer.from('not-a-real-image-12345').toString('base64') })
  });
  assert.equal(fakeRes.status, 400);

  // 4) PUT /api/profile 拒绝临时路径 wxfile://
  const badUrlRes = await fetch(baseUrl + '/api/profile', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ avatar: 'wxfile://tmp_123.jpg' })
  });
  assert.equal(badUrlRes.status, 400);

  // 5) 路径穿越检查
  const travRes = await fetch(baseUrl + '/uploads/avatars/..%2Fvoyage.db');
  assert.equal(travRes.status, 404);

  // 6) 清空头像并删除本地旧文件
  const avatarFile = path.join(config.AVATAR_DIR, path.basename(avatarPath));
  assert.equal(fs.existsSync(avatarFile), true);
  const clrRes = await fetch(baseUrl + '/api/profile', {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ avatar: '' })
  });
  const clrBody = await clrRes.json();
  assert.equal(clrBody.code, 0);
  assert.equal(clrBody.data.avatar, '');
  assert.equal(fs.existsSync(avatarFile), false);

  console.log('头像上传、读取、魔数校验、路径校验与恢复默认全部通过');
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
