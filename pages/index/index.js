// 首页 —— Owner: yzh
// 只改 pages/index/**；app.json / app.wxss / utils 一律不动。
// 行程数据放本地缓存，key 带自己代号前缀 yzh.，避免和其他模块的缓存撞车。
const TRIPS_KEY = 'yzh.trips';

const ENTRIES = [
  { title: '新建行程', desc: '目的地和日期', path: '/pages/trip-edit/trip-edit', icon: 'edit' },
  { title: '旅行日历', desc: '看清行程日期', path: '/pages/calendar/calendar', icon: 'cal' },
  { title: '出行清单', desc: '出发前不落东西', path: '/pages/checklist/checklist', icon: 'list' },
  { title: '备忘录', desc: '记下重要提醒', path: '/pages/notes/notes', icon: 'note' }
];

const TIPS = [
  '出发前把证件和车票放进随身小包，过安检会快很多。',
  '山区早晚温差大，多带一件薄外套总没错。',
  '把离线地图提前下好，路上没信号也不慌。',
  '行程别排太满，留半天空档给意外惊喜。',
  '酒店地址截图存进相册，深夜打车不用现翻。'
];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

// iOS 对 'YYYY-MM-DD' 解析不稳定，这里统一手动拆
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
    id: 'demo',
    name: '贵阳两日游',
    dest: '贵阳',
    startDate: isoOf(start),
    endDate: isoOf(end),
    transport: '高铁'
  };
}

function readTrip() {
  const list = wx.getStorageSync(TRIPS_KEY);
  if (list && list.length) return list[0];
  return defaultTrip();
}

function buildModel(raw) {
  const s = parseISO(raw.startDate);
  const e = parseISO(raw.endDate);
  const days = Math.max(1, daysBetween(s, e) + 1);
  const range = (s.getMonth() + 1) + '月' + s.getDate() + '日–' + (e.getMonth() + 1) + '月' + e.getDate() + '日';
  const today = midnight(new Date());
  let badge = '';
  if (today < midnight(s)) {
    badge = '还有' + daysBetween(today, s) + '天';
  } else if (today > midnight(e)) {
    badge = '已结束';
  } else {
    badge = '第' + (daysBetween(s, today) + 1) + '天';
  }
  return { name: raw.name, range: range, days: days, badge: badge };
}

Page({
  data: {
    entries: ENTRIES,
    trip: buildModel(defaultTrip()),
    tip: TIPS[0]
  },

  onLoad() {
    this.refresh();
  },

  onShow() {
    // 自定义 TabBar 高亮（首页 = 第 0 个）
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    this.refresh();
  },

  refresh() {
    const trip = buildModel(readTrip());
    const idx = new Date().getDate() % TIPS.length;
    this.setData({ trip: trip, tip: TIPS[idx] });
  },

  goPage(e) {
    const path = e.currentTarget.dataset.path;
    if (!path) return;
    wx.navigateTo({ url: path });
  },

  goTrips() {
    wx.switchTab({ url: '/pages/trips/trips' });
  }
});
