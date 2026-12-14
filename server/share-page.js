'use strict';

const { AppError } = require('./errors');

function escapeText(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function daySection(day, index) {
  const items = day.items.map(item => `<li>
    <time>${escapeText(item.time || '待定')}</time>
    <div><strong>${escapeText(item.name)}</strong>${item.note ? '<p>' + escapeText(item.note) + '</p>' : ''}</div>
  </li>`).join('');
  return `<section><h2>第 ${index + 1} 天 <small>${escapeText(day.date)}</small></h2>
    ${items ? '<ol>' + items + '</ol>' : '<p>这天还没有安排</p>'}</section>`;
}

// 只消费与小程序访客页相同的公开字段，不拉取行程原始记录。
function renderShare(trip) {
  const title = trip ? escapeText(trip.title) : '分享不存在或已关闭';
  const body = trip ? `<header><div>${escapeText(trip.city)} · ${trip.day_count} 天 · ${trip.item_count} 个安排</div>
    <h1>${title}</h1><div>${escapeText(trip.start_date)} — ${escapeText(trip.end_date)}</div></header>
    <p>由 ${escapeText(trip.owner)} 分享 · 只读行程</p>
    ${trip.days.map(daySection).join('')}` :
    `<header><h1>${title}</h1>请向分享者索取新的行程链接。</header>`;
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 行记</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:640px;padding:24px 18px 64px;color:#1d4438;
font:16px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
header{padding:30px 22px;background:linear-gradient(120deg,#163d32,#38614b);color:white;border-radius:20px;font-size:14px}
h1,h2,b{font-family:Georgia,"Songti SC",serif}h1{font-size:32px;line-height:1.3;margin:38px 0 10px}
b{display:block;font-size:24px;margin-bottom:20px}b i{font-weight:400;font-size:20px}
p,small,time{color:#53695e;font-weight:400;font-size:14px}small{margin-left:12px}
section{margin-top:32px}h2{margin:0;font-size:22px}ol{list-style:none;padding:0;margin:10px 0}
li{display:grid;grid-template-columns:68px 1fr;gap:8px;border-top:1px solid #dce2dc;padding:16px 0}
li p{margin:4px 0 0;white-space:pre-wrap}time{font-variant-numeric:tabular-nums}
</style><main><b>行记 <i>Voyage</i></b>${body}</main></html>`;
}

function serveShare(res, getSnapshot) {
  let trip;
  try {
    trip = getSnapshot();
  } catch (error) {
    if (!(error instanceof AppError && error.status === 404)) throw error;
  }
  res.writeHead(trip ? 200 : 404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow'
  });
  res.end(renderShare(trip));
}

module.exports = { serveShare };
