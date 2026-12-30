'use strict';
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createProxyServer, normalizeUpstream } = require('../cloudrun-proxy/server');
const { startTestServer } = require('./test-server');

(async () => {
  assert.throws(() => normalizeUpstream(''));
  assert.throws(() => normalizeUpstream('ftp://1.2.3.4'));

  // 1. 启动真实内存后端，再启动云托管转发代理指向该后端
  const upstreamBase = await startTestServer();
  const proxy = createProxyServer({ upstreamOrigin: upstreamBase, timeoutMs: 5000 });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const proxyBase = 'http://127.0.0.1:' + proxy.address().port;

  try {
    // 健康检查直接返回 200
    const h = await fetch(proxyBase + '/_proxy/health').then(r => r.json());
    assert.equal(h.code, 0);
    assert.equal(h.data.status, 'up');

    // 通过代理走完整登录 + 写入 cloud:// 头像 + 写入 cloud:// 帖子配图
    const login = await fetch(proxyBase + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'cloud-proxy-test' })
    }).then(r => r.json());
    assert.equal(login.code, 0);
    const token = login.data.token;

    const prof = await fetch(proxyBase + '/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ avatar: 'cloud://prod-env.bucket/voyage/avatars/a1.png' })
    }).then(r => r.json());
    assert.equal(prof.code, 0);
    assert.equal(prof.data.avatar, 'cloud://prod-env.bucket/voyage/avatars/a1.png');

    const post = await fetch(proxyBase + '/api/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        title: '云托管代理实测',
        content: '通过 callContainer 网关保存 cloud:// 图片',
        city: '贵阳',
        images: ['cloud://prod-env.bucket/voyage/items/p1.jpg']
      })
    }).then(r => r.json());
    assert.equal(post.code, 0);
    assert.deepEqual(post.data.images, ['cloud://prod-env.bucket/voyage/items/p1.jpg']);

    const feed = await fetch(proxyBase + '/api/posts?city=' + encodeURIComponent('贵阳')).then(r => r.json());
    assert.equal(feed.code, 0);
    assert.ok(feed.data.list.some(x => x.id === post.data.id));

    console.log('云托管反向代理转发与 cloud:// 媒体地址校验全部通过');
  } finally {
    proxy.close();
  }
})();
