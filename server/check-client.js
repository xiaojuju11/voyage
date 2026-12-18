'use strict';

// 用最小的微信运行时加载注册对象，检查分包变更后容易遗漏的静态引用。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const flag = process.argv.indexOf('--root');
const root = flag < 0 ? path.join(__dirname, '..') : path.resolve(process.argv[flag + 1]);
process.chdir(root);
const read = file => fs.readFileSync(file, 'utf8');
const app = JSON.parse(read('app.json'));
const pages = [...app.pages, ...app.subPackages.flatMap(pkg => pkg.pages.map(p => pkg.root + '/' + p))];
const files = ['app.js', 'app.wxss', 'app.json'];
for (const dir of ['pages', 'subpages', 'components', 'custom-tab-bar', 'utils', 'styles']) {
  files.push(...fs.readdirSync(dir, { recursive: true }).map(f => dir + '/' + f.replaceAll('\\', '/'))
    .filter(f => /\.(js|json|wxss|wxml)$/.test(f)));
}
const templates = files.filter(f => f.endsWith('.wxml'));
const errors = [];
function check(ok, message) { if (!ok) errors.push(message); }
assert.equal(new Set(pages).size, pages.length);
for (const tab of app.tabBar.list) assert.ok(app.pages.includes(tab.pagePath));
for (const file of files) {
  const src = read(file);
  if (file.endsWith('.json')) JSON.parse(src);
  if (file.endsWith('.js')) new vm.Script(src, { filename: file });
  for (const [, asset] of src.matchAll(/['"](\/images\/[\w./-]+\.(?:jpg|jpeg|png|svg))['"]/g)) {
    check(fs.existsSync('.' + asset), file + ' 缺少 ' + asset);
  }
  for (const [, route] of src.matchAll(/['"]\/((?:pages|subpages)\/[\w/-]+)(?=['"?])/g)) {
    check(pages.includes(route), file + ' 路由未注册 ' + route);
  }
}
global.wx = {};
global.getApp = () => ({ globalData: {} });
for (const stem of [...pages, ...templates.filter(f => /^(components|custom-tab-bar)\//.test(f)).map(f => f.slice(0, -5))]) {
  for (const ext of ['js', 'json', 'wxml', 'wxss']) assert.ok(files.includes(stem + '.' + ext), stem + '.' + ext);
  const json = JSON.parse(read(stem + '.json'));
  const components = { ...app.usingComponents, ...json.usingComponents };
  for (const target of Object.values(components)) {
    const resolved = target.startsWith('/') ? target.slice(1) : path.posix.join(path.posix.dirname(stem), target);
    check(templates.includes(resolved + '.wxml'), stem + ' 组件不存在 ' + target);
  }
  let methods;
  global.Page = p => { methods = p; };
  global.Component = c => { methods = c.methods || {}; };
  require(path.resolve(stem + '.js'));
  assert.ok(methods, stem);
  const template = read(stem + '.wxml').replace(/<!--[\s\S]*?-->/g, '');
  for (const [, name] of template.matchAll(/\s(?:bind|catch):?[\w-]+=["']([\w$]+)["']/g)) {
    check(typeof methods[name] === 'function', stem + ' 缺少事件处理 ' + name);
  }
  for (const [, tag] of template.matchAll(/<([\w-]+)/g)) {
    if (['app-icon','app-button','page-head','empty','loading'].includes(tag)) {
      check(components[tag], stem + ' 未注册组件 ' + tag);
    }
  }
}
const compiler = process.env.WECHAT_COMPILER_DIR || path.join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)',
  'Tencent/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec');
if (fs.existsSync(path.join(compiler, 'wcc.exe')) || process.env.WECHAT_COMPILER_DIR || process.argv.includes('--compile')) {
  for (const [name, inputs] of [['wcc', templates], ['wcsc', files.filter(f => f.endsWith('.wxss'))]]) {
    const result = spawnSync(path.join(compiler, name + '.exe'), inputs.map(f => './' + f), {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true
    });
    if (result.error) throw result.error;
    check(result.status === 0 && result.stdout.length, name + ' 编译失败 ' + (result.stderr || result.stdout.slice(0, 500)));
    console.log(name, inputs.length, 'files, exit', result.status);
  }
} else console.log('未检测到微信编译器，仅执行静态校验');
console.log(pages.length, 'pages,', templates.length, 'templates');
if (errors.length) {
  console.error([...new Set(errors)].join('\n'));
  process.exitCode = 1;
}
