const mock = require('./mock.js');
const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const { resolveCurrentTrip, invalidateTripCaches } = require('../../utils/trip.js');
const { todayStr } = require('../../utils/date.js');
const THEME = require('../../utils/theme.js');

const MEMBERS_CACHE_PREFIX = 'voyage.members.cache.';

function readMembersCache(tid) {
  if (!tid) return null;
  try {
    const raw = wx.getStorageSync(MEMBERS_CACHE_PREFIX + tid);
    return Array.isArray(raw) && raw.length ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeMembersCache(tid, list) {
  if (!tid || !Array.isArray(list)) return;
  try {
    wx.setStorageSync(MEMBERS_CACHE_PREFIX + tid, list);
  } catch (e) {}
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
    catIndex: 0,
    splitModes: SPLIT_MODES,
    splitIndex: 0,
    splitType: 'equal',
    splitHint: SPLIT_MODES[0].hint,
    members: [],
    payerIndex: 0,
    picked: [],          // 已勾选成员（按份额/自定义时逐行编辑）
    shareTotal: 0,       // 份额合计
    perShare: '0.00',    // 每份金额（总额 ÷ 总份额）
    customTotal: '0.00', // 自定义金额合计
    customOk: false,
    membersLoaded: false,
    memberPrompt: false,
    memberName: '',
    addingMember: false,
    saving: false,
    expenseId: null,     // 编辑模式：正在修改的账目 id
    isEdit: false,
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
    if (options && options.expenseId) {
      this.setData({ expenseId: options.expenseId, isEdit: true });
    }
    this.loadMembers();
  },

  // 编辑模式：成员加载完后再回填账目详情（分摊人必须先在 members 里）
  async loadExpenseForEdit(expenseId) {
    try {
      const e = await api.finance.getExpense(expenseId);
      const parts = e.participants || [];
      // 名称/备注回填：note 存的是「名称（备注）」格式
      const note = e.note || '';
      const m = /^(.*?)（(.*)）$/.exec(note);
      const name = m ? m[1] : note;
      const remark = m ? m[2] : '';
      // 匹配分摊方式（后端推断只给 equal / none；其它档靠 participants 细节还原）
      let splitIndex = SPLIT_MODES.findIndex(x => x.type === e.split_type);
      if (splitIndex < 0) splitIndex = 0;
      const mode = SPLIT_MODES[splitIndex];
      const partById = {};
      parts.forEach(p => { partById[String(p.user_id)] = p; });
      const members = this.data.members.map(item => {
        const p = partById[String(item.id)];
        return Object.assign({}, item, {
          selected: !!p,
          share: p && p.share ? Math.max(1, Math.round(Number(p.share))) : 1,
          amount: p && p.amount ? money(p.amount) : ''
        });
      });
      const payerIdx = Math.max(0, members.findIndex(m => String(m.id) === String(e.payer_id)));
      const catIndex = Math.max(0, this.data.catList.indexOf(e.category));
      this.setData(Object.assign({
        form: {
          money: money(e.amount),
          name,
          date: e.spent_on || todayStr(),
          remark
        },
        catIndex,
        payerIndex: payerIdx,
        splitIndex,
        splitType: mode.type,
        splitHint: mode.hint,
        members
      }, this.calcPatch(members, money(e.amount))));
    } catch (err) {
      wx.showToast({ title: '加载账目详情失败', icon: 'none' });
    }
  },

  // 参与人来自后端（本人 ∪ 付过款的 ∪ 被分摊过的），离线仅用缓存或本人兜底
  async loadMembers() {
    try {
      const tid = await this.resolveTripId();
      if (!tid) {
        this.setData(Object.assign({
          tripId: null,
          members: [],
          payerIndex: 0,
          membersLoaded: false
        }, this.calcPatch([], this.data.form.money)));
        return;
      }
      const list = await api.trips.members(tid);
      const members = (list || []).map(m => ({
        id: m.id,
        name: m.nickname || ('成员' + m.id),
        me: !!m.is_me,
        selected: true,
        share: 1,
        amount: ''
      }));
      writeMembersCache(tid, members);
      const payerIdx = Math.max(0, members.findIndex(m => m.me));
      if (this.data.expenseId) {
        this.setData({ tripId: tid, members, payerIndex: payerIdx, membersLoaded: true }, () => {
          this.loadExpenseForEdit(this.data.expenseId);
        });
      } else {
        this.setData(Object.assign(
          { tripId: tid, members, payerIndex: payerIdx, membersLoaded: true },
          this.calcPatch(members, this.data.form.money)
        ));
      }
    } catch (err) {
      const app = getApp();
      const tid = this.data.tripId || (app && app.globalData && app.globalData.currentTripId);
      const cached = readMembersCache(tid);
      const me = auth.getUser();
      const selfName = (me && me.nickname) || '我';
      const members = cached || [{ id: (me && me.id) || 1, name: selfName, me: true, selected: true, share: 1, amount: '' }];
      this.setData(Object.assign(
        { members, payerIndex: 0, membersLoaded: false },
        this.calcPatch(members, this.data.form.money)
      ));
    }
  },

  onMoneyInput(e) {
    // 只重算合计与差额，不覆盖用户已手填的金额（要重分可点「按人数平分」）
    const val = e.detail.value;
    this.setData(Object.assign(
      { 'form.money': val },
      this.calcPatch(this.data.members, val)
    ));
  },
  onNameInput(e) { this.setData({ 'form.name': e.detail.value }); },
  onRemarkInput(e) { this.setData({ 'form.remark': e.detail.value }); },
  onCatChange(e) { this.setData({ catIndex: Number(e.detail.value) }); },
  onPayerChange(e) { this.setData({ payerIndex: Number(e.detail.value) }); },
  onDateChange(e) { this.setData({ 'form.date': e.detail.value }); },

  openAddMember() {
    if (!this.data.membersLoaded || !this.data.tripId) {
      wx.showToast({ title: '连接后端后可添加旅伴', icon: 'none' });
      return;
    }
    this.setData({ memberPrompt: true, memberName: '' });
  },
  closeAddMember() {
    if (!this.data.addingMember) this.setData({ memberPrompt: false });
  },
  onMemberName(e) { this.setData({ memberName: e.detail.value }); },
  async submitAddMember() {
    if (this.data.addingMember) return;
    const nickname = (this.data.memberName || '').trim();
    if (!nickname) {
      wx.showToast({ title: '先写一下旅伴昵称', icon: 'none' });
      return;
    }
    this.setData({ addingMember: true });
    try {
      const res = await api.trips.addMember(this.data.tripId, nickname);
      const selectedMap = {};
      this.data.members.forEach(m => { selectedMap[String(m.id)] = m; });
      const newId = res && res.member && res.member.id;
      const members = ((res && res.members) || []).map(m => {
        const prev = selectedMap[String(m.id)];
        return {
          id: m.id,
          name: m.nickname || ('成员' + m.id),
          me: !!m.is_me,
          selected: prev ? prev.selected : (m.id === newId || true),
          share: prev ? prev.share : 1,
          amount: prev ? prev.amount : ''
        };
      });
      this.setData(Object.assign(
        { members, memberPrompt: false, addingMember: false },
        this.calcPatch(members, this.data.form.money)
      ));
      writeMembersCache(this.data.tripId, members);
      wx.showToast({ title: '已添加「' + nickname + '」', icon: 'success' });
    } catch (err) {
      this.setData({ addingMember: false });
      wx.showToast({ title: (err && err.message) || '添加失败', icon: 'none' });
    }
  },
  noop() {},

  onSplitChange(e) {
    const idx = Number(e.detail.value);
    const mode = SPLIT_MODES[idx] || SPLIT_MODES[0];
    let members = this.data.members;
    if (mode.type !== 'none' && members.length && !members.some(m => m.selected)) {
      members = members.map(m => Object.assign({}, m, { selected: true }));
    }
    if (mode.type === 'by_custom') {
      const filled = this.buildEvenMembers(members, this.data.form.money);
      this.setData(Object.assign(
        { splitIndex: idx, splitType: mode.type, splitHint: mode.hint, members: filled },
        this.calcPatch(filled, this.data.form.money)
      ));
      return;
    }
    this.setData(Object.assign(
      { splitIndex: idx, splitType: mode.type, splitHint: mode.hint, members },
      this.calcPatch(members, this.data.form.money)
    ));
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
    this.setData(Object.assign({ members }, this.calcPatch(members, this.data.form.money)));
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
    this.setData(Object.assign({ members }, this.calcPatch(members, this.data.form.money)));
  },

  onAmountInput(e) {
    const id = Number(e.currentTarget.dataset.id);
    const value = e.detail.value;
    const members = this.data.members.map(item =>
      item.id === id ? Object.assign({}, item, { amount: value }) : item
    );
    this.setData(Object.assign({ members }, this.calcPatch(members, this.data.form.money)));
  },

  buildEvenMembers(rawMembers, moneyVal) {
    const total = toCents(moneyVal);
    const picked = rawMembers.filter(m => m.selected);
    if (!total || !picked.length) return rawMembers;
    const base = Math.floor(total / picked.length);
    let left = total - base * picked.length;
    return rawMembers.map(item => {
      if (!item.selected) return item;
      const extra = left > 0 ? 1 : 0;
      if (left > 0) left -= 1;
      return Object.assign({}, item, { amount: money(fromCents(base + extra)) });
    });
  },

  // 把当前金额平摊给已勾选成员（自定义模式下的快捷填充；silent=true 时不提示）
  fillEven(silent) {
    const members = this.buildEvenMembers(this.data.members, this.data.form.money);
    this.setData(Object.assign({ members }, this.calcPatch(members, this.data.form.money)));
    if (!silent) wx.showToast({ title: '已按人数平分', icon: 'none' });
  },

  // 同步计算勾选成员、份额合计、自定义金额合计与差额，避免二次 setData
  calcPatch(members, moneyValue) {
    const picked = (members || []).filter(m => m.selected);
    const shareTotal = picked.reduce((s, m) => s + (Number(m.share) || 0), 0);
    const customCents = picked.reduce((s, m) => s + toCents(m.amount), 0);
    const totalCents = toCents(moneyValue);
    const perShare = shareTotal > 0 ? money(fromCents(totalCents / shareTotal)) : '0.00';
    return {
      picked,
      shareTotal,
      perShare,
      customTotal: money(fromCents(customCents)),
      customOk: totalCents > 0 && customCents === totalCents
    };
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

    const payer = this.data.members[this.data.payerIndex];
    const payload = {
      category,
      amount,
      note,
      spent_on: this.data.form.date || todayStr(),
      split_type: splitType,
      participants
    };
    if (this.data.membersLoaded && payer && payer.id) payload.payer_id = payer.id;

    let targetTid = this.data.tripId;
    if (!this.data.isEdit && !targetTid) {
      targetTid = await this.resolveTripId();
      if (!targetTid) {
        wx.showToast({ title: '请先新建一段行程', icon: 'none' });
        return;
      }
      this.setData({ tripId: targetTid });
    }

    this.setData({ saving: true });
    try {
      if (this.data.isEdit) {
        // 编辑模式：走 PUT，金额变化时后端会联动重算分摊
        await api.finance.updateExpense(this.data.expenseId, payload);
      } else {
        await api.finance.addExpense(targetTid, payload);
      }
      invalidateTripCaches(targetTid || this.data.tripId);
      wx.showToast({ title: this.data.isEdit ? '已保存修改' : '保存成功', icon: 'success', duration: 1000 });
      setTimeout(() => {
        wx.navigateBack({
          delta: 1,
          fail() { wx.switchTab({ url: '/pages/trips/trips' }); }
        });
      }, 1000);
    } catch (err) {
      wx.showToast({ title: (err && err.message) || '提交失败，请重试', icon: 'none' });
      this.setData({ saving: false });
    }
  },

  // 编辑模式删除账目：二次确认，成功后返回上一页
  deleteBill() {
    if (!this.data.isEdit || this.data.deleting) return;
    const id = this.data.expenseId;
    wx.showModal({
      title: '删除这笔账目',
      content: '删除后无法恢复，关联的分摊明细也会一并清除。确定删除？',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ deleting: true });
        api.finance.removeExpense(id)
          .then(() => {
            invalidateTripCaches(this.data.tripId);
            wx.showToast({ title: '已删除', icon: 'success' });
            setTimeout(() => {
              wx.navigateBack({
                delta: 1,
                fail() { wx.switchTab({ url: '/pages/trips/trips' }); }
              });
            }, 800);
          })
          .catch(err => {
            this.setData({ deleting: false });
            wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
          });
      }
    });
  }
});
