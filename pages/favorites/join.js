// 景点搜索和详情页共用同一个日期选择器及提交流程。
const model = require('./model');
const nav = require('../../utils/nav');
const { pickActiveTrip } = require('../../utils/trip');
const { todayStr } = require('../../utils/date');

// 自定义底栏是独立层，不能只依靠页面内的 z-index。
function setBar(page, joinOpen) {
  const bar = typeof page.getTabBar === 'function' && page.getTabBar();
  if (bar) bar.setData({ joinOpen });
}

const cityOf = row => String(row && row.city || '').trim().replace(/市$/, '');
const initial = () => ({
    joinVisible: false,
    joinLoading: false,
    joinError: '',
    dayLoading: false,
    dayError: '',
    dayHint: '',
    cityWarning: '',
    trips: [],
    tripNames: [],
    tripIndex: 0,
    days: [],
    selectedDayId: '',
    submitting: false
});
const methods = {
  createTrip() {
    const spot = this.joinSpot || this.data.spot;
    if (!spot) return;
    const city = spot.city;
    this.pendingSpot = spot;
    this.closeJoin();
    nav.navigateTo({
      url: '/subpages/trip-edit/trip-edit' + (city ? '?city=' + encodeURIComponent(city) : ''),
      events: { tripCreated: result => {
        this.joinTarget = { tripId: (result && result.id) || getApp().globalData.currentTripId };
        this.resumeJoin = true;
      } }
    });
  },

  async openJoin() {
    const spot = this.pendingSpot || this.joinSpot || this.data.spot;
    this.pendingSpot = null;
    if (!spot || this.data.joinLoading || this.data.submitting) return;
    const request = {};
    this.joinRequest = request;
    this.joinSpot = spot;
    setBar(this, true);
    this.setData({
      joinVisible: true,
      joinSpotName: spot.name,
      joinLoading: true,
      joinError: '',
      dayLoading: false,
      dayError: '',
      dayHint: '',
      trips: [],
      tripNames: [],
      days: [],
      selectedDayId: ''
    });
    try {
      const { trips } = await model.getTripChoices();
      if (this.unloaded || this.joinRequest !== request) return;
      const tripNames = trips.map(t => t.name + (t.past ? ' · 已结束' : ''));
      this.setData({ trips, tripNames, joinLoading: false });
      if (!trips.length) return;
      const current = getApp().globalData.currentTripId;
      const explicit = this.joinTarget && this.joinTarget.tripId;
      const preferred = trips.find(t => t.id === String(explicit));
      if (explicit && !preferred) {
        this.joinTarget = null;
        this.setData({ joinError: '原行程已不存在，请重试并重新选择行程' });
        return;
      }
      const sameCity = trips.filter(t => cityOf(spot) && cityOf(t) === cityOf(spot));
      const candidates = sameCity.length ? sameCity : trips;
      const active = candidates.filter(t => !t.past);
      const trip = preferred || pickActiveTrip(active.length ? active : candidates, current);
      await this.selectTrip(trips.indexOf(trip));
    } catch (error) {
      if (this.unloaded || this.joinRequest !== request) return;
      this.setData({ joinLoading: false, joinError: '行程暂不可用，请重试' });
    }
  },

  async selectTrip(index) {
    const trip = this.data.trips[index];
    if (!trip || this.data.submitting) return;
    const spot = this.joinSpot;
    const request = {};
    this.dayRequest = request;
    const cityWarning = cityOf(trip) && cityOf(spot) && cityOf(trip) !== cityOf(spot)
      ? '景点在' + spot.city + '，当前行程目的地为' + trip.city : '';
    this.setData({ tripIndex: index, days: [], cityWarning, dayLoading: true,
      dayError: '', dayHint: '', selectedDayId: '' });
    try {
      const days = await model.getDayChoices(trip.id, spot);
      if (this.unloaded || this.dayRequest !== request) return;
      const target = this.joinTarget || {};
      const targetId = trip.id === String(target.tripId) && target.dayId;
      const today = todayStr();
      const day = targetId ? days.find(d => d.id === String(targetId))
        : days.find(d => !d.date || d.date >= today);
      // 不要因为指定日期已经有该景点，自动把它挪到另一天。
      const available = days.some(d => !d.joined);
      let dayHint = '';
      if (targetId && !day) dayHint = '原日期已变更，请重新选择';
      else if (day && day.joined && available) dayHint = '该日期已加入，如需再次安排请另选日期';
      const selectedDayId = day && !day.joined && !cityWarning && (targetId || !trip.past) ? day.id : '';
      this.setData({ days, dayLoading: false, dayHint, available, selectedDayId });
    } catch (error) {
      if (this.unloaded || this.dayRequest !== request) return;
      this.setData({ dayLoading: false, dayError: '日期读取失败，请重试或切换行程' });
    }
  },

  retryDays() { return this.selectTrip(this.data.tripIndex); },

  changeTrip(event) {
    return this.selectTrip(Number(event.detail.value));
  },

  selectDay(event) {
    const id = event.currentTarget.dataset.id;
    const day = this.data.days.find(item => item.id === id);
    if (day && !day.joined && !this.data.submitting) this.setData({ selectedDayId: id, dayHint: '' });
  },

  async confirmJoin() {
    const { selectedDayId, submitting, days } = this.data;
    const spot = this.joinSpot;
    const day = days.find(d => d.id === selectedDayId && !d.joined);
    if (!spot || !day || submitting) return;
    const trip = this.data.trips[this.data.tripIndex];
    if (!trip) return;
    this.setData({ submitting: true });
    try {
      const added = await model.joinTrip(spot, trip.id, selectedDayId);
      if (this.unloaded) return;
      setBar(this, false);
      this.setData({ joinVisible: false });
      this.joinSpot = null;
      getApp().globalData.currentTripId = trip.id;
      const title = added ? '已加入「' + trip.name + '」 · ' + day.label : '该日期已加入';
      wx.showToast({ title, icon: 'none', duration: 2200 });
      this.joinTarget = { tripId: trip.id, dayId: selectedDayId };
      // 仅在从行程进来时回到原页。常规「发现」保留搜索结果，方便继续添加。
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      for (let i = pages.length - 2; i >= 0; i--) {
        const parent = pages[i];
        if (parent.route === 'subpages/trip-places/trip-places') continue;
        if (parent.route === 'subpages/trip-detail/trip-detail' && String(parent.tripId) === trip.id) {
          parent.pendingDayId = selectedDayId;
          nav.navigateBack({ delta: pages.length - 1 - i });
        }
        break;
      }
    } catch (error) {
      wx.showToast({ title: error.message || '加入失败，请重试', icon: 'none' });
    } finally {
      if (!this.unloaded) this.setData({ submitting: false });
    }
  },

  closeJoin() {
    if (this.data.submitting) return;
    setBar(this, false);
    this.joinRequest = null;
    this.dayRequest = null;
    this.joinSpot = null;
    this.setData({ joinVisible: false, joinLoading: false });
  },

  noop() {}
};
module.exports = { initial, methods };
