const mock = require('./mock.js');
const api = require('../../utils/api.js');

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

Page({
  data: {
    tripId: null,
    catList: mock.catList,
    payerList: mock.payerList,
    participants: mock.participants,
    catIndex: 0,
    payerIndex: 0,
    saving: false,
    form: {
      money: '',
      name: '',
      date: todayStr(),
      remark: ''
    }
  },

  onLoad(options) {
    if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onMoneyInput(e) { this.setData({ 'form.money': e.detail.value }); },
  onNameInput(e) { this.setData({ 'form.name': e.detail.value }); },
  onRemarkInput(e) { this.setData({ 'form.remark': e.detail.value }); },
  onCatChange(e) { this.setData({ catIndex: Number(e.detail.value) }); },
  onPayerChange(e) { this.setData({ payerIndex: Number(e.detail.value) }); },
  onDateChange(e) { this.setData({ 'form.date': e.detail.value }); },

  toggleSelect(e) {
    const id = Number(e.currentTarget.dataset.id);
    const arr = this.data.participants.map(item =>
      item.id === id ? { ...item, selected: !item.selected } : item
    );
    this.setData({ participants: arr });
  },

  async resolveTripId() {
    if (this.data.tripId) return this.data.tripId;
    const app = getApp();
    let tid = app && app.globalData ? app.globalData.currentTripId : null;
    if (tid) return tid;
    const trips = await api.trips.list();
    if (Array.isArray(trips) && trips.length) {
      tid = trips[0].id;
      if (app && app.globalData) app.globalData.currentTripId = tid;
    }
    return tid;
  },

  async saveBill() {
    if (this.data.saving) return;
    const amount = Number(this.data.form.money);
    if (!amount || Number.isNaN(amount) || amount <= 0) {
      wx.showToast({ title: '请输入有效的消费金额', icon: 'none' });
      return;
    }

    const category = this.data.catList[this.data.catIndex] || '其他';
    const name = (this.data.form.name || '').trim();
    const remark = (this.data.form.remark || '').trim();
    const note = name && remark ? `${name}（${remark}）` : (name || remark || category);

    this.setData({ saving: true });
    try {
      const tid = await this.resolveTripId();
      if (!tid) throw new Error('未找到可用行程');
      await api.finance.addExpense(tid, {
        category,
        amount,
        note,
        spent_on: this.data.form.date || todayStr()
      });
      wx.showToast({ title: '保存成功', icon: 'success', duration: 1000 });
      setTimeout(() => wx.navigateBack({ delta: 1 }), 1000);
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '提交失败，请重试', icon: 'none' });
      this.setData({ saving: false });
    }
  }
});
