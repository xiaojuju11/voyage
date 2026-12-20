// 分享海报页 —— 把只读行程排成一张手账风竖图，存到相册后可以直接发朋友圈。
//
// 数据全部走免登录的只读接口，所以访问者（朋友）也能自己生成一张，
// 不需要是行程主人，也不需要登录态。
//
// 海报在 canvas 2d 上绘制（绘制逻辑见 poster-draw.js），导出 1500×2360 PNG。
const api = require('../../utils/api.js');
const { dateText } = require('../../utils/date.js');
const poster = require('./poster-draw.js');

// 导出倍率：设计稿 750×1180，乘 2 得到 1500×2360，朋友圈足够清晰
const PIXEL_RATIO = 2;

Page({
  data: {
    stage: 'loading', // loading | drawing | ready | error
    error: '',
    code: '',
    viewW: 0,
    viewH: 0,
    clickable: false,
    saving: false
  },

  onLoad(options) {
    const code = String((options && options.code) || '').trim();
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const viewW = Math.max(200, Math.min(info.windowWidth - 56, 380));

    this.setData({
      code,
      viewW,
      viewH: Math.round((viewW * poster.H) / poster.W)
    });

    if (!code) {
      this.setData({ stage: 'error', error: '分享链接不完整，先打开一份行程再生成海报' });
      return;
    }
    this.load(code);
  },

  retry() {
    api.clearCache();
    if (this.data.code) this.load(this.data.code);
  },

  async load(code) {
    this.setData({ stage: 'loading', error: '' });
    try {
      const [trip, qr] = await Promise.all([
        api.share.get(code),
        // 二维码失败不该拖垮整张海报：没有码时改印分享码文字，照样能用
        api.share.qr(code).catch(() => null)
      ]);
      this.trip = trip;
      this.qr = qr;
      // 先让 canvas 挂到节点树上，才能查到它并绘制
      this.setData({ stage: 'drawing', clickable: !!(qr && qr.clickable) }, () => {
        wx.nextTick(() => this.paint());
      });
    } catch (err) {
      this.setData({
        stage: 'error',
        error: (err && err.message) || '海报生成失败，请稍后重试'
      });
    }
  },

  paint() {
    const query = wx.createSelectorQuery().in(this);
    query.select('#poster').fields({ node: true, size: true }).exec(async (res) => {
      const item = res && res[0];
      if (!item || !item.node) {
        this.setData({ stage: 'error', error: '画布初始化失败，请退出重进' });
        return;
      }

      try {
        const canvas = item.node;
        const ctx = canvas.getContext('2d');
        canvas.width = poster.W * PIXEL_RATIO;
        canvas.height = poster.H * PIXEL_RATIO;
        ctx.scale(PIXEL_RATIO, PIXEL_RATIO);
        ctx.clearRect(0, 0, poster.W, poster.H);

        const trip = this.trip || {};
        const coverSrc = trip.cover || poster.coverOf(this.data.code);
        const cover = await this.loadImage(canvas, coverSrc);

        poster.drawPoster(ctx, this.buildModel(trip, cover));
        this.setData({ stage: 'ready' });
      } catch {
        this.setData({ stage: 'error', error: '海报绘制失败，请重新生成' });
      }
    });
  },

  // 把接口数据整理成绘制层要的形状（画布只认简单的字段）
  buildModel(trip, cover) {
    const days = (trip.days || []).map((d, i) => {
      const names = (d.items || []).map(x => x.name).filter(Boolean);
      return {
        label: 'D' + (i + 1),
        dateText: dateText(d.date) || ('第' + (i + 1) + '天'),
        route: d.route || names.slice(0, 3).join(' · ')
      };
    });

    const start = dateText(trip.start_date);
    const end = dateText(trip.end_date);
    let range = '';
    if (start && end) range = start === end ? start : start + ' — ' + end;

    return {
      title: trip.title || '我的旅行计划',
      city: trip.city || '',
      range,
      dayCount: trip.day_count || days.length,
      itemCount: trip.item_count || 0,
      owner: trip.owner || '',
      code: this.data.code,
      days,
      qr: this.qr,
      cover
    };
  },

  // 包内图片先经 getImageInfo 换成临时路径再交给 canvas，真机上比直接填包路径稳
  loadImage(canvas, src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);

      const timer = setTimeout(() => resolve(null), 5000);
      const finish = value => { clearTimeout(timer); resolve(value); };
      const draw = (path) => {
        const img = canvas.createImage();
        img.onload = () => finish(img);
        // 插画缺失不算错误，退回纯色块，海报照样能出
        img.onerror = () => finish(null);
        img.src = path;
      };

      if (/^(https?:|wxfile:|data:|blob:)/.test(src)) {
        draw(src);
        return;
      }
      wx.getImageInfo({
        src,
        success: r => draw(r.path || src),
        fail: () => finish(null)
      });
    });
  },

  toFile() {
    return new Promise((resolve, reject) => {
      const query = wx.createSelectorQuery().in(this);
      query.select('#poster').fields({ node: true }).exec((res) => {
        const canvas = res && res[0] && res[0].node;
        if (!canvas) {
          reject(new Error('画布还没准备好'));
          return;
        }
        wx.canvasToTempFilePath({
          canvas,
          fileType: 'png',
          destWidth: poster.W * PIXEL_RATIO,
          destHeight: poster.H * PIXEL_RATIO,
          success: r => resolve(r.tempFilePath),
          fail: () => reject(new Error('图片生成失败，请重试'))
        });
      });
    });
  },

  preview() {
    if (this.data.stage !== 'ready') return;
    this.toFile()
      .then(file => wx.previewImage({ urls: [file], current: file }))
      .catch(err => wx.showToast({ title: err.message || '预览失败', icon: 'none' }));
  },

  async save() {
    if (this.data.saving || this.data.stage !== 'ready') return;
    this.setData({ saving: true });
    try {
      const file = await this.toFile();
      await this.saveToAlbum(file);
      wx.showToast({ title: '已存入相册', icon: 'success' });
    } catch (err) {
      if (err && err.needAuth) {
        wx.showModal({
          title: '需要相册权限',
          content: '保存海报要写入相册，去设置里打开「保存到相册」就可以了',
          confirmText: '去设置',
          success: (r) => { if (r.confirm) wx.openSetting(); }
        });
      } else {
        wx.showToast({ title: (err && err.message) || '保存失败', icon: 'none' });
      }
    } finally {
      this.setData({ saving: false });
    }
  },

  saveToAlbum(filePath) {
    return new Promise((resolve, reject) => {
      wx.saveImageToPhotosAlbum({
        filePath,
        success: resolve,
        fail: (err) => {
          const msg = String((err && err.errMsg) || '');
          // 用户点过「拒绝」后不会再次弹窗，只能引导去设置页手动打开
          if (msg.indexOf('auth') >= 0 || msg.indexOf('authorize') >= 0) {
            const e = new Error('未授权相册');
            e.needAuth = true;
            reject(e);
            return;
          }
          reject(new Error('保存失败，请重试'));
        }
      });
    });
  },

  onShareAppMessage() {
    const trip = this.trip || {};
    return {
      title: (trip.owner ? trip.owner + ' 的 ' : '') + (trip.title || '旅行计划'),
      path: '/subpages/share/share?code=' + this.data.code
    };
  }
});
