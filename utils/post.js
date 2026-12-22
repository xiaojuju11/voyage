'use strict';

// 识别来自「景点打卡」或「单日结营总结」的帖子（后端分别写入 打卡 / 当日总结 标签）
function postSourceMeta(post) {
  const tags = Array.isArray(post && post.tags) ? post.tags : [];
  const title = String((post && post.title) || '');
  if (tags.indexOf('当日总结') >= 0 || tags.indexOf('结营总结') >= 0 || /结营总结$/.test(title)) {
    const matched = /D(\d+)/i.exec(title);
    return { kind: 'summary', label: matched ? 'D' + matched[1] + ' 总结' : '结营总结' };
  }
  if (tags.indexOf('打卡') >= 0) return { kind: 'checkin', label: '打卡' };
  return { kind: '', label: '' };
}

module.exports = { postSourceMeta };
