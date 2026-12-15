// 备忘录 —— s04（Owner: yzh）
// 备忘读写全走接口：GET /api/notes，POST 新增，PUT 更新，DELETE 删除；
// 离线仅回落本机已缓存的真实数据，不再预置任何写死示例备忘。
const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { parseISO, midnight, daysBetween } = require('../../utils/date.js');
const THEME = require('../../utils/theme.js');
const TRIPS_CACHE_KEY = 'voyage.trips.cache';
const NOTES_CACHE_KEY = 'voyage.notes.cache';

// 兼容 start_date / end_date 与 startDate / endDate
function datesOf(raw) {
  if (!raw) return null;
  const s = parseISO(raw.start_date || raw.startDate);
  if (!s) return null;
  const e = parseISO(raw.end_date || raw.endDate) || s;
  return { start: midnight(s), end: midnight(e) };
}

function readCachedTrips() {
  try {
    const list = wx.getStorageSync(TRIPS_CACHE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function readCachedNotes() {
  try {
    const list = wx.getStorageSync(NOTES_CACHE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function writeCachedNotes(list) {
  try {
    wx.setStorageSync(NOTES_CACHE_KEY, Array.isArray(list) ? list : []);
  } catch (e) {}
}

function tripModel(raw) {
  const d = datesOf(raw);
  if (!d) return { name: '全部备忘', range: '', days: 0 };
  return {
    name: raw.title || raw.name || '未命名行程',
    days: Math.max(1, daysBetween(d.start, d.end) + 1),
    range: (d.start.getMonth() + 1) + '月' + d.start.getDate() + '日–' +
      (d.end.getMonth() + 1) + '月' + d.end.getDate() + '日'
  };
}

// 图标按标题/正文关键字推断
function iconOf(title, body) {
  const text = (title || '') + (body || '');
  return /雨|伞|天气|台风|降温/.test(text) ? 'umbrella' : 'note';
}

function normalizeNote(raw, dayDefault) {
  const id = raw.id === undefined ? 'n' + Date.now() : String(raw.id);
  const body = raw.body || raw.content || '';
  return {
    id: id,
    tripId: raw.trip_id !== undefined && raw.trip_id !== null ? String(raw.trip_id) : '',
    title: raw.title || '未命名备忘',
    content: body,
    day: Number(raw.day) || dayDefault || 1,
    icon: iconOf(raw.title, body)
  };
}

function makeDayOptions(days) {
  const total = Math.min(60, Math.max(1, Number(days) || 1));
  const out = [];
  for (let i = 1; i <= total; i += 1) out.push(i);
  return out;
}

Page({
  data: {
    trip: { name: '正在读取…', range: '', days: 0 },
    trips: [],
    tripNames: [],
    tripIndex: 0,
    hasTrip: false,
    dayOptions: [1, 2],
    visibleNotes: [],
    filter: 0,
    sheetShow: false,
    editingId: '',
    draft: { title: '', content: '', day: 1 },
    kb: 0,
    offline: false,
    errorMsg: '',
    loading: true,
    saving: false
  },

  onLoad(options) {
    this.kbHandler = (res) => {
      this.setData({ kb: res.height ? res.height * 2 : 0 });
    };
    wx.onKeyboardHeightChange(this.kbHandler);
    this.online = false;
    this.tripId = (options && options.tripId) ? String(options.tripId) : '';
    const app = getApp();
    if (!this.tripId && app && app.globalData && app.globalData.currentTripId) {
      this.tripId = String(app.globalData.currentTripId);
    }
    const cachedNotes = readCachedNotes();
    const cachedTrips = readCachedTrips();
    this.notes = cachedNotes.map(function (n) { return normalizeNote(n, 1); });
    if (cachedTrips.length || this.notes.length) {
      this.setData(Object.assign(
        this.buildTripsPatch(cachedTrips),
        this.buildRefreshPatch(),
        { loading: false }
      ));
    }
  },

  onUnload() {
    if (this.kbHandler) wx.offKeyboardHeightChange(this.kbHandler);
  },

  onShow() {
    const app = getApp();
    if (!this.tripId && app && app.globalData && app.globalData.currentTripId) {
      this.tripId = String(app.globalData.currentTripId);
    }
    this.fetchNotes();
  },

  buildTripsPatch(trips) {
    const list = Array.isArray(trips) ? trips : [];
    const picked = (this.tripId && list.find(t => String(t.id) === this.tripId)) || list[0] || null;
    if (picked && picked.id !== undefined) {
      this.tripId = String(picked.id);
      const app = getApp();
      if (app && app.globalData) app.globalData.currentTripId = picked.id;
      const m = tripModel(picked);
      const tripIndex = Math.max(0, list.findIndex(t => String(t.id) === this.tripId));
      return {
        trips: list,
        tripNames: list.map(t => t.title || t.city || '未命名行程'),
        tripIndex,
        hasTrip: true,
        trip: m,
        dayOptions: makeDayOptions(m.days)
      };
    }
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = null;
    this.tripId = '';
    return {
      trips: [],
      tripNames: [],
      tripIndex: 0,
      hasTrip: false,
      trip: { name: '还没有行程', range: '', days: 0 },
      dayOptions: [1, 2, 3]
    };
  },

  // 接口优先：同步拉取当前行程信息（动态计算第 1~N 天）与备忘列表
  fetchNotes() {
    if (!this.notes.length && !this.data.hasTrip) {
      this.setData({ loading: true });
    }
    Promise.all([api.notes.list(), api.trips.list().catch(() => null)])
      .then(([list, trips]) => {
        this.online = true;
        const tripList = Array.isArray(trips) ? trips : readCachedTrips();
        if (Array.isArray(trips)) {
          try { wx.setStorageSync(TRIPS_CACHE_KEY, trips); } catch (e) {}
        }
        const rows = Array.isArray(list) ? list : [];
        this.notes = rows.map(function (n) { return normalizeNote(n, 1); });
        this.setData(Object.assign(
          this.buildTripsPatch(tripList),
          this.buildRefreshPatch(),
          { offline: false, errorMsg: '', loading: false }
        ));
        writeCachedNotes(rows);
      })
      .catch((err) => {
        this.online = false;
        this.notes = readCachedNotes().map(function (n) { return normalizeNote(n, 1); });
        this.setData(Object.assign(
          this.buildTripsPatch(readCachedTrips()),
          this.buildRefreshPatch(),
          { offline: true, errorMsg: (err && err.message) || '接口未连接', loading: false }
        ));
      });
  },

  onTripPick(e) {
    const idx = Number(e.detail.value) || 0;
    const picked = this.data.trips[idx];
    if (!picked) return;
    this.tripId = String(picked.id);
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = picked.id;
    const m = tripModel(picked);
    this.setData(Object.assign({
      tripIndex: idx,
      trip: m,
      dayOptions: makeDayOptions(m.days),
      filter: 0
    }, this.buildRefreshPatch(0)));
  },

  retry() {
    this.fetchNotes();
  },

  buildRefreshPatch(filterOverride) {
    const filter = filterOverride !== undefined ? filterOverride : this.data.filter;
    const tid = this.tripId;
    const byTrip = tid
      ? this.notes.filter(n => !n.tripId || n.tripId === tid)
      : this.notes;
    const visibleNotes = filter === 0
      ? byTrip
      : byTrip.filter(function (n) { return n.day === filter; });
    return { visibleNotes: visibleNotes };
  },

  refresh() {
    this.setData(this.buildRefreshPatch());
  },

  saveLocal() {
    writeCachedNotes(this.notes.map(n => ({
      id: n.id,
      trip_id: n.tripId || null,
      title: n.title,
      body: n.content,
      day: n.day
    })));
  },

  onFilter(e) {
    const filter = Number(e.currentTarget.dataset.d);
    if (filter === this.data.filter) return;
    this.setData(Object.assign({ filter: filter }, this.buildRefreshPatch(filter)));
  },

  openAdd() {
    this.setData({
      sheetShow: true,
      editingId: '',
      draft: { title: '', content: '', day: this.data.filter || 1 }
    });
  },

  openNote(e) {
    const id = String(e.currentTarget.dataset.id);
    const target = this.notes.filter(function (n) { return String(n.id) === id; })[0];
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
    this.setData({ 'draft.day': this.data.dayOptions[Number(e.detail.value)] });
  },

  // 保存：新增 POST /notes，编辑 PUT /notes/:id；day 随 body 一起提交，由服务端持久化
  saveNote() {
    if (this.data.saving) return;

    const draft = this.data.draft;
    const title = (draft.title || '').trim();
    const content = (draft.content || '').trim();
    const day = draft.day || 1;
    if (!title) {
      wx.showToast({ title: '先写个标题', icon: 'none' });
      return;
    }

    const editingId = this.data.editingId;

    if (!this.online) {
      this.notes = editingId
        ? this.notes.map(function (n) {
            return String(n.id) === editingId
              ? { id: n.id, tripId: n.tripId || '', title: title, content: content, day: day, icon: iconOf(title, content) }
              : n;
          })
        : [{ id: 'n' + Date.now(), tripId: this.tripId || '', title: title, content: content, day: day, icon: iconOf(title, content) }].concat(this.notes);
      this.setData(Object.assign({ sheetShow: false, editingId: '' }, this.buildRefreshPatch()));
      this.saveLocal();
      wx.showToast({ title: '接口未连接，已存本地缓存', icon: 'none' });
      return;
    }

    const body = { title: title, body: content, day: day };
    if (!editingId && this.tripId) body.trip_id = this.tripId;

    this.setData({ saving: true });

    const afterSave = () => {
      this.setData(Object.assign({ sheetShow: false, editingId: '', saving: false }, this.buildRefreshPatch()));
      this.saveLocal();
    };

    const fail = (err) => {
      this.setData({ saving: false });
      wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' });
    };

    if (editingId) {
      api.notes.update(editingId, body)
        .then(() => {
          this.notes = this.notes.map(function (n) {
            return String(n.id) === editingId
              ? { id: n.id, tripId: n.tripId || '', title: title, content: content, day: day, icon: iconOf(title, content) }
              : n;
          });
          afterSave();
        })
        .catch(fail);
      return;
    }

    api.notes.add(body)
      .then((note) => {
        const item = normalizeNote(
          note && note.id !== undefined ? note : { id: 'n' + Date.now(), trip_id: this.tripId || null, title: title, body: content, day: day },
          day
        );
        item.title = title;
        item.content = content;
        item.day = day;
        item.icon = iconOf(title, content);
        this.notes = [item].concat(this.notes);
        afterSave();
      })
      .catch(fail);
  },

  deleteNote() {
    const id = this.data.editingId;
    if (!id) return;

    wx.showModal({
      title: '删除备忘',
      content: '删除后无法恢复，确定删除吗？',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;

        const removeLocal = () => {
          this.notes = this.notes.filter(function (n) { return String(n.id) !== id; });
          this.setData(Object.assign({ sheetShow: false, editingId: '' }, this.buildRefreshPatch()));
        };

        if (!this.online) {
          removeLocal();
          this.saveLocal();
          return;
        }

        api.notes.remove(id)
          .then(() => {
            removeLocal();
            this.saveLocal();
          })
          .catch((err) => {
            wx.showToast({ title: (err && err.message) || '删除失败，请重试', icon: 'none' });
          });
      }
    });
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goTrip() {
    if (!this.tripId) {
      this.goCreate();
      return;
    }
    const pages = getCurrentPages();
    const prev = pages.length >= 2 ? pages[pages.length - 2] : null;
    if (prev && prev.route === 'subpages/trip-detail/trip-detail' && String(prev.tripId || '') === String(this.tripId)) {
      nav.navigateBack({ delta: 1 });
      return;
    }
    nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(this.tripId) });
  }
});
