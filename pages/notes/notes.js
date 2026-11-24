// 备忘录 —— s04（Owner: yzh）
// 只改 pages/notes/**；备忘存本地缓存 yzh.notes，行程信息读 yzh.trips
const TRIPS_KEY = 'yzh.trips';
const NOTES_KEY = 'yzh.notes';

const DEFAULT_NOTES = [
  { id: 'n1', title: '出发前确认', content: '核对证件、车票和住宿地址', day: 1, icon: 'note' },
  { id: 'n2', title: '雨天备选', content: '准备室内景点', day: 2, icon: 'umbrella' },
  { id: 'n3', title: '美食清单', content: '酸汤鱼、丝娃娃别错过', day: 2, icon: 'note' }
];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function parseISO(str) {
  if (!str) return null;
  const p = str.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysBetween(a, b) {
  return Math.round((midnight(b) - midnight(a)) / 86400000);
}

function defaultTrip() {
  const start = midnight(new Date());
  start.setDate(start.getDate() + 4);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return {
    name: '贵阳两日游',
    dest: '贵阳',
    startDate: isoOf(start),
    endDate: isoOf(end),
    transport: '高铁'
  };
}

function readTrip() {
  const list = wx.getStorageSync(TRIPS_KEY);
  const raw = list && list.length ? list[0] : defaultTrip();
  const s = parseISO(raw.startDate);
  const e = parseISO(raw.endDate);
  return {
    name: raw.name,
    days: Math.max(1, daysBetween(s, e) + 1),
    range:
      (s.getMonth() + 1) + '月' + s.getDate() + '日–' +
      (e.getMonth() + 1) + '月' + e.getDate() + '日'
  };
}

Page({
  data: {
    trip: { name: '', range: '', days: 0 },
    notes: [],
    visibleNotes: [],
    filter: 0,
    sheetShow: false,
    editingId: '',
    draft: { title: '', content: '', day: 1 },
    kb: 0
  },

  onLoad() {
    this.kbHandler = (res) => {
      this.setData({ kb: res.height ? res.height * 2 : 0 });
    };
    wx.onKeyboardHeightChange(this.kbHandler);
    const stored = wx.getStorageSync(NOTES_KEY);
    this.notes = stored && stored.length ? stored : DEFAULT_NOTES;
    this.refresh();
    this.setData({ trip: readTrip() });
  },

  onUnload() {
    if (this.kbHandler) wx.offKeyboardHeightChange(this.kbHandler);
  },

  onShow() {
    this.setData({ trip: readTrip() });
  },

  refresh() {
    const filter = this.data.filter;
    const visibleNotes = filter === 0
      ? this.notes
      : this.notes.filter(function (n) { return n.day === filter; });
    this.setData({ notes: this.notes, visibleNotes: visibleNotes });
  },

  onFilter(e) {
    this.setData({ filter: Number(e.currentTarget.dataset.d) });
    this.refresh();
  },

  openAdd() {
    this.setData({
      sheetShow: true,
      editingId: '',
      draft: { title: '', content: '', day: this.data.filter || 1 }
    });
  },

  openNote(e) {
    const id = e.currentTarget.dataset.id;
    const target = this.notes.filter(function (n) { return n.id === id; })[0];
    if (!target) return;
    this.setData({
      sheetShow: true,
      editingId: id,
      draft: { title: target.title, content: target.content, day: target.day }
    });
  },

  closeSheet() {
    this.setData({ sheetShow: false });
  },

  onTitle(e) {
    this.setData({ 'draft.title': e.detail.value });
  },

  onContent(e) {
    this.setData({ 'draft.content': e.detail.value });
  },

  onDayPick(e) {
    this.setData({ 'draft.day': Number(e.currentTarget.dataset.d) });
  },

  saveNote() {
    const draft = this.data.draft;
    const title = (draft.title || '').trim();
    const content = (draft.content || '').trim();
    if (!title) {
      wx.showToast({ title: '先写个标题', icon: 'none' });
      return;
    }

    if (this.data.editingId) {
      const id = this.data.editingId;
      this.notes = this.notes.map(function (n) {
        return n.id === id
          ? { id: n.id, title: title, content: content, day: draft.day, icon: n.icon }
          : n;
      });
    } else {
      this.notes = this.notes.concat([{
        id: 'n' + Date.now(),
        title: title,
        content: content,
        day: draft.day,
        icon: 'note'
      }]);
    }

    wx.setStorageSync(NOTES_KEY, this.notes);
    this.setData({ sheetShow: false, editingId: '' });
    this.refresh();
  },

  deleteNote() {
    const id = this.data.editingId;
    if (!id) return;
    wx.showModal({
      title: '删除备忘',
      content: '删除后无法恢复，确定删除吗？',
      confirmColor: '#2E5FA3',
      success: (res) => {
        if (!res.confirm) return;
        this.notes = this.notes.filter(function (n) { return n.id !== id; });
        wx.setStorageSync(NOTES_KEY, this.notes);
        this.setData({ sheetShow: false, editingId: '' });
        this.refresh();
      }
    });
  },

  goTrip() {
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail' });
  }
});
