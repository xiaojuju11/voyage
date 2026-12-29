// 分享码识别与扫码查看 —— 兼容大小写、链接、小程序路径与海报文案
const nav = require('./nav.js');

const SHARE_CODE_RE = /[23456789abcdefghjkmnpqrstuvwxyz]{8}/i;
const EXACT_CODE_RE = /^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/;

function parseShareCode(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (EXACT_CODE_RE.test(lower)) return lower;

  // 1) 完整链接：https://domain/s/abcd1234
  const urlMatch = /\/s\/([23456789abcdefghjkmnpqrstuvwxyz]{8})(?=$|[/?#&\s])/i.exec(s);
  if (urlMatch) return urlMatch[1].toLowerCase();

  // 2) 小程序路径：/subpages/share/share?code=abcd1234
  const queryMatch = /[?&]code=([23456789abcdefghjkmnpqrstuvwxyz]{8})(?=$|[&#\s])/i.exec(s);
  if (queryMatch) return queryMatch[1].toLowerCase();

  // 3) 整段文案中提取独立的 8 位分享码（避免误匹配长英文单词中的子串）
  const tokenMatch = new RegExp('(?:^|[^a-z0-9])(' + SHARE_CODE_RE.source + ')(?=$|[^a-z0-9])', 'i').exec(s);
  if (tokenMatch) return tokenMatch[1].toLowerCase();

  return '';
}

function openSharedTrip(code) {
  const parsed = parseShareCode(code);
  if (!parsed) return false;
  nav.navigateTo({ url: '/subpages/share/share?code=' + encodeURIComponent(parsed) });
  return true;
}

function scanShareCode(onFailMessage) {
  if (typeof wx === 'undefined' || typeof wx.scanCode !== 'function') {
    wx.showToast({ title: '当前环境不支持扫码，请手动输入分享码', icon: 'none' });
    return;
  }
  wx.scanCode({
    onlyFromCamera: false,
    scanType: ['qrCode'],
    success: (res) => {
      const content = String((res && (res.result || res.path)) || '').trim();
      if (!openSharedTrip(content)) {
        const msg = typeof onFailMessage === 'function'
          ? onFailMessage(content)
          : '未识别到有效的 Voyage 分享码';
        wx.showToast({ title: msg, icon: 'none' });
      }
    },
    fail: (err) => {
      const msg = String((err && err.errMsg) || '');
      if (msg.indexOf('cancel') >= 0) return;
      wx.showToast({ title: '扫码失败，可尝试手动输入分享码', icon: 'none' });
    }
  });
}

module.exports = { parseShareCode, openSharedTrip, scanShareCode };
