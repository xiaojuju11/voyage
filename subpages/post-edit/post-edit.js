const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const { imageToDataUrl } = require('../../utils/image.js');

const HOT_CITIES = ['成都', '贵阳', '杭州', '北京', '上海', '西安', '厦门', '重庆'];
const MAX_IMAGES = 6;

Page({
  data: {
    images: [], // { raw, url }
    title: '',
    content: '',
    city: '',
    tagsText: '',
    hotCities: HOT_CITIES,
    trips: [],
    tripLabels: ['不关联行程'],
    tripIndex: 0,
    uploading: false,
    submitting: false
  },

  onLoad(options = {}) {
    if (options.city) this.setData({ city: decodeURIComponent(options.city) });
    this.loadMyTrips(options.tripId ? String(options.tripId) : '');
  },

  async loadMyTrips(preselectId) {
    try {
      if (!auth.getToken()) await auth.login();
      const list = await api.trips.list();
      const trips = Array.isArray(list) ? list : [];
      const tripLabels = ['不关联行程'].concat(trips.map(t => (t.title || t.city || '未命名行程')));
      let tripIndex = 0;
      if (preselectId) {
        const idx = trips.findIndex(t => String(t.id) === preselectId);
        if (idx >= 0) tripIndex = idx + 1;
      }
      this.setData({ trips, tripLabels, tripIndex });
    } catch (_) {}
  },

  async chooseImages() {
    if (this.data.uploading || this.data.submitting) return;
    const remain = MAX_IMAGES - this.data.images.length;
    if (remain <= 0) {
      wx.showToast({ title: '最多上传 6 张图片', icon: 'none' });
      return;
    }
    try {
      const res = await new Promise((resolve, reject) => {
        wx.chooseMedia({
          count: remain,
          mediaType: ['image'],
          sourceType: ['album', 'camera'],
          sizeType: ['compressed'],
          success: resolve,
          fail: reject
        });
      });
      const files = (res && res.tempFiles) || [];
      if (!files.length) return;
      if (!auth.getToken()) await auth.login();
      this.setData({ uploading: true });
      const next = this.data.images.slice();
      for (let i = 0; i < files.length; i += 1) {
        const tempPath = files[i].tempFilePath;
        if (!tempPath) continue;
        const dataUrl = await imageToDataUrl(tempPath);
        const uploaded = await api.uploads.image(dataUrl);
        if (uploaded && uploaded.url) {
          next.push({ raw: uploaded.url, url: api.resolveUrl(uploaded.url) });
        }
      }
      this.setData({ images: next.slice(0, MAX_IMAGES), uploading: false });
    } catch (err) {
      this.setData({ uploading: false });
      const msg = String((err && (err.message || err.errMsg)) || '');
      if (msg.indexOf('cancel') >= 0) return;
      wx.showToast({ title: msg || '图片上传失败', icon: 'none' });
    }
  },

  removeImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = this.data.images.slice();
    list.splice(idx, 1);
    this.setData({ images: list });
  },

  previewImage(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const urls = this.data.images.map(x => x.url).filter(Boolean);
    if (urls.length) wx.previewImage({ urls, current: urls[idx] || urls[0] });
  },

  onInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ [key]: e.detail.value });
  },

  pickCity(e) {
    const city = e.currentTarget.dataset.city || '';
    this.setData({ city: this.data.city === city ? '' : city });
  },

  onPickTrip(e) {
    this.setData({ tripIndex: Number(e.detail.value) || 0 });
  },

  async submit() {
    if (this.data.submitting || this.data.uploading) return;
    const title = this.data.title.trim();
    const content = this.data.content.trim();
    const images = this.data.images.map(x => x.raw).filter(Boolean);
    if (!title) {
      wx.showToast({ title: '请填写标题', icon: 'none' });
      return;
    }
    if (!content && !images.length) {
      wx.showToast({ title: '请写点攻略内容或上传图片', icon: 'none' });
      return;
    }
    const tripObj = this.data.tripIndex > 0 ? this.data.trips[this.data.tripIndex - 1] : null;
    this.setData({ submitting: true });
    try {
      if (!auth.getToken()) await auth.login();
      const post = await api.posts.create({
        title,
        content,
        city: this.data.city.trim(),
        tags: this.data.tagsText,
        images,
        trip_id: tripObj ? tripObj.id : null
      });
      const app = getApp();
      if (app && app.globalData) app.globalData.postsDirty = true;
      wx.showToast({ title: '发布成功', icon: 'success' });
      setTimeout(() => {
        wx.redirectTo({ url: '/subpages/post-detail/post-detail?id=' + encodeURIComponent(post.id) });
      }, 500);
    } catch (err) {
      this.setData({ submitting: false });
      wx.showToast({ title: (err && err.message) || '发布失败，请重试', icon: 'none' });
    }
  }
});
