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

// 金额按「分」比较，避免 0.1 + 0.2 的浮点误差
function toCents(v) {
  return Math.round(Number(v || 0) * 100);
}
function fromCents(c) {
  return Math.round(c) / 100;
}
function money(v) {
  return fromCents(toCents(v)).toFixed(2);
}

// 分摊方式：与后端 settlement-calc 的 SPLIT_TYPES 对应
const SPLIT_MODES = [
  { label: 'AA 均摊', type: 'equal', hint: '所选成员均摊' },
  { label: '按份额', type: 'by_share', hint: '按份额比例分配' },
  { label: '自定义金额', type: 'by_custom', hint: '手动填每人金额' },
  { label: '我自己承担', type: 'none', hint: '由我独自承担' }
];

Page({
  data: {
    tripId: null,
    catList: mock.catList,
    splitModes: SPLIT_MODES,
    splitIndex: 0,
    splitType: 'equal',
    splitHint: SPLIT_MODES[0].hint,
    members: [],
    picked: [],          // 已勾选成员（按份额/自定义时逐行编辑）
    shareTotal: 0,       // 份额合计
    perShare: '0.00',    // 每份金额（总额 ÷ 总份额）
    customTotal: '0.00', // 自定义金额合计
    customOk: false,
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
        selected: true,
        share: 1,
        amount: ''
      }));
      this.setData({ tripId: tid, members, membersLoaded: true }, () => this.recalc());
    } catch (err) {
      const members = mock.participants.map(p => ({
        id: p.id,
        name: p.name,
        me: p.id === 1,
        selected: true,
        share: 1,
        amount: ''
      }));
      this.setData({ members, membersLoaded: false }, () => this.recalc());
    }
  },

  onMoneyInput(e) {
    // 只重算合计与差额，不覆盖用户已手填的金额（要重分可点「按人数平分」）
    this.setData({ 'form.money': e.detail.value }, () => this.recalc());
  },
  onNameInput(e) { this.setData({ 'form.name': e.detail.value }); },
  onRemarkInput(e) { this.setData({ 'form.remark': e.detail.value }); },
  onCatChange(e) { this.setData({ catIndex: Number(e.detail.value) }); },
  onDateChange(e) { this.setData({ 'form.date': e.detail.value }); },

  onSplitChange(e) {
    const idx = Number(e.detail.value);
    const mode = SPLIT_MODES[idx] || SPLIT_MODES[0];
    this.setData({ splitIndex: idx, splitType: mode.type, splitHint: mode.hint }, () => {
      if (mode.type === 'by_custom') this.fillEven(true);
      else this.recalc();
    });
  },

  toggleSelect(e) {
    if (this.data.splitType === 'none') {
      wx.showToast({ title: '当前为「我自己承担」，无需选择分摊人', icon: 'none' });
      return;
    }
    const id = Number(e.currentTarget.dataset.id);
    const members = this.data.members.map(item =>
      item.id === id ? Object.assign({}, item, { selected: !item.selected }) : item
    );
    this.setData({ members }, () => this.recalc());
  },

  // 份额加减：最低 1 份，最高 99 份
  stepShare(e) {
    const id = Number(e.currentTarget.dataset.id);
    const delta = Number(e.currentTarget.dataset.delta) || 0;
    const members = this.data.members.map(item => {
      if (item.id !== id) return item;
      const next = Math.min(99, Math.max(1, Number(item.share || 1) + delta));
      return Object.assign({}, item, { share: next });
    });
    this.setData({ members }, () => this.recalc());
  },

  onAmountInput(e) {
    const id = Number(e.currentTarget.dataset.id);
    const value = e.detail.value;
    const members = this.data.members.map(item =>
      item.id === id ? Object.assign({}, item, { amount: value }) : item
    );
    this.setData({ members }, () => this.recalc());
  },

  // 把当前金额平摊给已勾选成员（自定义模式下的快捷填充；silent=true 时不提示）
  fillEven(silent) {
    const total = toCents(this.data.form.money);
    const picked = this.data.members.filter(m => m.selected);
    if (!total || !picked.length) {
      this.recalc();
      return;
    }
    const base = Math.floor(total / picked.length);
    let left = total - base * picked.length;
    const members = this.data.members.map(item => {
      if (!item.selected) return item;
      const extra = left > 0 ? 1 : 0;
      if (left > 0) left -= 1;
      return Object.assign({}, item, { amount: money(fromCents(base + extra)) });
    });
    this.setData({ members }, () => {
      this.recalc();
      if (!silent) wx.showToast({ title: '已按人数平分', icon: 'none' });
    });
  },

  // 重新计算勾选成员、份额合计、自定义金额合计与差额
  recalc() {
    const picked = this.data.members.filter(m => m.selected);
    const shareTotal = picked.reduce((s, m) => s + (Number(m.share) || 0), 0);
    const customCents = picked.reduce((s, m) => s + toCents(m.amount), 0);
    const totalCents = toCents(this.data.form.money);
    const perShare = shareTotal > 0 ? money(fromCents(totalCents / shareTotal)) : '0.00';
    this.setData({
      picked,
      shareTotal,
      perShare,
      customTotal: money(fromCents(customCents)),
      customOk: totalCents > 0 && customCents === totalCents
    });
  },

  // 按钮点击统一入口：需要提示，不用事件对象参与判断
  onFillEven() {
    this.fillEven(false);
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
    let participants = [];
    if (splitType !== 'none') {
      const picked = this.data.members.filter(m => m.selected);
      if (!picked.length) {
        wx.showToast({ title: '请至少选择一位分摊人', icon: 'none' });
        return;
      }
      if (splitType === 'by_share') {
        participants = picked.map(m => ({ user_id: m.id, share: Number(m.share) || 1 }));
      } else if (splitType === 'by_custom') {
        const list = picked.map(m => ({ user_id: m.id, amount: Number(m.amount) }));
        if (list.some(x => !(x.amount > 0))) {
          wx.showToast({ title: '请为每位成员填写金额', icon: 'none' });
          return;
        }
        const sum = list.reduce((s, x) => s + toCents(x.amount), 0);
        if (sum !== toCents(amount)) {
          wx.showToast({
            title: `合计 ¥${money(fromCents(sum))} 与金额 ¥${money(amount)} 不一致`,
            icon: 'none'
          });
          return;
        }
        participants = list;
      } else {
        participants = picked.map(m => ({ user_id: m.id, share: 1 }));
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
        participants
      });
      wx.showToast({ title: '保存成功', icon: 'success', duration: 1000 });
      setTimeout(() => wx.navigateBack({ delta: 1 }), 1000);
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '提交失败，请重试', icon: 'none' });
      this.setData({ saving: false });
    }
  }
});
