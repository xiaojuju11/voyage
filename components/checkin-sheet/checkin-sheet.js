// 打卡 / 单日结营分享弹层 —— Owner: csh
// 兼容两种调用契约：
// 1) 团队计划契约：properties = visible / mode / item / day / city；events = bind:close、bind:success（e.detail = { item, post }）
// 2) trip-detail 页面现有调用：wx:if 挂载 + mode + item-id；events = bind:close-sheet、bind:submit-success
// 说明：trip-detail 传入的 day‑summary 可能带非 ASCII 连字符，这里统一归一化；只传 item-id 时自动反查所属日期与地点信息。

const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const nav = require('../../utils/nav.js');
const { imageToDataUrl } = require('../../utils/image.js');
const geo = require('../../utils/geo.js');

const MAX_IMAGES = 6;
const MAX_NOTE = 200;

function normalizeMode(raw) {
  const text = String(raw == null ? '' : raw).replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase();
  return text.indexOf('summary') >= 0 ? 'day-summary' : 'checkin';
}

function currentPage() {
  try {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    return pages && pages.length ? pages[pages.length - 1] : null;
  } catch (e) {
    return null;
  }
}

function pageContext() {
  const page = currentPage();
  const data = (page && page.data) || {};
  const trip = data.trip || {};
  const currentDay = data.currentDay || {};
  let appTripId = '';
  try {
    const app = getApp();
    appTripId = (app && app.globalData && app.globalData.currentTripId) || '';
  } catch (e) {}
  let pageTripId = '';
  try {
    pageTripId = (page && page.tripId) || '';
  } catch (e) {}
  return {
    tripId: String(trip.id || pageTripId || appTripId || ''),
    tripName: trip.name || '',
    city: trip.city || '',
    day: currentDay,
    dayLabel: currentDay.label || ''
  };
}

function normalizeItem(raw) {
  const src = raw || {};
  let rawImages = [];
  if (Array.isArray(src.rawImages)) rawImages = src.rawImages.slice();
  else if (Array.isArray(src.images)) rawImages = src.images.slice();
  rawImages = rawImages.map(x => String(x || '').trim()).filter(Boolean);
  return {
    id: src.id == null ? '' : String(src.id),
    name: src.name || src.title || '',
    time: src.time || src.start_time || '',
    category: src.category || src.type || '',
    note: src.note || src.desc || src.rawNote || '',
    lat: Number(src.lat || src.latitude || 0) || 0,
    lng: Number(src.lng || src.longitude || 0) || 0,
    rawImages,
    checked_in_at: src.checked_in_at || '',
    checkin_note: src.checkin_note || ''
  };
}

function normalizeDayItems(day) {
  const items = day && (day.items || day.plans);
  return (Array.isArray(items) ? items : []).map(normalizeItem);
}

function formatTimeLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s.slice(5, 16).replace('T', ' ');
  const pad = n => (n < 10 ? '0' + n : '' + n);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function pickDay(rawDays, fallbackDay, mode, dayId, itemId, ctxLabel) {
  const days = (rawDays || []).map((d, i) => ({
    id: d && d.id != null ? String(d.id) : '',
    index: d && d.day_index != null ? Number(d.day_index) : (i + 1),
    items: normalizeDayItems(d)
  }));
  if (days.length) {
    if (mode === 'checkin' && itemId) {
      const hit = days.find(d => d.items.some(it => String(it.id) === String(itemId)));
      if (hit) return hit;
    }
    if (dayId) {
      const byId = days.find(d => d.id === String(dayId));
      if (byId) return byId;
    }
    if (ctxLabel) {
      const num = Number(String(ctxLabel).replace(/\D/g, ''));
      if (num) {
        const byLabel = days.find(d => d.index === num);
        if (byLabel) return byLabel;
      }
    }
    if (mode === 'day-summary') return days[0];
  }
  if (fallbackDay) {
    return {
      id: fallbackDay.id != null ? String(fallbackDay.id) : '',
      index: Number(String(fallbackDay.label || '').replace(/\D/g, '')) || 1,
      items: normalizeDayItems(fallbackDay)
    };
  }
  return null;
}

Component({
  options: {
    styleIsolation: 'apply-shared'
  },

  properties: {
    visible: { type: Boolean, value: true },
    mode: { type: String, value: 'checkin' },
    item: { type: Object, value: null },
    itemId: { type: null, value: '' },
    day: { type: Object, value: null },
    dayId: { type: null, value: '' },
    city: { type: String, value: '' },
    tripId: { type: null, value: '' }
  },

  data: {
    normMode: 'checkin',
    loading: true,
    loadError: '',
    submitting: false,
    uploading: false,

    // 打卡模式
    itemName: '',
    checkinSub: '',
    note: '',
    existingImageCount: 0,
    share: true,
    locating: false,
    location: null,
    locationText: '',
    checkedInAt: '',
    checkedLabel: '',

    // 结营总结模式
    summaryTitle: '',
    summaryContent: '',
    summaryTags: '',
    summaryChecked: 0,
    summaryTotal: 0,
    summarySpots: [],
    summaryDistanceText: '',
    summaryHasChecked: false,

    // 共用
    images: []
  },

  lifetimes: {
    attached() {
      this._destroyed = false;
      this._attached = true;
      if (this.data.visible) this.initSheet();
    },
    detached() {
      this._destroyed = true;
      this._attached = false;
    }
  },

  observers: {
    'visible, mode, itemId, item, dayId, day': function () {
      if (!this._attached) return;
      if (!this.data.visible) {
        // 弹层收起后清空签名，下次打开（哪怕还是同一个景点）重新拉取最新打卡状态
        this._initSig = '';
        this._initReady = false;
        this._initPending = false;
        return;
      }
      this.initSheet();
    }
  },

  methods: {
    buildSignature() {
      const item = this.data.item || {};
      const day = this.data.day || {};
      const itemId = String(this.data.itemId || item.id || '');
      const dayId = String(this.data.dayId || day.id || '');
      return [
        normalizeMode(this.data.mode),
        itemId,
        item.name || '',
        dayId,
        this.data.city || ''
      ].join('|');
    },

    initSheet() {
      const sig = this.buildSignature();
      if (sig === this._initSig && this._initReady) return;
      if (sig === this._initSig && this._initPending) return;
      this._initSig = sig;
      this._initReady = false;
      this._initPending = true;
      return this.loadSheet().then(() => {
        this._initPending = false;
        this._initReady = true;
      }, () => {
        this._initPending = false;
      });
    },

    async loadSheet() {
      const mode = normalizeMode(this.data.mode);
      const token = (this._initToken || 0) + 1;
      this._initToken = token;

      const ctx = pageContext();
      const propItem = this.data.item && typeof this.data.item === 'object' ? this.data.item : null;
      const propDay = this.data.day && typeof this.data.day === 'object' ? this.data.day : null;
      const itemId = String(this.data.itemId || (propItem && propItem.id) || '').trim();
      const dayId = String(this.data.dayId || (propDay && propDay.id) || '').trim();
      const tripId = String(this.data.tripId || ctx.tripId || '').trim();
      const city = String(this.data.city || ctx.city || '').trim();

      this._checkinItemId = itemId;
      this._dayId = dayId;
      this._targetCoord = null;

      this.setData({
        normMode: mode,
        loading: true,
        loadError: '',
        submitting: false,
        uploading: false,
        locating: false,
        location: null,
        locationText: '',
        itemName: '',
        checkinSub: '',
        note: '',
        existingImageCount: 0,
        share: true,
        checkedInAt: '',
        checkedLabel: '',
        summaryTitle: '',
        summaryContent: '',
        summaryTags: '',
        summaryChecked: 0,
        summaryTotal: 0,
        summarySpots: [],
        summaryDistanceText: '',
        summaryHasChecked: false,
        images: []
      });

      let rawDays = [];
      if (tripId) {
        try {
          const res = await api.trips.days(tripId);
          rawDays = Array.isArray(res) ? res : [];
        } catch (err) {
          rawDays = [];
        }
      }
      if (this._destroyed || token !== this._initToken) return;

      const day = pickDay(rawDays, propDay || ctx.day, mode, dayId, itemId, ctx.dayLabel);

      if (mode === 'checkin') {
        let found = null;
        if (day && itemId) found = day.items.find(it => String(it.id) === String(itemId)) || null;
        if (!found && propItem) found = normalizeItem(propItem);
        const item = found || null;
        const resolvedId = String((item && item.id) || itemId || '');
        if (!resolvedId) {
          this.setData({ loading: false, loadError: '缺少打卡地点信息' });
          return;
        }
        this._checkinItemId = resolvedId;
        if (item && geo.isValidPoint({ lat: item.lat, lng: item.lng })) {
          this._targetCoord = { lat: item.lat, lng: item.lng };
        }
        const label = day ? 'D' + day.index : (ctx.dayLabel || '');
        const subParts = [city, label, item && item.time].filter(Boolean);
        this.setData({
          loading: false,
          itemName: (item && item.name) || '到达打卡',
          checkinSub: subParts.join(' · '),
          note: String((item && item.checkin_note) || '').slice(0, MAX_NOTE),
          existingImageCount: item && item.rawImages ? item.rawImages.length : 0,
          checkedInAt: (item && item.checked_in_at) || '',
          checkedLabel: formatTimeLabel(item && item.checked_in_at)
        });
        this.locate();
        return;
      }

      // 单日结营总结
      const allItems = day ? day.items.filter(it => it && it.name) : [];
      const checked = allItems.filter(it => it.checked_in_at);
      const source = checked.length ? checked : allItems;
      const label = day ? 'D' + day.index : (ctx.dayLabel || '');
      const displayCity = city || ctx.tripName || '';

      const autoImages = [];
      source.forEach(it => {
        (it.rawImages || []).forEach(u => {
          if (autoImages.length < MAX_IMAGES && autoImages.indexOf(u) < 0) autoImages.push(u);
        });
      });

      let totalMeters = 0;
      let lastPoint = null;
      source.forEach(it => {
        const point = { lat: it.lat, lng: it.lng };
        if (!geo.isValidPoint(point)) return;
        if (lastPoint) {
          const d = geo.haversineMeters(lastPoint, point);
          if (d) totalMeters += d;
        }
        lastPoint = point;
      });
      const distanceText = totalMeters > 0 ? geo.formatMeters(totalMeters) : '';
      const names = source.map(it => it.name).filter(Boolean).join(' → ');
      const lines = [];
      lines.push(checked.length
        ? '今天共打卡了 ' + checked.length + '/' + allItems.length + ' 个地点：'
        : '今日行程路线：');
      if (names) lines.push(names);
      if (distanceText) lines.push('全程约 ' + distanceText);
      source.filter(it => it.checkin_note).forEach(it => {
        lines.push('· ' + it.name + '：' + it.checkin_note);
      });
      const title = ((displayCity ? displayCity + ' ' : '') + (label || '今日') + ' 结营总结').slice(0, 40);
      const spots = allItems.map(it => ({
        key: it.id || it.name,
        name: it.name,
        checked: !!it.checked_in_at,
        note: it.checkin_note || ''
      }));

      this._dayId = day ? day.id : dayId;
      if (!this._dayId) {
        this.setData({ loading: false, loadError: '未能确定要总结的日期，请返回行程页重试' });
        return;
      }

      this.setData({
        loading: false,
        summaryTitle: title,
        summaryContent: lines.join('\n'),
        summaryTags: '结营总结',
        summaryChecked: checked.length,
        summaryTotal: allItems.length,
        summarySpots: spots,
        summaryDistanceText: distanceText,
        summaryHasChecked: checked.length > 0,
        images: autoImages.map(u => ({ raw: u, url: api.resolveUrl(u) }))
      });
    },

    retryLoad() {
      this._initSig = '';
      this._initReady = false;
      return this.initSheet();
    },

    locate() {
      if (this.data.locating) return;
      if (typeof wx.getLocation !== 'function') {
        this.setData({ locating: false, location: null, locationText: '当前环境不支持定位，可直接手动打卡' });
        return;
      }
      this.setData({ locating: true, locationText: '' });
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          if (this._destroyed) return;
          const loc = { lat: Number(res.latitude), lng: Number(res.longitude) };
          let text = '已获取当前位置';
          if (this._targetCoord) {
            const meters = geo.haversineMeters(loc, this._targetCoord);
            if (Number.isFinite(meters)) {
              text = meters <= geo.ARRIVE_RADIUS_M
                ? '已到达景点附近（约 ' + meters + ' 米）'
                : '距景点约 ' + geo.formatMeters(meters);
            }
          }
          this.setData({ locating: false, location: loc, locationText: text });
        },
        fail: (err) => {
          if (this._destroyed) return;
          const msg = String((err && err.errMsg) || '');
          const denied = /deny|denied|auth/i.test(msg);
          this.setData({
            locating: false,
            location: null,
            locationText: denied ? '未授权定位，可直接手动打卡' : '定位失败，可直接手动打卡'
          });
        }
      });
    },

    onInput(e) {
      const key = e.currentTarget.dataset.key;
      if (!key) return;
      this.setData({ [key]: e.detail.value });
    },

    onShareChange(e) {
      this.setData({ share: !!e.detail.value });
    },

    async chooseImages() {
      if (this.data.uploading || this.data.submitting) return;
      const remain = MAX_IMAGES - this.data.images.length;
      if (remain <= 0) {
        wx.showToast({ title: '最多上传 6 张图片', icon: 'none' });
        return;
      }
      let res;
      try {
        res = await new Promise((resolve, reject) => {
          wx.chooseMedia({
            count: remain,
            mediaType: ['image'],
            sourceType: ['album', 'camera'],
            sizeType: ['compressed'],
            success: resolve,
            fail: reject
          });
        });
      } catch (err) {
        const msg = String((err && (err.errMsg || err.message)) || '');
        if (msg.indexOf('cancel') < 0) wx.showToast({ title: '选择图片失败', icon: 'none' });
        return;
      }
      const files = (res && res.tempFiles) || [];
      if (!files.length) return;
      this.setData({ uploading: true });
      try {
        if (!auth.getToken()) await auth.login();
        const next = this.data.images.slice();
        for (let i = 0; i < files.length; i += 1) {
          const tempPath = files[i] && files[i].tempFilePath;
          if (!tempPath) continue;
          const dataUrl = await imageToDataUrl(tempPath);
          const uploaded = await api.uploads.image(dataUrl);
          if (uploaded && uploaded.url && next.length < MAX_IMAGES) {
            next.push({ raw: uploaded.url, url: api.resolveUrl(uploaded.url) });
          }
        }
        if (this._destroyed) return;
        this.setData({ images: next, uploading: false });
      } catch (err) {
        if (this._destroyed) return;
        this.setData({ uploading: false });
        wx.showToast({ title: (err && err.message) || '图片上传失败', icon: 'none' });
      }
    },

    removeImage(e) {
      const idx = Number(e.currentTarget.dataset.index);
      const list = this.data.images.slice();
      if (!Number.isFinite(idx) || idx < 0 || idx >= list.length) return;
      list.splice(idx, 1);
      this.setData({ images: list });
    },

    previewImage(e) {
      const idx = Number(e.currentTarget.dataset.index) || 0;
      const urls = this.data.images.map(x => x.url).filter(Boolean);
      if (urls.length) wx.previewImage({ urls, current: urls[idx] || urls[0] });
    },

    emitDone(detail) {
      const payload = detail || {};
      this.triggerEvent('success', payload);
      this.triggerEvent('submit-success', payload);
      this.triggerEvent('close', payload);
      this.triggerEvent('close-sheet', payload);
    },

    onClose() {
      this.triggerEvent('close');
      this.triggerEvent('close-sheet');
    },

    onMaskTap() {
      this.onClose();
    },

    noop() {},

    async submitCheckin() {
      if (this.data.submitting || this.data.uploading) return;
      const itemId = this._checkinItemId;
      if (!itemId) {
        wx.showToast({ title: '缺少打卡地点信息', icon: 'none' });
        return;
      }
      const payload = {
        note: String(this.data.note || '').trim(),
        images: this.data.images.map(x => x.raw).filter(Boolean),
        share_to_square: !!this.data.share
      };
      if (this.data.location) {
        payload.lat = this.data.location.lat;
        payload.lng = this.data.location.lng;
      }
      this.setData({ submitting: true });
      try {
        if (!auth.getToken()) await auth.login();
        const res = await api.trips.checkin(itemId, payload);
        const app = getApp();
        if (app && app.globalData) app.globalData.postsDirty = true;
        if (this._destroyed) return;
        const item = (res && res.item) || null;
        const post = (res && res.post) || null;
        this.setData({ submitting: false });
        wx.showToast({ title: post ? '打卡成功，已分享' : '打卡成功', icon: 'success' });
        this.emitDone({ item, post });
      } catch (err) {
        if (this._destroyed) return;
        this.setData({ submitting: false });
        wx.showToast({ title: (err && err.message) || '打卡失败，请重试', icon: 'none' });
      }
    },

    onUncheck() {
      if (this.data.submitting) return;
      const itemId = this._checkinItemId;
      if (!itemId) return;
      wx.showModal({
        title: '取消打卡',
        content: '取消后该地点会恢复为「待前往」，已发布的广场帖子会保留。',
        confirmText: '取消打卡',
        confirmColor: '#A63A2E',
        success: async (r) => {
          if (!r.confirm) return;
          this.setData({ submitting: true });
          try {
            if (!auth.getToken()) await auth.login();
            const res = await api.trips.uncheckin(itemId);
            if (this._destroyed) return;
            this.setData({ submitting: false });
            wx.showToast({ title: '已取消打卡', icon: 'none' });
            this.emitDone({ item: (res && res.item) || null, post: null });
          } catch (err) {
            if (this._destroyed) return;
            this.setData({ submitting: false });
            wx.showToast({ title: (err && err.message) || '取消打卡失败', icon: 'none' });
          }
        }
      });
    },

    async submitSummary() {
      if (this.data.submitting || this.data.uploading) return;
      const dayId = this._dayId;
      if (!dayId) {
        wx.showToast({ title: '缺少日期信息，请返回重试', icon: 'none' });
        return;
      }
      const title = String(this.data.summaryTitle || '').trim();
      const content = String(this.data.summaryContent || '').trim();
      const images = this.data.images.map(x => x.raw).filter(Boolean);
      if (!title) {
        wx.showToast({ title: '请填写标题', icon: 'none' });
        return;
      }
      if (!content && !images.length) {
        wx.showToast({ title: '请填写总结内容或添加图片', icon: 'none' });
        return;
      }
      this.setData({ submitting: true });
      try {
        if (!auth.getToken()) await auth.login();
        const post = await api.trips.publishDaySummary(dayId, {
          title,
          content,
          tags: String(this.data.summaryTags || '').trim(),
          images
        });
        const app = getApp();
        if (app && app.globalData) app.globalData.postsDirty = true;
        if (this._destroyed) return;
        this.setData({ submitting: false });
        wx.showToast({ title: '已分享到好去处', icon: 'success' });
        this.emitDone({ item: null, post: post || null });
        if (post && post.id) {
          const postId = post.id;
          setTimeout(() => {
            nav.navigateTo({ url: '/subpages/post-detail/post-detail?id=' + encodeURIComponent(postId) });
          }, 350);
        }
      } catch (err) {
        if (this._destroyed) return;
        this.setData({ submitting: false });
        wx.showToast({ title: (err && err.message) || '发布失败，请重试', icon: 'none' });
      }
    }
  }
});