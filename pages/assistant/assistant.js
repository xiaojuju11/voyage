const mock = require('./mock.js');
const api = require('../../utils/api.js');

const SUGGEST_ICONS = ['🌦️', '⏱️', '⚡', '💡'];

Page({
  data: {
    tripId: null,
    tripTitle: '贵阳 · 山城慢游',
    suggestList: mock.suggestList.map((item, idx) => ({
      ...item,
      icon: SUGGEST_ICONS[idx % SUGGEST_ICONS.length]
    })),
    messages: [],
    inputText: '',
    sending: false,
    offline: false
  },

  onShow() {
    this.initAssistant();
  },

  async initAssistant() {
    try {
      const app = getApp();
      let tid = app && app.globalData ? app.globalData.currentTripId : null;
      let title = this.data.tripTitle;
      const trips = await api.trips.list();
      if (Array.isArray(trips) && trips.length) {
        const target = (tid && trips.find(t => String(t.id) === String(tid))) || trips[0];
        tid = target.id;
        title = target.title || target.city || title;
        if (app && app.globalData) app.globalData.currentTripId = tid;
      }

      const history = await api.assistant.messages();
      const messages = (Array.isArray(history) ? history : []).map((m, i) => ({
        id: i + 1,
        role: m.role,
        content: m.content
      }));

      this.setData({ tripId: tid, tripTitle: title, messages, offline: false });
    } catch (err) {
      this.setData({ offline: true });
    }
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
