// AI 排行程 —— 借鉴开源 travel-road-sage 的「生成攻略」流程：
// 填偏好 → 生成结构化草稿 → 预览确认 → 一键导入时间轴。
// 与聊天助手的区别：这里输出可直接落库的 { 日期, 时间, 地点 } 结构，而不是一段文字。
const api = require('../../utils/api.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

const PRESET_TEXTS = ['少走路', '亲子', '美食优先', '文艺打卡', '想看夜景'];

Page({
  data: {
    tripId: null,
    city: '',
    range: '',
    preferences: '',
    presets: [],
    loading: false,
    applying: false,
    generated: false,
    plan: [],
    dayCount: 0,
    itemCount: 0,
    source: '',
    error: ''
  },

  onLoad(options) {
    const tripId = (options && options.tripId) || '';
    this.setData({
      tripId,
      presets: PRESET_TEXTS.map(text => ({ text, on: false }))
    });
    this.loadTrip(tripId);
  },

  async loadTrip(tripId) {
    try {
      const { tid } = await resolveCurrentTrip(tripId, '当前行程');
      if (!tid) throw new Error('还没有行程，先新建一个再来排');
      const trip = await api.trips.get(tid);
      this.setData({
        tripId: String(tid),
        city: trip.city || '',
        range: (trip.start_date || '') + ' 至 ' + (trip.end_date || '')
      });
    } catch (err) {
      this.setData({ error: (err && err.message) || '读取行程失败，请检查后端是否启动' });
    }
  },

  onPref(e) {
    this.setData({ preferences: e.detail.value });
  },

  // 点标签把偏好拼进输入框，再点一次取消
  pickPreset(e) {
    const text = e.currentTarget.dataset.text;
    const presets = this.data.presets.map(p => (p.text === text ? { text: p.text, on: !p.on } : p));
    const picked = presets.filter(p => p.on).map(p => p.text);
    this.setData({ presets, preferences: picked.join('；') });
  },

  generate() {
    if (this.data.loading) return;
    if (!this.data.tripId) {
      wx.showToast({ title: '没有可用行程', icon: 'none' });
      return;
    }

    this.setData({ loading: true, error: '', generated: false });
    api.planner.generate(this.data.tripId, (this.data.preferences || '').trim())
      .then((res) => {
        const plan = (res && res.days) || [];
        const itemCount = plan.reduce((s, d) => s + ((d.items || []).length), 0);
        this.setData({
          plan,
          dayCount: plan.length,
          itemCount,
          source: (res && res.source) || '',
          generated: true,
          loading: false
        });
        if (!itemCount) {
          wx.showToast({ title: '没生成出安排，换个偏好再试', icon: 'none' });
        }
      })
      .catch((err) => {
        this.setData({
          loading: false,
          error: (err && err.message) || '生成失败，请稍后重试'
        });
      });
  },

  apply() {
    if (this.data.applying) return;
    if (!this.data.itemCount) {
      wx.showToast({ title: '还没有可导入的安排', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '导入到行程',
      content: '将把 ' + this.data.itemCount + ' 个安排写入行程时间轴，导入后仍可手动增删。',
      confirmText: '导入',
      confirmColor: '#385737',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ applying: true });
        api.planner.apply(this.data.tripId, this.data.plan)
          .then((r) => {
            wx.showToast({ title: '已导入 ' + ((r && r.created) || 0) + ' 个安排', icon: 'success' });
            setTimeout(() => {
              const pages = getCurrentPages();
              if (pages.length > 1) {
                wx.navigateBack({ delta: 1 });
              } else {
                wx.redirectTo({ url: '/pages/trip-detail/trip-detail?tripId=' + this.data.tripId });
              }
            }, 900);
          })
          .catch((err) => {
            this.setData({ applying: false });
            wx.showToast({ title: (err && err.message) || '导入失败，请重试', icon: 'none' });
          });
      }
    });
  },

  reset() {
    this.setData({ plan: [], generated: false, dayCount: 0, itemCount: 0, source: '' });
  }
});
