'use strict';

// 分享海报的绘制逻辑 —— 纯 canvas 2d，不碰 wx API，方便页面层单独处理加载与保存。
//
// 设计稿固定 750 × 1180（约 2:3.15，接近朋友圈竖图），绘制时按这个坐标系写死数值，
// 由调用方 ctx.scale() 缩放到实际像素，所以这里所有数字都可以直接当「设计稿标注」看。
//
// 风格跟随全站手账绘本：米黄纸底 + 深绿标题 + 橄榄绿正文 + 虚线边框 + 胶带贴纸。

const THEME = require('../../utils/theme.js');

const W = 750;
const H = 1180;

const C = {
  paper: THEME.PAPER,
  board: THEME.CARD,
  border: THEME.LINE,
  green: THEME.INK_GREEN,
  olive: THEME.OLIVE,
  muted: THEME.MUTED,
  ink: THEME.TEXT,
  tape: THEME.TAPE
};

// 封面插画池。行程没有自定义封面时，按分享码确定性地挑一张 ——
// 同一份行程每次生成海报都是同一张图，不会刷新一次换一个样。
const COVERS = [
  '/images/story/hero-river.jpg',
  '/images/story/valley-map.jpg',
  '/images/story/picnic.jpg',
  '/images/story/trip-train.jpg',
  '/images/story/lotus.jpg',
  '/images/story/chengdu-teahouse.jpg'
];

function coverOf(seed) {
  const s = String(seed || '');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) {
    h = (h * 31 + s.charCodeAt(i)) % 99991;
  }
  return COVERS[h % COVERS.length];
}

// ---------- 基础绘图工具 ----------
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

// 逐字绘制实现字间距（canvas 的 letterSpacing 在低版本基础库上没有）
function drawSpaced(ctx, text, x, y, gap) {
  let cx = x;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + gap;
  }
  return cx;
}

function centerText(ctx, text, centerX, y) {
  ctx.fillText(text, centerX - ctx.measureText(text).width / 2, y);
}

function ellipsis(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

// 按宽度折行，超过 maxLines 的部分用省略号收尾
function wrapLines(ctx, text, maxW, maxLines) {
  const chars = Array.from(String(text || ''));
  const lines = [];
  let line = '';
  let consumed = 0;

  for (let i = 0; i < chars.length; i += 1) {
    const next = line + chars[i];
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line);
      line = chars[i];
      if (lines.length === maxLines) break; // 行数用尽，后面的字不再放
    } else {
      line = next;
      consumed = i + 1;
    }
  }

  if (lines.length < maxLines && line) {
    lines.push(line);
    consumed = chars.length;
  }
  if (!lines.length) return [''];

  // 还有没放下的字，最后一行补省略号
  if (consumed < chars.length) {
    let last = lines[lines.length - 1] || '';
    while (last.length > 1 && ctx.measureText(last + '…').width > maxW) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = last + '…';
  }
  return lines;
}

// cover 裁剪：按比例填满目标区域并居中裁切，不变形
function drawCover(ctx, img, x, y, w, h) {
  const iw = img.width || 1;
  const ih = img.height || 1;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

// 斜贴的纸胶带
function tape(ctx, cx, cy, width, height, deg) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.fillStyle = C.tape;
  ctx.fillRect(-width / 2, -height / 2, width, height);
  // 两端撕口：一小段浅色斜线
  ctx.strokeStyle = 'rgba(255,253,245,0.5)';
  ctx.lineWidth = 2;
  for (let i = -width / 2 + 6; i < width / 2; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i, -height / 2 + 4);
    ctx.lineTo(i + 6, height / 2 - 4);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------- 主绘制 ----------
// d = { title, city, range, dayCount, itemCount, owner, code, days: [{label, dateText, route}],
//       qr: { rows, size, clickable } | null, cover: Image | null }
function drawPoster(ctx, d) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // 纸底
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);

  // 纸面淡网格（很浅，只为不显得空）
  ctx.strokeStyle = 'rgba(211, 201, 170, 0.28)';
  ctx.lineWidth = 1;
  for (let y = 26; y < H; y += 40) {
    ctx.beginPath();
    ctx.moveTo(26, y);
    ctx.lineTo(W - 26, y);
    ctx.stroke();
  }

  // 内侧虚线框
  ctx.save();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 9]);
  roundRect(ctx, 26, 26, W - 52, H - 52, 22);
  ctx.stroke();
  ctx.restore();

  // 抬头
  ctx.fillStyle = C.muted;
  ctx.font = '600 22px "PingFang SC", sans-serif';
  drawSpaced(ctx, 'VOYAGE', 62, 96, 11);
  ctx.textAlign = 'right';
  ctx.fillText('旅行手账', W - 62, 96);
  ctx.textAlign = 'left';

  // 标题（最多两行，居中）
  ctx.fillStyle = C.green;
  ctx.font = '700 44px "Songti SC", "Noto Serif CJK SC", serif';
  const titleLines = wrapLines(ctx, d.title || '我的旅行计划', W - 140, 2);
  let y = 190;
  titleLines.forEach((line) => {
    centerText(ctx, line, W / 2, y);
    y += 56;
  });

  // 副信息：日期 · 城市 · 天数（超长就省略，绝不越出虚线框）
  const subY = y + 12;
  const subParts = [];
  if (d.range) subParts.push(d.range);
  if (d.city) subParts.push(d.city);
  if (d.dayCount) subParts.push(d.dayCount + ' 天');
  if (subParts.length) {
    ctx.fillStyle = C.olive;
    ctx.font = '400 26px "PingFang SC", sans-serif';
    const subText = ellipsis(ctx, subParts.join('  ·  '), W - 130);
    centerText(ctx, subText, W / 2, subY);
  }

  // 封面
  const coverY = subY + 34;
  const coverH = 300;
  ctx.save();
  roundRect(ctx, 62, coverY, W - 124, coverH, 16);
  ctx.clip();
  if (d.cover) {
    drawCover(ctx, d.cover, 62, coverY, W - 124, coverH);
    // 叠一层极淡的暖色，压住照片的冷调，和纸底合得上
    ctx.fillStyle = 'rgba(250, 245, 229, 0.14)';
    ctx.fillRect(62, coverY, W - 124, coverH);
  } else {
    // 没有封面时留一块「待贴照片」的位置，比大片色块更像手账
    ctx.fillStyle = '#E9F0DF';
    ctx.fillRect(62, coverY, W - 124, coverH);
    ctx.save();
    ctx.strokeStyle = 'rgba(168, 185, 138, 0.9)';
    ctx.lineWidth = 3;
    ctx.setLineDash([9, 9]);
    roundRect(ctx, 86, coverY + 24, W - 172, coverH - 48, 12);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = C.olive;
    ctx.font = '400 32px "PingFang SC", sans-serif';
    centerText(ctx, (d.city || '这段旅程') + ' 的照片还没贴', W / 2, coverY + coverH / 2 + 4);
    ctx.fillStyle = C.muted;
    ctx.font = '400 22px "PingFang SC", sans-serif';
    centerText(ctx, '在行程里设一张封面会更好看', W / 2, coverY + coverH / 2 + 44);
  }
  ctx.restore();

  // 封面描边
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 87, 55, 0.18)';
  ctx.lineWidth = 2;
  roundRect(ctx, 62, coverY, W - 124, coverH, 16);
  ctx.stroke();
  ctx.restore();

  // 胶带压在封面上沿
  tape(ctx, W / 2, coverY + 2, 176, 38, -3);

  // 日程摘要（最多 3 天）
  const rows = (d.days || []).slice(0, 3);
  let ry = coverY + coverH + 58;
  rows.forEach((day) => {
    // D 徽章
    ctx.fillStyle = C.green;
    roundRect(ctx, 62, ry - 25, 62, 32, 16);
    ctx.fill();
    ctx.fillStyle = C.board;
    ctx.font = '700 19px "PingFang SC", sans-serif';
    centerText(ctx, day.label || 'D', 62 + 31, ry - 3);

    // 日期 + 路线
    ctx.fillStyle = C.ink;
    ctx.font = '600 25px "PingFang SC", sans-serif';
    const left = day.dateText || '';
    const route = day.route || (day.places || []).join(' → ') || '这天还没有安排';
    const text = left ? left + '   ' + route : route;
    ctx.fillText(ellipsis(ctx, text, W - 62 - 146), 146, ry);

    ry += 56;
  });

  // 分割线紧跟自己后面的内容，日程少也不在中间留一道断层
  const lineY = ry + 14;
  ctx.save();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 9]);
  ctx.beginPath();
  ctx.moveTo(62, lineY);
  ctx.lineTo(W - 62, lineY);
  ctx.stroke();
  ctx.restore();

  // 二维码白卡：跟着分割线走，但不超过固定的底部位置（908），避免和落款挤在一起
  const qrBox = { x: 62, y: Math.min(lineY + 34, 908), s: 176 };
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, qrBox.x, qrBox.y, qrBox.s, qrBox.s, 14);
  ctx.fill();
  ctx.save();
  ctx.strokeStyle = C.border;
  ctx.lineWidth = 2;
  roundRect(ctx, qrBox.x, qrBox.y, qrBox.s, qrBox.s, 14);
  ctx.stroke();
  ctx.restore();

  if (d.qr && d.qr.rows && d.qr.rows.length) {
    const size = d.qr.size;
    const inner = 152;
    // 模块边长取整，避免半像素导致的模糊；留白用居中偏移消化
    const cell = Math.max(1, Math.floor(inner / size));
    const drawn = cell * size;
    const ox = Math.round(qrBox.x + (qrBox.s - drawn) / 2);
    const oy = Math.round(qrBox.y + (qrBox.s - drawn) / 2);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < size; r += 1) {
      const row = d.qr.rows[r];
      for (let c = 0; c < size; c += 1) {
        if (row[c] === '1') ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
      }
    }
  } else {
    // 二维码没拿到时不留白框：写清怎么找到这份计划
    ctx.fillStyle = C.olive;
    ctx.font = '600 22px "PingFang SC", sans-serif';
    centerText(ctx, '打开小程序', qrBox.x + qrBox.s / 2, qrBox.y + 78);
    centerText(ctx, '输入分享码', qrBox.x + qrBox.s / 2, qrBox.y + 112);
  }

  // 右侧说明（跟随二维码垂直位置）
  const tx = 268;
  ctx.fillStyle = C.green;
  ctx.font = '700 30px "PingFang SC", sans-serif';
  ctx.fillText(d.qr && d.qr.clickable ? '扫码查看完整行程' : '打开 Voyage 输入分享码', tx, qrBox.y + 62);

  ctx.fillStyle = C.olive;
  ctx.font = '700 40px monospace';
  drawSpaced(ctx, String(d.code || '').toUpperCase(), tx, qrBox.y + 120, 7);

  ctx.fillStyle = C.muted;
  ctx.font = '400 24px "PingFang SC", sans-serif';
  const meta = [];
  if (d.dayCount) meta.push(d.dayCount + ' 天');
  if (d.itemCount) meta.push(d.itemCount + ' 个安排');
  if (d.owner) meta.push(d.owner + ' 出品');
  ctx.fillText(ellipsis(ctx, meta.join(' · '), W - 62 - tx), tx, qrBox.y + 162);

  // 底部落款
  ctx.fillStyle = C.muted;
  ctx.font = '400 22px "PingFang SC", sans-serif';
  centerText(ctx, 'Voyage · 把旅行写成一页手账', W / 2, 1142);
}

module.exports = { W, H, C, COVERS, coverOf, drawPoster };
