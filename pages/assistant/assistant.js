const mock = require('./mock.js');
const api = require('../../utils/api.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

const SUGGEST_ICONS = ['🌦️', '⏱️', '🍜', '💡'];

function withIcons(list) {
  return (list || []).map((item, idx) => ({
    ...item,
    icon: SUGGEST_ICONS[idx % SUGGEST_ICONS.length]
  }));
}

Page({
  data: {
    tripId: null,
    tripTitle: '自由旅行咨询',
    trips: [],
    tripIndex: 0,
    suggestList: withIcons(mock.buildSuggestions(null)),
    messages: [],
    inputText: '',
    sending: false,
    offline: false
  },

  onLoad(options) {
    if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onShow() {
    this.initAssistant();
  },

  async initAssistant() {
    try {
      const [{ tid, title }, tripList] = await Promise.all([
        resolveCurrentTrip(this.data.tripId, '自由旅行咨询'),
        api.trips.list().catch(() => [])
      ]);

      const trips = Array.isArray(tripList) ? tripList : [];
      const tripIndex = tid ? Math.max(0, trips.findIndex(t => String(t.id) === String(tid))) : 0;
      const activeTrip = tid ? trips.find(t => String(t.id) === String(tid)) || null : null;
      const history = await api.assistant.messages(tid || undefined);
      const messages = (Array.isArray(history) ? history : []).map((m, i) => ({
        id: i + 1,
        role: m.role,
        content: m.content
      }));

      this.setData({
        tripId: tid || null,
        tripTitle: activeTrip ? (activeTrip.title || activeTrip.city || title) : '自由旅行咨询',
        trips,
        tripIndex,
        suggestList: withIcons(mock.buildSuggestions(activeTrip)),
        messages,
        offline: false
      });
    } catch (err) {
      this.setData({ offline: true });
    }
  },

  onTripChange(e) {
    const idx = Number(e.detail.value);
    const t = this.data.trips[idx];
    if (!t) return;
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = t.id;
    this.setData({
      tripId: t.id,
      tripTitle: t.title || t.city || '当前行程',
      tripIndex: idx,
      suggestList: withIcons(mock.buildSuggestions(t))
    });
    this.initAssistant();
  },

  clearChat() {
    if (this.data.offline || !this.data.messages.length) return;
    wx.showModal({
      title: '清空对话记录',
      content: '确定清空当前行程的助手对话记录吗？',
      confirmColor: '#c0392b',
      success: (res) => {
        if (!res.confirm) return;
        api.assistant.clear(this.data.tripId)
          .then(() => {
            this.setData({ messages: [] });
            wx.showToast({ title: '已清空', icon: 'success' });
          })
          .catch(err => wx.showToast({ title: (err && err.message) || '清空失败', icon: 'none' }));
      }
    });
  },

  retry() {
    this.setData({ offline: false });
    this.initAssistant();
  },

  onInputChange(e) {
    this.setData({ inputText: e.detail.value });
  },

  onTapSuggest(e) {
    const text = e.currentTarget.dataset.text;
    if (!text || this.data.sending) return;
    this.askQuestion(text);
  },

  onSend() {
    const q = (this.data.inputText || '').trim();
    if (!q || this.data.sending) return;
    this.setData({ inputText: '' });
    this.askQuestion(q);
  },

  async askQuestion(question) {
    const userMsg = { id: Date.now(), role: 'user', content: question };
    this.setData({
      messages: [...this.data.messages, userMsg],
      sending: true
    });

    try {
      const res = await api.assistant.chat(question, this.data.tripId);
      const reply = (res && res.answer) || '我收到你的问题啦，请稍后再试。';
      const botMsg = { id: Date.now() + 1, role: 'assistant', content: reply };
      this.setData({
        messages: [...this.data.messages, botMsg],
        sending: false,
        offline: false
      });
    } catch (err) {
      const fallbackMsg = {
        id: Date.now() + 1,
        role: 'assistant',
        content: '当前离线或后端未启动，暂无法连接助手服务；请启动本地后端后再试。'
      };
      this.setData({
        messages: [...this.data.messages, fallbackMsg],
        sending: false,
        offline: true
      });
    }
  }
});
