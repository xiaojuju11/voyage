'use strict';

// 本地图片压缩并转为 base64 dataUrl，供头像 / 地点图片备注上传使用
const DEFAULT_MAX_BYTES = 580 * 1024;

function guessImageMime(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function compressImage(filePath, quality) {
  return new Promise((resolve) => {
    if (typeof wx.compressImage !== 'function') return resolve(filePath);
    wx.compressImage({
      src: filePath,
      quality,
      success: (res) => resolve((res && res.tempFilePath) || filePath),
      fail: () => resolve(filePath)
    });
  });
}

function readFileBase64(filePath) {
  return new Promise((resolve, reject) => {
    const fs = typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null;
    if (!fs) return reject(new Error('当前环境不支持读取图片文件'));
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: (res) => resolve((res && res.data) || ''),
      fail: () => reject(new Error('读取图片失败，请重试'))
    });
  });
}

async function imageToDataUrl(filePath, maxBytes = DEFAULT_MAX_BYTES) {
  const steps = [null, 75, 55, 35];
  for (let i = 0; i < steps.length; i += 1) {
    const target = steps[i] === null ? filePath : await compressImage(filePath, steps[i]);
    const b64 = await readFileBase64(target);
    const bytes = Math.floor((b64.length * 3) / 4);
    if (bytes <= maxBytes) {
      return `data:${guessImageMime(target)};base64,${b64}`;
    }
  }
  throw new Error('图片过大，请换一张更小的图片');
}

module.exports = { guessImageMime, imageToDataUrl };
