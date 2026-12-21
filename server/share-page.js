'use strict';

const { AppError } = require('./errors');

function escapeText(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function safeImgSrc(src) {
  const s = String(src || '').trim();
  if (/^\/uploads\/items\/[a-zA-Z0-9_-]+\.(jpg|png|webp|gif)$/.test(s)) return s;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return '';
}

function daySection(day, index) {
  const items = day.items.map(item => {
    const imgs = Array.isArray(item.images)
      ? item.images.map(safeImgSrc).filter(Boolean).slice(0, 4)
      : [];
    const gallery = imgs.length
      ? '<div class="photos">' + imgs.map(src => `<img src="${escapeText(src)}" alt="" loading="lazy">`).join('') + '</div>'
      : '';
    return `<li>
    <time>${escapeText(item.time || '待定')}</time>
    <div><strong>${escapeText(item.name)}</strong>${item.category ? '<span class="cat">' + escapeText(item.category) + '</span>' : ''}${item.duration ? '<span class="dur">' + escapeText(item.duration) + '</span>' : ''}${item.note ? '<p>' + escapeText(item.note) + '</p>' : ''}${gallery}</div>
  </li>`;
  }).join('');
  return `<section><h2>第 ${index + 1} 天 <small>${escapeText(day.date)}</small></h2>
    ${items ? '<ol>' + items + '</ol>' : '<p>这天还没有安排</p>'}</section>`;
}

// 只消费与小程序访客页相同的公开字段，不拉取行程原始记录。
function renderShare(trip) {
  const title = trip ? escapeText(trip.title) : '分享不存在或已关闭';
  const body = trip ? `<header><div>${escapeText(trip.city)} · ${trip.day_count} 天 · ${trip.item_count} 个安排</div>
    <h1>${title}</h1><div>${escapeText(trip.start_date)} — ${escapeText(trip.end_date)}</div></header>
    <div class="meta-bar"><p>由 ${escapeText(trip.owner)} 分享 · 只读行程</p><button class="print-btn" type="button" onclick="window.print()">打印 / 存为 PDF</button></div>
    ${trip.days.map(daySection).join('')}` :
    `<header><h1>${title}</h1>请向分享者索取新的行程链接。</header>`;
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · 行记</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:680px;padding:24px 18px 64px;color:#1b1e1c;background:#fafaf8;
font:15px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
header{padding:28px 24px;background:#0d9488;color:#fff;border-radius:16px;font-size:14px}
h1,h2,b{font-family:Georgia,"Songti SC",serif}h1{font-size:30px;line-height:1.3;margin:28px 0 8px}
b{display:block;font-size:22px;margin-bottom:16px;color:#0d9488}b i{font-weight:400;font-size:18px;color:#555956}
.meta-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:14px 0 4px}
.print-btn{border:1px solid #d4d3cc;background:#fff;color:#0d9488;border-radius:999px;padding:6px 14px;font-size:13px;font-weight:600;cursor:pointer}
p,small,time{color:#555956;font-weight:400;font-size:13px;margin:0}small{margin-left:10px}
section{margin-top:26px;background:#fff;border:1px solid #e6e5e0;border-radius:14px;padding:18px 20px;break-inside:avoid}
h2{margin:0;font-size:20px;color:#1b1e1c}ol{list-style:none;padding:0;margin:8px 0 0}
li{display:grid;grid-template-columns:64px 1fr;gap:10px;border-top:1px solid #e6e5e0;padding:14px 0;break-inside:avoid}
li:first-child{border-top:none}
li p{margin:4px 0 0;white-space:pre-wrap;color:#555956}time{font-variant-numeric:tabular-nums;font-weight:500;color:#0d9488;padding-top:2px}
.cat,.dur{display:inline-block;margin-left:8px;font-size:11px;color:#0d9488;background:#f0fdfa;padding:1px 7px;border-radius:999px;vertical-align:middle}
.dur{color:#555956;background:#f2f1ec}
.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin-top:8px}
.photos img{width:100%;height:76px;object-fit:cover;border-radius:8px;border:1px solid #e6e5e0}
@media print{body{background:#fff;padding:0;max-width:none}.print-btn{display:none}section{border-color:#d9d9d9}}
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
    'Content-Security-Policy': "default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow'
  });
  res.end(renderShare(trip));
}

module.exports = { serveShare };
