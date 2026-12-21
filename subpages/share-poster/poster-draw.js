'use strict';

// 分享海报绘制层 —— Editorial Field Guide（现代旅行杂志海报）
// 纯 canvas 2d，不碰 wx API，方便页面层单独处理加载与导出。
// 设计稿固定 750 × 1180，由调用方 ctx.scale(2, 2) 导出 1500 × 2360 PNG。
// 色值全部同步自 utils/theme.js。

const THEME = require('../../utils/theme.js');
const { catColor } = require('../../utils/category.js');

const W = 750;
const H = 1180;

const C = {
  canvas: THEME.BG_CANVAS,
  surface: THEME.BG_SURFACE,
  subtle: THEME.BG_SUBTLE,
  accentSoft: THEME.BG_ACCENT_SOFT,
  brand: THEME.BRAND,
  brandMuted: THEME.BRAND_MUTED,
  ink: THEME.INK_PRIMARY,
  secondary: THEME.INK_SECONDARY,
  tertiary: THEME.INK_TERTIARY,
  hairline: THEME.BORDER_HAIRLINE,
  strong: THEME.BORDER_STRONG
};

// 封面摄影池：行程没有自定义封面时按分享码确定性挑选，保证每次导出一致。
const COVERS = [
  '/images/story/hero-river.jpg',
  '/images/story/chengdu-teahouse.jpg',
  '/images/trips/img/hero_city.jpg',
  '/images/trips/img/hero_chengdu.jpg'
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
      if (lines.length === maxLines) break;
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

  if (consumed < chars.length) {
    let last = lines[lines.length - 1] || '';
    while (last.length > 1 && ctx.measureText(last + '…').width > maxW) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = last + '…';
  }
  return lines;
}

function drawCover(ctx, img, x, y, w, h) {
  const iw = img.width || 1;
  const ih = img.height || 1;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, w, h);
}

function hLine(ctx, x1, x2, y, color, width) {
  ctx.save();
  ctx.strokeStyle = color || C.hairline;
  ctx.lineWidth = width || 1;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.restore();
}

// ---------- 主绘制 ----------
// d = { title, city, range, dayCount, itemCount, owner, code, days: [{label, dateText, route}],
//       qr: { rows, size, clickable } | null, cover: Image | null }
function drawPoster(ctx, d) {
  const M = 56; // 杂志页边距
  const innerW = W - M * 2;

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // 暖石白画布底
  ctx.fillStyle = C.canvas;
  ctx.fillRect(0, 0, W, H);

  // 精细 1px 实线外框
  ctx.save();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  ctx.strokeRect(24.5, 24.5, W - 49, H - 49);
  ctx.restore();

  // 顶部刊头 Masthead
  ctx.fillStyle = C.brand;
  ctx.font = '600 20px "PingFang SC", sans-serif';
  drawSpaced(ctx, 'VOYAGE', M, 76, 9);

  ctx.fillStyle = C.tertiary;
  ctx.font = '500 18px "PingFang SC", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('FIELD GUIDE · 旅行指南', W - M, 76);
  ctx.textAlign = 'left';

  hLine(ctx, M, W - M, 94, C.hairline, 1);

  // 主标题（衬线 Display，左对齐杂志排版）
  ctx.fillStyle = C.brand;
  ctx.font = '600 44px Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", serif';
  const titleLines = wrapLines(ctx, d.title || '我的旅行计划', innerW, 2);
  let lastTitleY = 152;
  titleLines.forEach((line, idx) => {
    lastTitleY = 152 + idx * 54;
    ctx.fillText(line, M, lastTitleY);
  });

  // 副信息：日期 · 城市 · 天数
  const subParts = [];
  if (d.range) subParts.push(d.range);
  if (d.city) subParts.push(d.city);
  if (d.dayCount) subParts.push(d.dayCount + ' 天');
  if (d.itemCount) subParts.push(d.itemCount + ' 个安排');
  const subY = lastTitleY + 38;
  if (subParts.length) {
    ctx.fillStyle = C.secondary;
    ctx.font = '400 22px "PingFang SC", sans-serif';
    ctx.fillText(ellipsis(ctx, subParts.join('  ·  '), innerW), M, subY);
  }

  // 封面摄影区（单行标题略增高，保持杂志网格均衡）
  const coverY = subY + 26;
  const coverH = titleLines.length > 1 ? 330 : 374;
  ctx.save();
  roundRect(ctx, M, coverY, innerW, coverH, 8);
  ctx.clip();
  if (d.cover) {
    drawCover(ctx, d.cover, M, coverY, innerW, coverH);
  } else {
    ctx.fillStyle = C.subtle;
    ctx.fillRect(M, coverY, innerW, coverH);
    ctx.fillStyle = C.brand;
    ctx.font = '500 28px Georgia, "Songti SC", serif';
    centerText(ctx, d.city || 'VOYAGE', W / 2, coverY + coverH / 2 - 4);
    ctx.fillStyle = C.tertiary;
    ctx.font = '400 20px "PingFang SC", sans-serif';
    centerText(ctx, '在行程中设置封面以展示摄影作品', W / 2, coverY + coverH / 2 + 34);
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  roundRect(ctx, M, coverY, innerW, coverH, 8);
  ctx.stroke();
  ctx.restore();

  // 日程表头
  const listHeadY = coverY + coverH + 44;
  ctx.fillStyle = C.tertiary;
  ctx.font = '500 18px "PingFang SC", sans-serif';
  drawSpaced(ctx, 'ITINERARY', M, listHeadY, 4);
  ctx.textAlign = 'right';
  ctx.fillText('行程概览', W - M, listHeadY);
  ctx.textAlign = 'left';

  hLine(ctx, M, W - M, listHeadY + 14, C.brand, 1.5);

  // 日程行（最多 4 天，精细 1px 实线分隔）
  const rows = (d.days || []).slice(0, 4);
  let ry = listHeadY + 14;
  if (!rows.length) {
    ctx.fillStyle = C.tertiary;
    ctx.font = '400 22px "PingFang SC", sans-serif';
    ctx.fillText('暂未添加每日安排', M, ry + 48);
    ry += 78;
  } else {
    rows.forEach((day, idx) => {
      const rowMid = ry + 30;
      // 左列 D1..D4
      ctx.fillStyle = C.brand;
      ctx.font = '600 21px "PingFang SC", monospace';
      ctx.fillText(day.label || ('D' + (idx + 1)), M, rowMid + 5);

      // 中列日期
      ctx.fillStyle = C.secondary;
      ctx.font = '400 20px "PingFang SC", monospace';
      const dateStr = day.dateText || '';
      ctx.fillText(ellipsis(ctx, dateStr, 140), M + 58, rowMid + 5);

      // 右列路线
      ctx.fillStyle = C.ink;
      ctx.font = '500 22px "PingFang SC", sans-serif';
      const route = day.route || (day.places || []).join(' · ') || '自由安排';
      ctx.fillText(ellipsis(ctx, route, innerW - 204), M + 204, rowMid + 5);

      ry += 56;
      if (idx < rows.length - 1) {
        hLine(ctx, M, W - M, ry, C.hairline, 1);
      }
    });
  }

  // 底部二维码区（锚定在下方固定网格位置，确保与日程行永不重叠）
  const footerTop = Math.max(900, ry + 20);
  hLine(ctx, M, W - M, footerTop, C.hairline, 1);

  const qrSize = 150;
  const qrX = M;
  const qrY = footerTop + 28;

  ctx.fillStyle = C.surface;
  roundRect(ctx, qrX, qrY, qrSize, qrSize, 6);
  ctx.fill();
  ctx.save();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  roundRect(ctx, qrX, qrY, qrSize, qrSize, 6);
  ctx.stroke();
  ctx.restore();

  if (d.qr && d.qr.rows && d.qr.rows.length) {
    const size = d.qr.size;
    const inner = 136;
    const cell = Math.max(1, Math.floor(inner / size));
    const drawn = cell * size;
    const ox = Math.round(qrX + (qrSize - drawn) / 2);
    const oy = Math.round(qrY + (qrSize - drawn) / 2);
    ctx.fillStyle = C.ink;
    for (let r = 0; r < size; r += 1) {
      const row = d.qr.rows[r];
      for (let c = 0; c < size; c += 1) {
        if (row[c] === '1') ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
      }
    }
  } else {
    ctx.fillStyle = C.brandMuted;
    ctx.font = '500 20px "PingFang SC", sans-serif';
    centerText(ctx, '打开小程序', qrX + qrSize / 2, qrY + 70);
    centerText(ctx, '输入分享码', qrX + qrSize / 2, qrY + 100);
  }

  // 二维码右侧文字说明
  const tx = qrX + qrSize + 36;
  ctx.fillStyle = C.ink;
  ctx.font = '600 26px "PingFang SC", sans-serif';
  ctx.fillText(d.qr && d.qr.clickable ? '扫码查看完整行程' : '打开 Voyage 输入分享码', tx, qrY + 48);

  ctx.fillStyle = C.brand;
  ctx.font = '600 38px "SF Mono", Menlo, monospace';
  drawSpaced(ctx, String(d.code || '').toUpperCase(), tx, qrY + 104, 6);

  ctx.fillStyle = C.secondary;
  ctx.font = '400 20px "PingFang SC", sans-serif';
  const meta = [];
  if (d.dayCount) meta.push(d.dayCount + ' 天');
  if (d.itemCount) meta.push(d.itemCount + ' 个安排');
  if (d.owner) meta.push(d.owner + ' 整理');
  ctx.fillText(ellipsis(ctx, meta.join(' · '), W - M - tx), tx, qrY + 144);

  // 底部落款
  hLine(ctx, M, W - M, 1106, C.hairline, 1);
  ctx.fillStyle = C.tertiary;
  ctx.font = '400 18px "PingFang SC", sans-serif';
  ctx.fillText('Voyage · Editorial Travel Guide', M, 1136);
  ctx.textAlign = 'right';
  ctx.fillText('行记只读分享', W - M, 1136);
  ctx.textAlign = 'left';
}

// ---------- 完整行程长图（动态高度，展示全部天数、时间轴与备注/配图） ----------
function computeLongLayout(ctx, d) {
  const M = 48;
  const innerW = W - M * 2;
  const cardPadX = 24;
  const cardInnerW = innerW - cardPadX * 2;
  const timeColW = 88;
  const textColW = cardInnerW - timeColW - 14;

  ctx.font = '600 40px Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", serif';
  const titleLines = wrapLines(ctx, d.title || '我的旅行攻略', innerW, 2);

  let y = 76; // masthead
  y += 26;
  const titleTop = y;
  y += titleLines.length * 50 + 28;
  const subY = y;
  y += 30;
  const coverY = y;
  const coverH = 260;
  y += coverH + 34;

  const days = Array.isArray(d.days) ? d.days : [];
  const dayBlocks = days.map((day, dIdx) => {
    const startY = y;
    const items = Array.isArray(day.items) ? day.items : [];
    const route = day.route || items.map(x => x.name).filter(Boolean).slice(0, 5).join(' → ');
    let hy = startY + 24; // header top pad
    hy += 30; // label + date
    let routeLines = [];
    if (route) {
      ctx.font = '400 20px "PingFang SC", sans-serif';
      routeLines = wrapLines(ctx, route, cardInnerW, 2);
      hy += 8 + routeLines.length * 28;
    }
    hy += 16; // divider gap

    const itemBlocks = items.map((it) => {
      const iy = hy;
      let ih = 18;
      ctx.font = '600 24px "PingFang SC", sans-serif';
      const nameLines = wrapLines(ctx, it.name || '未命名安排', textColW - 12, 2);
      ih += nameLines.length * 32;

      const metaParts = [];
      if (it.category) metaParts.push(it.category);
      if (it.duration) metaParts.push(it.duration);
      const metaText = metaParts.join(' · ');
      if (metaText) ih += 26;

      let noteLines = [];
      if (it.note) {
        ctx.font = '400 20px "PingFang SC", sans-serif';
        noteLines = wrapLines(ctx, it.note, textColW, 6);
        ih += 6 + noteLines.length * 28;
      }

      const imgs = Array.isArray(it.loadedImages) ? it.loadedImages.filter(Boolean).slice(0, 3) : [];
      if (imgs.length) ih += 14 + 108;

      ih += 18;
      hy += ih;
      return { it, iy, ih, nameLines, metaText, noteLines, imgs };
    });

    if (!items.length) hy += 54;
    hy += 12;
    const h = hy - startY;
    y = hy + 22;
    return { day, dIdx, startY, h, routeLines, itemBlocks };
  });

  const footerY = y + 6;
  const hasQr = !!(d.qr && d.qr.rows && d.qr.rows.length) || !!d.code;
  const footerH = hasQr ? 176 : 74;
  const totalH = Math.max(820, footerY + footerH + 46);
  return { M, innerW, cardPadX, cardInnerW, timeColW, textColW, titleLines, titleTop, subY, coverY, coverH, dayBlocks, footerY, hasQr, totalH };
}

function measureLongGuide(ctx, d) {
  return computeLongLayout(ctx, d).totalH;
}

function drawLongGuide(ctx, d, precomputed) {
  const L = precomputed || computeLongLayout(ctx, d);
  const { M, innerW, cardPadX, timeColW, textColW, titleLines, titleTop, subY, coverY, coverH, dayBlocks, footerY, hasQr, totalH } = L;

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // 画布底色
  ctx.fillStyle = C.canvas;
  ctx.fillRect(0, 0, W, totalH);

  // 外框线
  ctx.save();
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 1;
  ctx.strokeRect(20.5, 20.5, W - 41, totalH - 41);
  ctx.restore();

  // 刊头
  ctx.fillStyle = C.brand;
  ctx.font = '600 18px "PingFang SC", sans-serif';
  drawSpaced(ctx, 'VOYAGE', M, 60, 8);
  ctx.fillStyle = C.tertiary;
  ctx.font = '500 16px "PingFang SC", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('FULL ITINERARY · 完整攻略', W - M, 60);
  ctx.textAlign = 'left';
  hLine(ctx, M, W - M, 76, C.hairline, 1);

  // 标题
  ctx.fillStyle = C.brand;
  ctx.font = '600 40px Georgia, "Songti SC", "STSong", "Noto Serif CJK SC", serif';
  titleLines.forEach((line, i) => {
    ctx.fillText(line, M, titleTop + 34 + i * 50);
  });

  // 副标题
  const subParts = [];
  if (d.range) subParts.push(d.range);
  if (d.city) subParts.push(d.city);
  if (d.dayCount) subParts.push(d.dayCount + ' 天');
  if (d.itemCount) subParts.push(d.itemCount + ' 个地点');
  if (d.owner) subParts.push(d.owner);
  ctx.fillStyle = C.secondary;
  ctx.font = '400 20px "PingFang SC", sans-serif';
  ctx.fillText(ellipsis(ctx, subParts.join(' · '), innerW), M, subY);

  // 封面
  ctx.save();
  roundRect(ctx, M, coverY, innerW, coverH, 10);
  ctx.clip();
  if (d.cover) {
    drawCover(ctx, d.cover, M, coverY, innerW, coverH);
  } else {
    ctx.fillStyle = C.accentSoft;
    ctx.fillRect(M, coverY, innerW, coverH);
    ctx.fillStyle = C.brand;
    ctx.font = '600 30px Georgia, "Songti SC", serif';
    centerText(ctx, d.city || 'VOYAGE', W / 2, coverY + coverH / 2 + 8);
  }
  ctx.restore();

  // 逐日卡片
  dayBlocks.forEach((blk) => {
    const { day, dIdx, startY, h, routeLines, itemBlocks } = blk;
    ctx.fillStyle = C.surface;
    roundRect(ctx, M, startY, innerW, h, 12);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = C.hairline;
    ctx.lineWidth = 1;
    roundRect(ctx, M, startY, innerW, h, 12);
    ctx.stroke();
    ctx.restore();

    const cx = M + cardPadX;
    let cy = startY + 24;
    // Day 徽章
    ctx.fillStyle = C.brand;
    roundRect(ctx, cx, cy, 56, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 18px "PingFang SC", monospace';
    centerText(ctx, day.label || ('D' + (dIdx + 1)), cx + 28, cy + 21);

    ctx.fillStyle = C.ink;
    ctx.font = '600 22px "PingFang SC", sans-serif';
    ctx.fillText(ellipsis(ctx, day.dateText || ('第 ' + (dIdx + 1) + ' 天'), 260), cx + 70, cy + 23);

    if (day.weather) {
      ctx.fillStyle = C.tertiary;
      ctx.font = '400 18px "PingFang SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(ellipsis(ctx, day.weather + (day.temp ? ' ' + day.temp : ''), 200), M + innerW - cardPadX, cy + 22);
      ctx.textAlign = 'left';
    }
    cy += 30;

    if (routeLines.length) {
      ctx.fillStyle = C.secondary;
      ctx.font = '400 20px "PingFang SC", sans-serif';
      routeLines.forEach((line, li) => {
        ctx.fillText(line, cx, cy + 24 + li * 28);
      });
      cy += 8 + routeLines.length * 28;
    }

    hLine(ctx, cx, M + innerW - cardPadX, cy + 12, C.hairline, 1);

    if (!itemBlocks.length) {
      ctx.fillStyle = C.tertiary;
      ctx.font = '400 20px "PingFang SC", sans-serif';
      ctx.fillText('这天还没有具体安排', cx, cy + 44);
      return;
    }

    itemBlocks.forEach((ib, idx) => {
      const tx = cx + timeColW + 14;
      if (idx > 0) hLine(ctx, cx, M + innerW - cardPadX, ib.iy, '#F0EFEA', 1);

      ctx.fillStyle = C.brand;
      ctx.font = '600 20px "SF Mono", Menlo, monospace';
      ctx.fillText(ellipsis(ctx, ib.it.time || '待定', timeColW), cx, ib.iy + 40);

      // 时间轴圆点
      ctx.fillStyle = idx === 0 ? C.brand : C.surface;
      ctx.beginPath();
      ctx.arc(cx + timeColW, ib.iy + 33, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = C.brand;
      ctx.lineWidth = 2;
      ctx.stroke();

      let py = ib.iy + 40;
      ctx.fillStyle = C.ink;
      ctx.font = '600 24px "PingFang SC", sans-serif';
      ib.nameLines.forEach((line) => {
        ctx.fillText(line, tx, py);
        py += 32;
      });

      if (ib.metaText) {
        const pal = catColor(ib.it.category);
        ctx.fillStyle = pal.fg;
        ctx.font = '500 18px "PingFang SC", sans-serif';
        ctx.fillText(ellipsis(ctx, ib.metaText, textColW), tx, py - 4);
        py += 26;
      }

      if (ib.noteLines.length) {
        ctx.fillStyle = C.secondary;
        ctx.font = '400 20px "PingFang SC", sans-serif';
        ib.noteLines.forEach((line) => {
          ctx.fillText(line, tx, py + 2);
          py += 28;
        });
      }

      if (ib.imgs.length) {
        const imgY = py + 10;
        const imgW = 132;
        const imgH = 98;
        ib.imgs.forEach((img, gi) => {
          const ix = tx + gi * (imgW + 10);
          ctx.save();
          roundRect(ctx, ix, imgY, imgW, imgH, 8);
          ctx.clip();
          drawCover(ctx, img, ix, imgY, imgW, imgH);
          ctx.restore();
        });
      }
    });
  });

  // 页脚
  hLine(ctx, M, W - M, footerY, C.hairline, 1);
  if (hasQr) {
    const qrBox = 112;
    const qy = footerY + 24;
    ctx.fillStyle = C.surface;
    roundRect(ctx, M, qy, qrBox, qrBox, 6);
    ctx.fill();
    ctx.save();
    ctx.strokeStyle = C.hairline;
    ctx.lineWidth = 1;
    roundRect(ctx, M, qy, qrBox, qrBox, 6);
    ctx.stroke();
    ctx.restore();

    if (d.qr && d.qr.rows && d.qr.rows.length) {
      const size = d.qr.size;
      const cell = Math.max(1, Math.floor(98 / size));
      const drawn = cell * size;
      const ox = Math.round(M + (qrBox - drawn) / 2);
      const oy = Math.round(qy + (qrBox - drawn) / 2);
      ctx.fillStyle = C.ink;
      for (let r = 0; r < size; r += 1) {
        const row = d.qr.rows[r];
        for (let c = 0; c < size; c += 1) {
          if (row[c] === '1') ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
        }
      }
    } else {
      ctx.fillStyle = C.brandMuted;
      ctx.font = '500 16px "PingFang SC", sans-serif';
      centerText(ctx, '分享码', M + qrBox / 2, qy + 62);
    }

    const tx = M + qrBox + 28;
    ctx.fillStyle = C.ink;
    ctx.font = '600 22px "PingFang SC", sans-serif';
    ctx.fillText(d.qr && d.qr.clickable ? '扫码查看或打印 PDF' : '打开 Voyage 输入分享码', tx, qy + 38);
    ctx.fillStyle = C.brand;
    ctx.font = '600 30px "SF Mono", Menlo, monospace';
    drawSpaced(ctx, String(d.code || '').toUpperCase(), tx, qy + 80, 5);
    ctx.fillStyle = C.tertiary;
    ctx.font = '400 17px "PingFang SC", sans-serif';
    ctx.fillText('Voyage · Editorial Travel Guide', tx, qy + 108);
  } else {
    ctx.fillStyle = C.tertiary;
    ctx.font = '400 18px "PingFang SC", sans-serif';
    ctx.fillText('Voyage · Editorial Travel Guide', M, footerY + 42);
    ctx.textAlign = 'right';
    ctx.fillText('攻略长图导出', W - M, footerY + 42);
    ctx.textAlign = 'left';
  }
}

module.exports = { W, H, C, COVERS, coverOf, drawPoster, computeLongLayout, measureLongGuide, drawLongGuide };
