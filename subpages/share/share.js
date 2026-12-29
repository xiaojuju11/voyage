// 只读分享页 —— 朋友点开转发卡片后看到的内容
// 数据来自 GET /api/share/:code（免登录、脱敏），页面本身没有任何写操作：
// 不显示账目金额、备忘、清单，也不给条目 id，纯展示。
const api = require('../../utils/api.js');
const { dateText } = require('../../utils/date.js');
const { catKey } = require('../../utils/category.js');
const { parseShareCode } = require('../../utils/share-code.js');
const { invalidateTripCaches } = require('../../utils/trip.js');
const THEME = require('../../utils/theme.js');

Page({
  data: {
    loading: true,
    copying: false,
    error: '',
    code: '',
    trip: null,
    days: [],
    range: '',
    totalItems: 0
  },

  onLoad(options) {
    const rawCode = String((options && options.code) || '').trim();
    const code = parseShareCode(rawCode) || rawCode.toLowerCase();
    this.setData({ code });
    if (!code) {
      this.setData({ loading: false, error: '分享链接不完整' });
      return;
    }
    this.load(code);
  },

  load(code) {
    this.setData({ loading: true, error: '' });
    api.share
      .get(code)
      .then((trip) => {
        const start = dateText(trip.start_date);
        const end = dateText(trip.end_date);
        const range = start && end
          ? (start === end ? start : start + ' — ' + end)
          : '';

        const days = (trip.days || []).map((d, i) => {
          const dText = dateText(d.date) || '第' + (i + 1) + '天';
          return {
            key: d.date || 'd' + (i + 1),
            label: 'D' + (i + 1),
            dateText: dText,
            weather: d.weather || '',
            temp: d.temp || '',
            route: d.route || '',
            // 脱敏响应里没有 id，这里补一个稳定 key 给 wx:for 用
            items: (d.items || []).map((p, k) => ({
              ...p,
              k,
              catKey: catKey(p.category),
              images: Array.isArray(p.images) ? p.images.map(u => api.resolveUrl(u)).filter(Boolean) : []
            }))
          };
        });

        this.setData({
          loading: false,
          trip,
          days,
          range,
          totalItems: trip.item_count || 0
        });
        wx.setNavigationBarTitle({ title: trip.title || '旅行计划' });
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: err.message || '分享不存在或已关闭'
        });
      });
  },

  retry() {
    api.clearCache();
    if (this.data.code) this.load(this.data.code);
  },

  goHome() {
    wx.reLaunch({ url: '/pages/index/index' });
  },

  copyToMyTrips() {
    if (this.data.copying || !this.data.code || !this.data.trip) return;
    wx.showModal({
      title: '保存行程',
      content: '将「' + (this.data.trip.title || '这份行程') + '」复制为你的新行程（含全部每日安排，不含对方私人账目与备注）。',
      confirmText: '确认保存',
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm || this.data.copying) return;
        this.setData({ copying: true });
        api.share.copy(this.data.code)
          .then((newTrip) => {
            if (!newTrip || newTrip.id == null) throw new Error('保存失败，请重试');
            invalidateTripCaches(newTrip.id);
            const app = getApp();
            if (app && app.globalData) app.globalData.currentTripId = String(newTrip.id);
            wx.showToast({ title: '已保存到行程', icon: 'success' });
            setTimeout(() => {
              wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(newTrip.id) });
            }, 800);
          })
          .catch((err) => {
            this.setData({ copying: false });
            wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' });
          });
      }
    });
  },

  // 访客也能生成海报 / 导出长图：数据全走免登录的只读接口，不要求登录
  makePoster() {
    if (!this.data.code) return;
    wx.navigateTo({ url: '/subpages/share-poster/share-poster?code=' + this.data.code });
  },

  makeLongImage() {
    if (!this.data.code) return;
    wx.navigateTo({ url: '/subpages/share-poster/share-poster?code=' + this.data.code + '&mode=long' });
  },

  previewImages(e) {
    const urls = e.currentTarget.dataset.urls || [];
    const cur = e.currentTarget.dataset.cur || '';
    if (urls.length) wx.previewImage({ urls, current: cur || urls[0] });
  },

  // 让朋友也能把这份计划继续转出去
  onShareAppMessage() {
    const trip = this.data.trip;
    return {
      title: trip ? (trip.owner + ' 的 ' + trip.title) : '一份旅行计划',
      path: '/subpages/share/share?code=' + this.data.code
    };
  }
});
