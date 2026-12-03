const mock = require('./mock.js');
const api = require('../../utils/api.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// 分摊方式：none 表示付款人自己承担，equal 表示在勾选的成员间均摊
const SPLIT_MODES = [
  { label: 'AA 均摊', type: 'equal' },
  { label: '我自己承担', type: 'none' }
];

Page({
  data: {
    tripId: null,
    catList: mock.catList,
    splitModes: SPLIT_MODES,
    splitIndex: 0,
    members: [],
    membersLoaded: false,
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
    this.loadMembers();
  },

  // 参与人来自后端（本人 ∪ 付过款的 ∪ 被分摊过的），离线才用示例数据
  async loadMembers() {
    try {
      const tid = await this.resolveTripId();
      if (!tid) throw new Error('暂无行程');
      const list = await api.trips.members(tid);
      const members = (list || []).map(m => ({
        id: m.id,
        name: m.nickname || ('成员' + m.id),
        me: !!m.is_me,
        selected: true
      }));
      this.setData({ tripId: tid, members, membersLoaded: true });
    } catch (err) {
      const members = mock.participants.map(p => ({
        id: p.id,
        name: p.name,
        me: p.id === 1,
        selected: true
      }));
      this.setData({ members, membersLoaded: false });
    }
  },

  onMoneyInput(e) { this.setData({ 'form.money': e.detail.value }); },
  onNameInput(e) { this.setData({ 'form.name': e.detail.value }); },
  onRemarkInput(e) { this.setData({ 'form.remark': e.detail.value }); },
  onCatChange(e) { this.setData({ catIndex: Number(e.detail.value) }); },
  onDateChange(e) { this.setData({ 'form.date': e.detail.value }); },
  onSplitChange(e) { this.setData({ splitIndex: Number(e.detail.value) }); },

  toggleSelect(e) {
    if (this.currentSplitType() === 'none') {
      wx.showToast({ title: '当前为「我自己承担」，无需选择分摊人', icon: 'none' });
      return;
    }
    const id = Number(e.currentTarget.dataset.id);
    const members = this.data.members.map(item =>
      item.id === id ? Object.assign({}, item, { selected: !item.selected }) : item
    );
    this.setData({ members });
  },

  currentSplitType() {
    const mode = SPLIT_MODES[this.data.splitIndex] || SPLIT_MODES[0];
    return mode.type;
  },

  async resolveTripId() {
    const { tid } = await resolveCurrentTrip(
      this.data.tripId,
      '当前行程',
      { skipListWhenKnown: true }
    );
    return tid;
  },

  async saveBill() {
    if (this.data.saving) return;
    const amount = Number(this.data.form.money);
    if (!amount || Number.isNaN(amount) || amount <= 0) {
      wx.showToast({ title: '请输入有效的消费金额', icon: 'none' });
      return;
    }

    const splitType = this.currentSplitType();
    let participantIds = [];
    if (splitType === 'equal') {
      participantIds = this.data.members.filter(m => m.selected).map(m => m.id);
      if (!participantIds.length) {
        wx.showToast({ title: '请至少选择一位分摊人', icon: 'none' });
        return;
      }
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
        spent_on: this.data.form.date || todayStr(),
        split_type: splitType,
        participant_ids: participantIds
      });
      wx.showToast({ title: '保存成功', icon: 'success', duration: 1000 });
      setTimeout(() => wx.navigateBack({ delta: 1 }), 1000);
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '提交失败，请重试', icon: 'none' });
      this.setData({ saving: false });
    }
  }
});
