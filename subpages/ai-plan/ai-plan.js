// AI 排行程 —— 借鉴开源 travel-road-sage 的「生成攻略」流程：
// 填偏好 → 生成结构化草稿 → 预览确认 → 一键导入时间轴。
// 与聊天助手的区别：这里输出可直接落库的 { 日期, 时间, 地点 } 结构，而不是一段文字。
//
// 三种模式：
//   trip  模式（?tripId=x）：为已有行程排日程，生成后「导入到行程」；
//   quick 模式（无参数）：只有目的地和天数也能用，「保存为新行程」一步建行程 + 导入；
//   parse 模式（?mode=parse）：粘贴小红书链接 / 分享口令 / 攻略文本，自动提取景点与路线，勾选要添加的地点后新建行程或加入已有行程。
const api = require('../../utils/api.js');
const { invalidateTripCaches } = require('../../utils/trip.js');
const { isoOf, offsetDay } = require('../../utils/date.js');
const { isValidPoint } = require('../../utils/geo.js');
const THEME = require('../../utils/theme.js');

const PRESET_TEXTS = ['少走路', '亲子', '美食优先', '文艺打卡', '想看夜景'];
const XHS_URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)?(?:xhslink|xiaohongshu)\.com\/[^\s\u4e00-\u9fa5，。！？；：、“”‘’（）【】《》<>"]+/i;
const SAMPLE_GUIDE_TEXT = [
  '成都 3 天 2 晚慢逛吃喝攻略',
  'Day 1：宽窄巷子 → 人民公园鹤鸣茶社 → 奎星楼街吃串串',
  'Day 2：',
  '08:30 大熊猫繁育研究基地',
  '12:30 建设路小吃街',
  '15:00 太古里春熙路',
  '19:00 九眼桥看夜景',
  'Day 3：武侯祠 → 锦里古街 → 返程',
  'Tips：熊猫基地建议早去，人均预算 1200 元'
].join('\n');

function extractXhsLink(text) {
  const m = String(text || '').match(XHS_URL_RE);
  return m ? m[0].replace(/[,.;:!?"')\]}]+$/, '') : '';
}

function buildRouteLine(items) {
  const names = (items || []).filter(it => it && it.selected !== false && it.name).map(it => it.name);
  if (names.length >= 2) return names.join(' → ');
  return names[0] || '';
}

const CAT_KEYS = { 餐饮: 'food', 住宿: 'stay', 交通: 'traffic', 购物: 'shop', 景点: 'spot' };

function catKeyOf(category) {
  return CAT_KEYS[String(category || '').trim()] || 'spot';
}

function decoratePlan(days, options) {
  const opts = options || { foodOn: true, stayOn: true };
  let total = 0;
  let selected = 0;
  const list = (days || []).map(d => {
    const items = (d.items || []).map(it => {
      const catKey = catKeyOf(it.category);
      // 关掉「包含美食/住宿」时，这两类只在预览里隐藏，也不会被导入或保存
      const hidden = (catKey === 'food' && opts.foodOn === false) || (catKey === 'stay' && opts.stayOn === false);
      const isSelected = it.selected !== false && !hidden;
      total += hidden ? 0 : 1;
      if (isSelected) selected += 1;
      return Object.assign({}, it, { selected: isSelected, hidden, catKey });
    });
    const visible = items.filter(it => !it.hidden);
    const daySelectedCount = visible.filter(it => it.selected).length;
    return Object.assign({}, d, {
      items,
      visibleCount: visible.length,
      selectedCount: daySelectedCount,
      route: buildRouteLine(visible)
    });
  });
  return {
    plan: list,
    itemCount: total,
    selectedCount: selected,
    allSelected: total > 0 && selected === total
  };
}

Page({
  data: {
    mode: 'quick',
    tripLoading: false,
    tripId: null,
    trips: [],
    tripNames: [],
    tripPickerIndex: 0,
    city: '',
    range: '',
    tripStartDate: '',
    tripEndDate: '',
    preferences: '',
    presets: [],
    loading: false,
    applying: false,
    saving: false,
    generated: false,
    editingPlan: false,
    plan: [],
    planTitle: '',
    dayCount: 0,
    itemCount: 0,
    selectedCount: 0,
    allSelected: false,
    source: '',
    linkInfo: null,
    showImageDetails: false,
    imageDetails: [],
    detectedXhsUrl: '',
    error: '',
    // quick / parse 模式专属
    cities: [],
    cityInput: '',
    guideText: '',
    days: 3,
    startDate: '',
    minDate: '',
    // R1：美食/住宿偏好开关（默认开）与「搜附近真实酒店/餐厅」弹层
    foodOn: true,
    stayOn: true,
    poi: { visible: false, mode: '', keyword: '', title: '', loading: false, list: [], available: true },
    staySaving: false
  },

  onLoad(options) {
    const tripId = (options && options.tripId) || '';
    const modeOpt = (options && options.mode) || '';
    this._rawTripId = tripId;
    this.setData({ presets: PRESET_TEXTS.map(text => ({ text, on: false })), startDate: isoOf(offsetDay(1)), minDate: isoOf(offsetDay(0)) });
    this.loadCities();
    this.loadTripOptions(tripId);
    if (tripId) {
      this.setData({ mode: 'trip' });
      this.loadTrip(tripId);
    } else if (modeOpt === 'parse') {
      this.setData({ mode: 'parse' });
    } else {
      this.setData({ mode: 'quick' });
    }
  },

  loadTripOptions(activeId) {
    // 选择器和生成请求共用同一份行程，避免晚到的详情覆盖用户刚选的行程。
    this.optionsPromise = api.trips.list().then(list => {
      const trips = Array.isArray(list) ? list : [];
      const tripNames = trips.map(t => t.title || t.city || '未命名');
      const idx = trips.findIndex(t => String(t.id) === String(activeId));
      this.setData({ trips, tripNames, tripPickerIndex: Math.max(0, idx) });
      return trips;
    }).catch(() => null);
  },

  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === this.data.mode || this.data.loading || this.data.generated) return;
    this.setData({ mode, error: '', tripLoading: false });
    if (mode === 'trip') this.loadTrip(this._rawTripId);
  },

  onTripPick(e) {
    const picked = this.data.trips[Number(e.detail.value)];
    if (picked) this.loadTrip(picked.id);
  },

  async loadTrip(id) {
    const request = {};
    this.tripRequest = request;
    this.setData({ tripLoading: true, tripId: null, city: '', range: '', tripStartDate: '', tripEndDate: '', error: '' });
    const trips = await this.optionsPromise;
    if (request !== this.tripRequest || this.data.mode !== 'trip') return;
    const index = id && trips ? trips.findIndex(t => String(t.id) === String(id)) : 0;
    const trip = trips && trips[index];
    if (!trip) {
      if (trips && trips.length) this._rawTripId = String(id);
      this.setData({ tripLoading: false, error: !trips ? '未能读取行程，请重试' :
        (trips.length ? '原行程已不存在，请重新选择' : '还没有行程，请先选择「新建旅程」') });
      return;
    }
    this._rawTripId = String(trip.id);
    const start = String(trip.start_date || '');
    const end = String(trip.end_date || start);
    this.setData({
      tripId: this._rawTripId,
      tripPickerIndex: index,
      tripLoading: false,
      city: trip.city || '',
      tripStartDate: start,
      tripEndDate: end,
      range: start && end ? start + ' 至 ' + end : ''
    });
  },

  onTripCity(e) {
    this.setData({ city: e.detail.value });
  },

  onTripStartDate(e) {
    const start = e.detail.value || '';
    const end = (!this.data.tripEndDate || this.data.tripEndDate < start) ? start : this.data.tripEndDate;
    this.setData({ tripStartDate: start, tripEndDate: end, range: start + ' 至 ' + end });
  },

  onTripEndDate(e) {
    const end = e.detail.value || '';
    const start = this.data.tripStartDate || end;
    this.setData({ tripEndDate: end, range: start + ' 至 ' + end });
  },

  // 内置城市 chips 拉不到就纯手输，不阻塞页面
  loadCities() {
    api.planner.cities()
      .then(r => this.setData({ cities: (r && r.cities) || [] }))
      .catch(() => {});
  },

  onPref(e) {
    const val = e.detail.value || '';
    const tokens = val.split(/[；;，,\n]+/).map(s => s.trim()).filter(Boolean);
    const presets = this.data.presets.map(p => ({ text: p.text, on: tokens.indexOf(p.text) >= 0 }));
    this.setData({ preferences: val, presets });
  },

  // 点标签时保留用户已手写的自定义偏好，仅增删该预设词条
  pickPreset(e) {
    const text = e.currentTarget.dataset.text;
    const presets = this.data.presets.map(p => (p.text === text ? { text, on: !p.on } : p));
    const toggledOn = (presets.find(p => p.text === text) || {}).on;
    const currentTokens = String(this.data.preferences || '')
      .split(/[；;，,\n]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const nextTokens = toggledOn
      ? (currentTokens.indexOf(text) >= 0 ? currentTokens : currentTokens.concat([text]))
      : currentTokens.filter(t => t !== text);
    this.setData({ presets, preferences: nextTokens.join('；') });
  },

  // ---------- quick / parse 模式表单 ----------
  onCity(e) {
    this.setData({ cityInput: e.detail.value });
  },

  onGuideText(e) {
    const val = e.detail.value || '';
    this.setData({ guideText: val, detectedXhsUrl: extractXhsLink(val), error: '' });
  },

  clearGuideText() {
    this.setData({ guideText: '', detectedXhsUrl: '', error: '' });
  },

  toggleImageDetails() {
    this.setData({ showImageDetails: !this.data.showImageDetails });
  },

  fillSampleGuide() {
    this.setData({ guideText: SAMPLE_GUIDE_TEXT, detectedXhsUrl: '', error: '' });
  },

  pasteGuideText() {
    if (typeof wx.getClipboardData !== 'function') return;
    wx.getClipboardData({
      success: (res) => {
        const text = String((res && res.data) || '').trim().slice(0, 4000);
        if (!text) {
          wx.showToast({ title: '剪贴板为空', icon: 'none' });
          return;
        }
        const detectedXhsUrl = extractXhsLink(text);
        this.setData({ guideText: text, detectedXhsUrl, error: '' });
        if (detectedXhsUrl) {
          wx.showToast({ title: '已识别小红书链接，正在提取…', icon: 'none' });
          this.generate();
        } else {
          wx.showToast({ title: '已粘贴剪贴板内容', icon: 'none' });
        }
      },
      fail: () => wx.showToast({ title: '读取剪贴板失败', icon: 'none' })
    });
  },

  pickCity(e) {
    this.setData({ cityInput: e.currentTarget.dataset.city });
  },

  onDaysDec() {
    this.setData({ days: Math.max(1, this.data.days - 1) });
  },

  onDaysInc() {
    this.setData({ days: Math.min(10, this.data.days + 1) });
  },

  onDate(e) {
    this.setData({ startDate: e.detail.value });
  },

  // 行程结束日期 = 出发日期 + 天数 - 1（含头含尾）
  endDate(count) {
    const n = Math.max(1, count || this.data.days);
    return isoOf(offsetDay(n - 1, this.data.startDate));
  },

  planOptions() {
    return { foodOn: this.data.foodOn, stayOn: this.data.stayOn };
  },

  // 重新按当前开关装饰已生成的草稿（切换开关即时生效，不用重新生成）
  redecorate() {
    if (!this.data.plan.length) return;
    const decorated = decoratePlan(this.data.plan, this.planOptions());
    this.setData(decorated);
  },

  toggleFood() {
    this.setData({ foodOn: !this.data.foodOn }, () => this.redecorate());
  },

  toggleStay() {
    this.setData({ stayOn: !this.data.stayOn }, () => this.redecorate());
  },

  acceptPlan(res) {
    const rawDays = (res && res.days) || [];
    const decorated = decoratePlan(rawDays, this.planOptions());
    if (!decorated.itemCount) return this.failPlan(new Error('没有提取到有效地点，请补充攻略文字再试'));
    const patch = {
      plan: decorated.plan,
      planTitle: (res && res.title) || '',
      dayCount: decorated.plan.length,
      itemCount: decorated.itemCount,
      selectedCount: decorated.selectedCount,
      allSelected: decorated.allSelected,
      source: (res && res.source) || '',
      linkInfo: (res && res.link_info) || null,
      showImageDetails: false,
      imageDetails: ((res && res.link_info && res.link_info.pages) || []).map(page => ({
        index: page.index,
        method: page.engine === 'vision' ? (res.link_info.vision_provider || '') + '图文识别' : '本机文字识别',
        text: page.text,
        routes: page.routes.map(route => (route.day ? 'D' + route.day + ' · ' : '') + route.stops.join(' → ')).join('\n')
      })),
      generated: true,
      editingPlan: false,
      loading: false
    };
    if (this.data.mode === 'parse') {
      if (res && res.city) patch.cityInput = res.city;
      patch.days = decorated.plan.length;
    }
    this.setData(patch);
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
  },

  failPlan(err) {
    this.setData({
      loading: false,
      generated: !!this.data.plan.length,
      error: (err && err.message) || '生成失败，请稍后重试'
    });
  },

  async generate() {
    if (this.data.loading || this.data.saving || this.data.applying || this.data.tripLoading) return;
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });

    if (this.data.mode === 'parse') {
      const text = (this.data.guideText || '').trim();
      const xhsUrl = extractXhsLink(text);
      if (!xhsUrl && text.length < 6) {
        wx.showToast({ title: '请粘贴小红书链接或攻略文字', icon: 'none' });
        return;
      }
      this.setData({ loading: true, error: '', generated: false, linkInfo: null });
      return api.planner.parse({
        text,
        start_date: this.data.startDate
      }).then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
    }

    if (this.data.mode === 'quick') {
      const city = (this.data.cityInput || '').trim();
      if (!city) {
        wx.showToast({ title: '先填目的地', icon: 'none' });
        return;
      }
      this.setData({ loading: true, error: '', generated: false, linkInfo: null });
      return api.planner.quick({
        city,
        days: this.data.days,
        start_date: this.data.startDate,
        preferences: (this.data.preferences || '').trim()
      }).then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
    }

    if (!this.data.tripId && this.data.trips.length) {
      wx.showToast({ title: '请先选择行程', icon: 'none' });
      return;
    }
    if (!this.data.tripId) {
      this.loadTripOptions(this._rawTripId);
      await this.loadTrip(this._rawTripId);
    }
    if (this.data.mode !== 'trip' || this.data.loading) return;
    if (!this.data.tripId) {
      if (!this.data.error) wx.showToast({ title: '没有可用行程', icon: 'none' });
      return;
    }
    const city = String(this.data.city || '').trim();
    if (!city) {
      wx.showToast({ title: '请输入目的地城市', icon: 'none' });
      return;
    }
    const extra = { city };
    if (this.data.tripStartDate) extra.start_date = this.data.tripStartDate;
    if (this.data.tripEndDate) extra.end_date = this.data.tripEndDate;
    this.setData({ loading: true, error: '', generated: false, linkInfo: null });
    return api.planner.generate(this.data.tripId, (this.data.preferences || '').trim(), extra)
      .then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
  },

  // 勾选 / 取消勾选某个提取的地点
  toggleItemSelect(e) {
    if (this.data.saving || this.data.applying) return;
    const dayIdx = Number(e.currentTarget.dataset.day);
    const itemIdx = Number(e.currentTarget.dataset.item);
    const updated = this.data.plan.map((d, i) => {
      if (i !== dayIdx) return d;
      const items = (d.items || []).map((it, j) => (
        j === itemIdx ? Object.assign({}, it, { selected: it.selected === false }) : it
      ));
      return Object.assign({}, d, { items });
    });
    const decorated = decoratePlan(updated, this.planOptions());
    this.setData(decorated);
  },

  toggleAllSelect() {
    if (this.data.saving || this.data.applying || !this.data.itemCount) return;
    const nextVal = !this.data.allSelected;
    const updated = this.data.plan.map(d => Object.assign({}, d, {
      items: (d.items || []).map(it => Object.assign({}, it, { selected: nextVal }))
    }));
    const decorated = decoratePlan(updated, this.planOptions());
    this.setData(decorated);
  },

  getSelectedDays() {
    return (this.data.plan || [])
      .map(d => ({
        date: d.date,
        items: (d.items || [])
          .filter(it => it.selected !== false && !it.hidden)
          .map(({ selected, hidden, catKey, ...rest }) => rest)
      }))
      .filter(d => d.items.length > 0);
  },

  // parse 模式：选择已提取的地点，按天写入已有行程
  importParsedToTrip(e) {
    if (this.data.applying || this.data.saving) return;
    const picked = this.data.trips[Number(e.detail.value)];
    if (!picked) return;
    const selectedDays = this.getSelectedDays();
    const count = selectedDays.reduce((s, d) => s + d.items.length, 0);
    if (!count) {
      wx.showToast({ title: '请至少勾选 1 个地点', icon: 'none' });
      return;
    }

    const tripTitle = picked.title || picked.city || '所选行程';
    wx.showModal({
      title: '加入已有行程',
      content: '将把已选的 ' + count + ' 个地点按天加入「' + tripTitle + '」。',
      confirmText: '确认添加',
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm || this.data.applying) return;
        this.setData({ applying: true });
        api.trips.days(picked.id)
          .then((tripDays) => {
            const list = Array.isArray(tripDays) ? tripDays : [];
            if (!list.length) throw new Error('目标行程暂无可用日期');
            const byDate = {};
            selectedDays.forEach((d, idx) => {
              const target = list[Math.min(idx, list.length - 1)];
              if (!target || !target.date) return;
              if (!byDate[target.date]) byDate[target.date] = [];
              byDate[target.date] = byDate[target.date].concat(d.items).slice(0, 8);
            });
            const mappedDays = Object.keys(byDate).sort().map(date => ({ date, items: byDate[date] }));
            return api.planner.apply(picked.id, mappedDays);
          })
          .then((r) => {
            invalidateTripCaches(picked.id);
            wx.showToast({ title: '已添加 ' + ((r && r.created) || 0) + ' 个地点', icon: 'success' });
            setTimeout(() => {
              wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + picked.id });
            }, 900);
          })
          .catch((err) => {
            this.setData({ applying: false });
            wx.showToast({ title: (err && err.message) || '添加失败，请重试', icon: 'none' });
          });
      }
    });
  },

  // trip 模式：导入到现有行程
  apply() {
    if (this.data.applying) return;
    const selectedDays = this.getSelectedDays();
    const count = selectedDays.reduce((s, d) => s + d.items.length, 0);
    if (!count) {
      wx.showToast({ title: '请至少勾选 1 个安排', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '导入到行程',
      content: '将把已选的 ' + count + ' 个安排写入行程时间轴，导入后仍可手动增删。',
      confirmText: '导入',
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ applying: true });
        api.planner.apply(this.data.tripId, selectedDays)
          .then((r) => {
            invalidateTripCaches(this.data.tripId);
            wx.showToast({ title: '已导入 ' + ((r && r.created) || 0) + ' 个安排', icon: 'success' });
            setTimeout(() => {
              const pages = getCurrentPages();
              if (pages.length > 1) {
                wx.navigateBack({ delta: 1 });
              } else {
                wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + this.data.tripId });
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

  // 新行程和安排由服务端在同一事务中保存（仅写入用户勾选的地点）。
  save() {
    if (this.data.saving) return;
    const selectedDays = this.getSelectedDays();
    const count = selectedDays.reduce((s, d) => s + d.items.length, 0);
    if (!count) {
      wx.showToast({ title: '请至少勾选 1 个地点', icon: 'none' });
      return;
    }
    const city = (this.data.cityInput || '').trim() || '旅行地';
    const rebasedDays = selectedDays.map((d, idx) => ({
      date: isoOf(offsetDay(idx, this.data.startDate)),
      items: d.items
    }));
    const endDate = this.endDate(rebasedDays.length);
    wx.showModal({
      title: '保存为新行程',
      content: '将创建「' + city + '」' + rebasedDays.length + ' 天行程，并写入已选的 ' + count + ' 个地点。',
      confirmText: '创建',
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm || this.data.saving) return;
        this.setData({ saving: true });
        api.planner.save({
          days: rebasedDays,
          title: this.data.planTitle || (city + '行程'),
          city,
          start_date: this.data.startDate,
          end_date: endDate
        })
          .then((trip) => {
            invalidateTripCaches(trip.id);
            const app = getApp();
            if (app && app.globalData) app.globalData.currentTripId = String(trip.id);
            wx.showToast({ title: '行程已创建', icon: 'success' });
            setTimeout(() => {
              wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + trip.id });
            }, 900);
          })
          .catch((err) => {
            this.setData({ saving: false });
            wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' });
          });
      }
    });
  },

  reset() {
    if (this.data.saving || this.data.applying) return;
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
    this.setData({
      error: '',
      plan: [],
      planTitle: '',
      generated: false,
      editingPlan: false,
      dayCount: 0,
      itemCount: 0,
      selectedCount: 0,
      allSelected: false,
      source: '',
      linkInfo: null
    });
  },

  toggleEditPlan() {
    this.setData({ editingPlan: !this.data.editingPlan });
  },

  removePlanItem(e) {
    if (this.data.saving || this.data.applying) return;
    const dayIdx = Number(e.currentTarget.dataset.day);
    const itemIdx = Number(e.currentTarget.dataset.item);
    let removedName = '';
    const updated = this.data.plan.map((d, i) => {
      if (i !== dayIdx) return d;
      const items = (d.items || []).slice();
      const removed = items.splice(itemIdx, 1)[0];
      if (removed && removed.name) removedName = removed.name;
      return Object.assign({}, d, { items });
    });
    const decorated = decoratePlan(updated, this.planOptions());
    this.setData(decorated);
    if (removedName) {
      wx.showToast({ title: '已移除「' + removedName + '」', icon: 'none' });
    }
  },

  // ---------- 搜附近真实酒店/餐厅（R1）：直接复用高德搜索接口 ----------
  openPoi(e) {
    const dayIdx = Number(e.currentTarget.dataset.day);
    const itemIdx = Number(e.currentTarget.dataset.item);
    const day = this.data.plan[dayIdx];
    const item = day && day.items && day.items[itemIdx];
    if (!item) return;
    const mode = item.catKey === 'stay' ? 'stay' : 'food';
    const city = String(this.data.city || this.data.cityInput || '').trim();
    const keyword = item.name || (mode === 'stay' ? '酒店' : '美食');
    // 防竞态：快速切换条目时，只认最后一次请求的回包
    const req = {};
    this.poiReq = req;
    this.setData({
      poi: { visible: true, mode, keyword, title: item.name || '', loading: true, list: [], available: true }
    });
    api.amap.search(keyword, city, 1)
      .then((res) => {
        if (this.poiReq !== req) return;
        const list = (((res && res.list) || [])).slice(0, 8).map(p => ({
          id: p.id,
          name: p.name,
          address: p.address || '',
          tel: p.tel || '',
          cost: p.cost || '',
          rating: p.rating || '',
          lat: p.location ? p.location.lat : null,
          lng: p.location ? p.location.lng : null
        }));
        this.setData({ poi: Object.assign({}, this.data.poi, { loading: false, list, available: true }) });
      })
      .catch(() => {
        if (this.poiReq !== req) return;
        this.setData({ poi: Object.assign({}, this.data.poi, { loading: false, list: [], available: false }) });
      });
  },

  closePoi() {
    // 关闭即作废在途请求，避免回包把已关闭的弹层又填上内容
    this.poiReq = null;
    this.setData({ poi: Object.assign({}, this.data.poi, { visible: false }) });
  },

  // 弹层内部点击不穿透到遮罩关闭
  noop() {},

  copyPoiName(e) {
    const name = e.currentTarget.dataset.name || '';
    if (!name) return;
    wx.setClipboardData({
      data: name,
      success: () => wx.showToast({ title: '店名已复制，可去美团/携程预订', icon: 'none' })
    });
  },

  navigatePoi(e) {
    const poi = this.data.poi.list[Number(e.currentTarget.dataset.index)];
    const hasCoords = poi && poi.lat != null && poi.lat !== '' && poi.lng != null && poi.lng !== '' && isValidPoint(poi);
    if (!hasCoords) {
      wx.showToast({ title: '该地点暂无坐标', icon: 'none' });
      return;
    }
    wx.openLocation({
      latitude: Number(poi.lat),
      longitude: Number(poi.lng),
      name: poi.name,
      address: poi.address || '',
      scale: 16
    });
  },

  savePoiStay(e) {
    const poi = this.data.poi.list[Number(e.currentTarget.dataset.index)];
    if (!poi) return;
    if (!this.data.tripId) {
      wx.showToast({ title: '先保存行程，再设为本行程住宿', icon: 'none' });
      return;
    }
    if (this.data.staySaving) return;
    this.setData({ staySaving: true });
    api.stays.save(this.data.tripId, {
      name: poi.name,
      address: poi.address || '',
      phone: poi.tel || '',
      note: '来自 AI 行程的住宿推荐',
      lat: poi.lat,
      lng: poi.lng
    }).then(() => {
      this.setData({ staySaving: false });
      wx.showToast({ title: '已设为本行程住宿', icon: 'success' });
      this.closePoi();
    }).catch((err) => {
      this.setData({ staySaving: false });
      wx.showToast({ title: (err && err.message) || '设置失败，请重试', icon: 'none' });
    });
  }
});
