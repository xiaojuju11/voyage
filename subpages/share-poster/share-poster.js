// 分享海报 / 完整长图导出页
// 支持：
//   - ?code=xxxx (只读分享，免登录，可生成摘要海报 / 完整长图 / 复制打印 PDF 链接)
//   - ?guideId=123 (攻略广场公开攻略，直接导出摘要海报 / 完整长图)
//   - ?mode=long (直接默认进入「完整长图」模式)
const api = require('../../utils/api.js');
const { dateText } = require('../../utils/date.js');
const poster = require('./poster-draw.js');

const DEFAULT_RATIO = 2;

Page({
  data: {
    stage: 'loading', // loading | drawing | ready | error
    error: '',
    code: '',
    guideId: '',
    mode: 'poster', // poster | long
    viewW: 0,
    viewH: 0,
    outW: 0,
    outH: 0,
    clickable: false,
    saving: false
  },

  onLoad(options) {
    const code = String((options && options.code) || '').trim();
    const guideId = String((options && options.guideId) || '').trim();
    const mode = (options && options.mode) === 'long' ? 'long' : 'poster';
    const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    const viewW = Math.max(200, Math.min(info.windowWidth - 56, 380));
    this.pixelRatio = DEFAULT_RATIO;
    this.canvasH = poster.H;

    this.setData({
      code,
      guideId,
      mode,
      viewW,
      viewH: Math.round((viewW * poster.H) / poster.W)
    });

    wx.setNavigationBarTitle({ title: mode === 'long' ? '导出攻略长图' : '分享海报' });

    if (!code && !guideId) {
      this.setData({ stage: 'error', error: '参数不完整，先打开一份行程或攻略再导出' });
      return;
    }
    this.load();
  },

  retry() {
    api.clearCache();
    if (this.data.code || this.data.guideId) this.load();
  },

  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (!mode || mode === this.data.mode || !this.trip) return;
    wx.setNavigationBarTitle({ title: mode === 'long' ? '导出攻略长图' : '分享海报' });
    this.setData({ mode, stage: 'drawing' }, () => {
      wx.nextTick(() => this.paint());
    });
  },

  async load() {
    this.setData({ stage: 'loading', error: '' });
    try {
      let trip;
      let qr = null;
      if (this.data.code) {
        const res = await Promise.all([
          api.share.get(this.data.code),
          api.share.qr(this.data.code).catch(() => null)
        ]);
        trip = res[0];
        qr = res[1];
      } else {
        const g = await api.guides.get(this.data.guideId);
        trip = Object.assign({}, g, { owner: g.author_name || '旅行者' });
      }
      this.trip = trip;
      this.qr = qr;
      this.setData({ stage: 'drawing', clickable: !!(qr && qr.clickable) }, () => {
        wx.nextTick(() => this.paint());
      });
    } catch (err) {
      this.setData({
        stage: 'error',
        error: (err && err.message) || '生成失败，请稍后重试'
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
        const trip = this.trip || {};
        const seed = this.data.code || this.data.guideId || trip.title || '';
        const coverSrc = trip.cover || poster.coverOf(seed);
        const cover = await this.loadImage(canvas, coverSrc);

        const model = this.buildModel(trip, cover);

        if (this.data.mode === 'long') {
          // 预加载每个地点的图片备注（最多 24 张并发受控）
          await this.loadItemImages(canvas, model.days);
          ctx.save();
          const layout = poster.computeLongLayout(ctx, model);
          ctx.restore();
          const totalH = layout.totalH;
          const ratio = totalH > 3800 ? 1 : (totalH > 2200 ? 1.5 : 2);
          this.canvasH = totalH;
          this.pixelRatio = ratio;
          canvas.width = Math.round(poster.W * ratio);
          canvas.height = Math.round(totalH * ratio);
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.clearRect(0, 0, poster.W, totalH);
          poster.drawLongGuide(ctx, model, layout);
          this.setData({
            stage: 'ready',
            viewH: Math.round((this.data.viewW * totalH) / poster.W),
            outW: canvas.width,
            outH: canvas.height
          });
        } else {
          this.canvasH = poster.H;
          this.pixelRatio = DEFAULT_RATIO;
          canvas.width = poster.W * DEFAULT_RATIO;
          canvas.height = poster.H * DEFAULT_RATIO;
          ctx.setTransform(DEFAULT_RATIO, 0, 0, DEFAULT_RATIO, 0, 0);
          ctx.clearRect(0, 0, poster.W, poster.H);
          poster.drawPoster(ctx, model);
          this.setData({
            stage: 'ready',
            viewH: Math.round((this.data.viewW * poster.H) / poster.W),
            outW: canvas.width,
            outH: canvas.height
          });
        }
      } catch {
        this.setData({ stage: 'error', error: '图片绘制失败，请重新生成' });
      }
    });
  },

  async loadItemImages(canvas, days) {
    const tasks = [];
    for (let i = 0; i < days.length; i += 1) {
      const items = days[i].items || [];
      for (let j = 0; j < items.length; j += 1) {
        const it = items[j];
        const urls = Array.isArray(it.images) ? it.images.slice(0, 3) : [];
        if (!urls.length) continue;
        it.loadedImages = new Array(urls.length).fill(null);
        urls.forEach((u, k) => {
          if (tasks.length >= 24) return;
          const resolved = typeof api.resolveUrl === 'function' ? api.resolveUrl(u) : u;
          tasks.push(() => this.loadImage(canvas, resolved).then((img) => { it.loadedImages[k] = img; }));
        });
      }
    }
    const batchSize = 4;
    for (let i = 0; i < tasks.length; i += batchSize) {
      await Promise.all(tasks.slice(i, i + batchSize).map(fn => fn()));
    }
  },

  buildModel(trip, cover) {
    const days = (trip.days || []).map((d, i) => {
      const items = (d.items || []).map(x => ({
        time: x.time || '',
        name: x.name || '',
        category: x.category || '',
        duration: x.duration || '',
        note: x.note || '',
        images: Array.isArray(x.images) ? x.images : [],
        loadedImages: []
      }));
      const names = items.map(x => x.name).filter(Boolean);
      return {
        label: 'D' + (i + 1),
        dateText: dateText(d.date) || ('第' + (i + 1) + '天'),
        weather: d.weather || '',
        temp: d.temp || '',
        route: d.route || names.slice(0, 4).join(' → '),
        items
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
      owner: trip.owner || trip.author_name || '',
      code: this.data.code,
      days,
      qr: this.qr,
      cover
    };
  },

  loadImage(canvas, src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);

      const timer = setTimeout(() => resolve(null), 4000);
      const finish = value => { clearTimeout(timer); resolve(value); };
      const draw = (path) => {
        const img = canvas.createImage();
        img.onload = () => finish(img);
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
        const ratio = this.pixelRatio || DEFAULT_RATIO;
        const h = this.canvasH || poster.H;
        wx.canvasToTempFilePath({
          canvas,
          fileType: 'png',
          destWidth: Math.round(poster.W * ratio),
          destHeight: Math.round(h * ratio),
          success: r => resolve(r.tempFilePath),
          fail: () => reject(new Error('图片生成失败，请重试'))
        });
      });
    });
  },

  copyPrintLink() {
    if (!this.data.code) return;
    const base = api.HOST || api.BASE_URL || '';
    if (!base) {
      wx.showToast({ title: '请先配置后端域名', icon: 'none' });
      return;
    }
    const url = base.replace(/\/+$/, '') + '/s/' + this.data.code;
    wx.setClipboardData({
      data: url,
      success: () => wx.showToast({ title: '已复制，浏览器打开可存 PDF', icon: 'none' })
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
          content: '保存图片需要写入相册，去设置里打开「保存到相册」就可以了',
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
    if (this.data.code) {
      return {
        title: (trip.owner ? trip.owner + ' 的 ' : '') + (trip.title || '旅行计划'),
        path: '/subpages/share/share?code=' + this.data.code
      };
    }
    return {
      title: trip.title || '旅行攻略',
      path: '/subpages/guide-detail/guide-detail?id=' + this.data.guideId
    };
  }
});
