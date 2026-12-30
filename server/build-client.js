'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dirs = ['components', 'custom-tab-bar', 'images', 'pages', 'styles', 'subpages', 'utils'];
const entry = ['app.js', 'app.json', 'app.wxss', 'sitemap.json'];

function releaseUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!URL.canParse(raw)) throw new Error('请设置 RELEASE_API_ORIGIN 为正式 HTTPS 站点地址');
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.origin !== raw || url.port ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(url.hostname) ||
      /(^|\.)(localhost|example\.com|local|invalid)$/.test(url.hostname)) {
    throw new Error('请使用完整 HTTPS 域名，不含路径、端口或示例域名');
  }
  return raw;
}

function cloudTarget(env, service) {
  const cloudEnv = String(env || '').trim();
  const cloudService = String(service || '').trim();
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(cloudEnv)) {
    throw new Error('请设置 RELEASE_CLOUD_ENV 为有效的微信云托管环境 ID');
  }
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cloudService)) {
    throw new Error('请设置 RELEASE_CLOUD_SERVICE 为有效的微信云托管服务名');
  }
  return { cloudEnv, cloudService };
}

// 只复制小程序运行文件，发布包中不读取本地开发配置。
function writeBundle(backendCode, parent) {
  fs.mkdirSync(parent, { recursive: true });
  const out = fs.mkdtempSync(path.join(parent, 'voyage-'));
  const files = entry.slice();
  for (const dir of dirs) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      if (/(^|[\\/])\.|\.local\.|\.test\./.test(file)) continue;
      if (!/\.(?:js|json|wxss|wxml|wxs|png|jpe?g|svg)$/.test(file)) continue;
      if (dir === 'utils' && file === 'backend.js') continue;
      files.push(path.join(dir, file));
    }
  }
  for (const file of files) {
    const dest = path.join(out, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(root, file), dest);
  }
  const project = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
  project.setting.urlCheck = true;
  project.setting.uploadWithSourceMap = false;
  project.packOptions = { ignore: [], include: [] };
  fs.writeFileSync(path.join(out, 'project.config.json'), JSON.stringify(project, null, 2));
  fs.writeFileSync(path.join(out, 'utils/backend.js'), backendCode);
  execFileSync(process.execPath, [path.join(__dirname, 'check-client.js'), '--root', out], { stdio: 'inherit' });
  return out;
}

function build(origin, parent) {
  const apiOrigin = releaseUrl(origin);
  return writeBundle('module.exports = { releaseUrl: ' + JSON.stringify(apiOrigin) + ' };\n', parent);
}

function buildCloud(env, service, parent) {
  const { cloudEnv, cloudService } = cloudTarget(env, service);
  return writeBundle(
    'module.exports = { cloudEnv: ' + JSON.stringify(cloudEnv) + ', cloudService: ' + JSON.stringify(cloudService) + ' };\n',
    parent
  );
}

if (require.main === module) {
  const distDir = path.join(__dirname, 'dist');
  const out = (process.env.RELEASE_CLOUD_ENV || process.env.RELEASE_CLOUD_SERVICE)
    ? buildCloud(process.env.RELEASE_CLOUD_ENV, process.env.RELEASE_CLOUD_SERVICE, distDir)
    : build(process.env.RELEASE_API_ORIGIN, distDir);
  console.log('请在微信开发者工具中导入', out);
}
module.exports = { build, buildCloud, releaseUrl, cloudTarget };
