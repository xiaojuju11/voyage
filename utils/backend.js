// 开发者工具使用本机，局域网预览可在 dev-host.local.js 导出电脑地址。
let devHost = '';
try { devHost = require('./dev-host.local') || ''; } catch {}
module.exports = { devHost };
