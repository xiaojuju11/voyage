const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const { invalidateTripCaches } = require('../../utils/trip.js');
const { isoOf, offsetDay } = require('../../utils/date.js');
const { catKey } = require('../../utils/category.js');
const THEME = require('../../utils/theme.js');

Page({
  data: {
    guide: null,
    loading: true,
    error: '',
    liking: false,
    copying: false,
    copyStartDate: '',
    minDate: ''
  },

  onLoad(options) {
    this.guideId = (options && options.id) || '';
    this.setData({
      copyStartDate: isoOf(offsetDay(1)),
      minDate: isoOf(offsetDay(0))
    });
    this.loadGuide();
  },

  async loadGuide() {
    if (!this.guideId) {
      this.setData({ loading: false, error: '攻略参数缺失' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const guide = await api.guides.get(this.guideId);
      if (guide && guide.author_avatar) guide.author_avatar = api.resolveUrl(guide.author_avatar);
      if (guide && Array.isArray(guide.days)) {
        guide.days = guide.days.map(d => ({
          ...d,
          items: (d.items || []).map(it => ({
            ...it,
            catKey: catKey(it.category),
            images: Array.isArray(it.images) ? it.images.map(u => api.resolveUrl(u)).filter(Boolean) : []
          }))
        }));
      }
      this.setData({ guide, loading: false });
      if (guide && guide.title) wx.setNavigationBarTitle({ title: guide.title.slice(0, 14) });
    } catch (err) {
      this.setData({ loading: false, error: (err && err.message) || '攻略读取失败' });
    }
  },

  async onToggleLike() {
    if (this.data.liking || !this.data.guide) return;
    try {
      if (!auth.getToken()) await auth.login();
      this.setData({ liking: true });
      const res = await api.guides.like(this.data.guide.id);
      this.setData({
        'guide.liked_by_me': !!res.liked,
        'guide.like_count': Number(res.like_count || 0),
        liking: false
      });
    } catch (err) {
      this.setData({ liking: false });
      wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' });
    }
  },

  onPickStartDate(e) {
    this.setData({ copyStartDate: e.detail.value });
  },

  exportLongImage() {
    if (!this.guideId) return;
    wx.navigateTo({
      url: '/subpages/share-poster/share-poster?guideId=' + encodeURIComponent(this.guideId) + '&mode=long'
    });
  },

  previewImages(e) {
    const urls = e.currentTarget.dataset.urls || [];
    const cur = e.currentTarget.dataset.cur || '';
    if (urls.length) wx.previewImage({ urls, current: cur || urls[0] });
  },

  async onCopyGuide() {
    if (this.data.copying || !this.data.guide) return;
    const guide = this.data.guide;
    wx.showModal({
      title: '复制为我的行程',
      content: '将把「' + guide.title + '」的 ' + guide.day_count + ' 天（' + guide.item_count + ' 项安排）复制到你的行程，出发日期为 ' + this.data.copyStartDate + '。',
      confirmText: '立即复制',
      confirmColor: THEME.BRAND,
      success: async (m) => {
        if (!m.confirm || this.data.copying) return;
        try {
          if (!auth.getToken()) await auth.login();
          this.setData({ copying: true });
          const trip = await api.guides.copy(guide.id, { start_date: this.data.copyStartDate });
          invalidateTripCaches(trip.id);
          const app = getApp();
          if (app && app.globalData) app.globalData.currentTripId = String(trip.id);
          this.setData({
            'guide.copy_count': Number(guide.copy_count || 0) + 1,
            copying: false
          });
          wx.showToast({ title: '已复制为你的行程', icon: 'success' });
          setTimeout(() => {
            wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + trip.id });
          }, 700);
        } catch (err) {
          this.setData({ copying: false });
          wx.showToast({ title: (err && err.message) || '复制失败，请重试', icon: 'none' });
        }
      }
    });
  }
});
