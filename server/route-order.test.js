// route-order 单测 —— 只测纯函数，不碰数据库
// 运行：node server/route-order.test.js
const {
  haversine, pathLength, nearestNeighbor, twoOpt, optimizeOrder
} = require('./route-order');

let pass = 0;
let fail = 0;

function t(name, cond, extra) {
  if (cond) { pass += 1; console.log('  ✓', name, extra || ''); }
  else { fail += 1; console.log('  ✗', name, extra || ''); }
}

// 真实坐标（贵阳），用来验证算法在真实尺度上的行为
const SPOTS = {
  jiaxiu: { id: 1, name: '甲秀楼', lat: 26.5691, lng: 106.7076 },
  qianling: { id: 2, name: '黔灵山公园', lat: 26.5868, lng: 106.7025 },
  qingyan: { id: 3, name: '青岩古镇', lat: 26.3342, lng: 106.6833 },
  north: { id: 4, name: '贵阳北站', lat: 26.6187, lng: 106.6398 },
  riverside: { id: 5, name: '河滨公园', lat: 26.5620, lng: 106.7110 }
};

console.log('\n[1] 球面距离');
{
  const d = haversine(SPOTS.jiaxiu, SPOTS.qianling);
  t('甲秀楼 → 黔灵山约 2.0km', d > 1.9 && d < 2.2, d.toFixed(3) + ' km');
  t('同一点距离为 0', haversine(SPOTS.jiaxiu, SPOTS.jiaxiu) === 0);
  t('距离对称', Math.abs(haversine(SPOTS.jiaxiu, SPOTS.qingyan) - haversine(SPOTS.qingyan, SPOTS.jiaxiu)) < 1e-9);
  const far = haversine(SPOTS.qingyan, SPOTS.north);
  t('青岩古镇 → 贵阳北站约 32km', far > 30 && far < 34, far.toFixed(2) + ' km');
}

console.log('\n[2] 路径长度');
{
  const pts = [SPOTS.jiaxiu, SPOTS.qianling, SPOTS.qingyan];
  const len = pathLength(pts);
  const manual = haversine(SPOTS.jiaxiu, SPOTS.qianling) + haversine(SPOTS.qianling, SPOTS.qingyan);
  t('等于相邻段之和', Math.abs(len - manual) < 1e-9, len.toFixed(2) + ' km');
  t('单点为 0', pathLength([SPOTS.jiaxiu]) === 0);
  t('空数组为 0', pathLength([]) === 0);
}

console.log('\n[3] 最近邻构造');
{
  const shuffled = [SPOTS.jiaxiu, SPOTS.north, SPOTS.riverside, SPOTS.qianling];
  const nn = nearestNeighbor(shuffled, 0);
  t('长度不变', nn.length === shuffled.length);
  t('起点保持第一个', nn[0].id === SPOTS.jiaxiu.id);
  t('无重复点', new Set(nn.map(p => p.id)).size === shuffled.length);
  t('不劣于原始顺序', pathLength(nn) <= pathLength(shuffled) + 1e-9,
    pathLength(shuffled).toFixed(2) + ' → ' + pathLength(nn).toFixed(2));
}

console.log('\n[4] 2-opt 消除交叉');
{
  // 故意交叉：甲秀楼 → 青岩(南) → 黔灵山(北) → 河滨(南)，绕两趟
  const crossed = [SPOTS.jiaxiu, SPOTS.qingyan, SPOTS.qianling, SPOTS.riverside];
  const fixed = twoOpt(crossed);
  t('总里程下降', pathLength(fixed) < pathLength(crossed) - 1e-6,
    pathLength(crossed).toFixed(2) + ' → ' + pathLength(fixed).toFixed(2));
  t('点数不变', fixed.length === crossed.length);
  t('起点不动', fixed[0].id === crossed[0].id);
}

console.log('\n[5] optimizeOrder 整体行为');
{
  const messy = [SPOTS.jiaxiu, SPOTS.qingyan, SPOTS.north, SPOTS.qianling, SPOTS.riverside];
  const r = optimizeOrder(messy);
  t('有改进', r.after < r.before, r.before.toFixed(2) + ' → ' + r.after.toFixed(2) + ' km');
  t('saved 与差值一致', Math.abs(r.saved - (r.before - r.after)) < 1e-9, '省 ' + r.saved.toFixed(2) + ' km');
  t('changed 为真', r.changed === true);
  t('起点仍是甲秀楼', r.order[0].id === SPOTS.jiaxiu.id);
  t('不丢点', r.order.length === messy.length);
  t('positioned/skipped 正确', r.positioned === 5 && r.skipped === 0);

  // 幂等：已优化过的顺序再优化一次，不应再变
  const again = optimizeOrder(r.order);
  t('幂等：二次优化不再改进', Math.abs(again.after - r.after) < 1e-9,
    again.after.toFixed(3) + ' vs ' + r.after.toFixed(3));
  t('幂等：顺序完全一致',
    again.order.map(x => x.id).join(',') === r.order.map(x => x.id).join(','));
}

console.log('\n[6] 边界情况');
{
  const one = optimizeOrder([SPOTS.jiaxiu]);
  t('单点不报错', one.positioned === 1 && one.saved === 0);

  const two = optimizeOrder([SPOTS.jiaxiu, SPOTS.qingyan]);
  t('两点原样返回', two.order[1].id === SPOTS.qingyan.id && two.changed === false);

  // 无坐标的点要沉底且保持相对顺序
  const mixed = [
    { id: 10, name: '手输地点 A', lat: null, lng: null },
    SPOTS.jiaxiu,
    { id: 12, name: '零坐标占位', lat: 0, lng: 0 },
    { id: 11, name: '手输地点 B' },
    SPOTS.qingyan,
    SPOTS.qianling
  ];
  const m = optimizeOrder(mixed);
  const tail = m.order.slice(-3).map(x => x.id);
  t('无坐标与(0,0)沉底且保持相对顺序', tail[0] === 10 && tail[1] === 12 && tail[2] === 11, tail.join(','));
  t('skipped 统计正确', m.skipped === 3 && m.positioned === 3);

  const none = optimizeOrder([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
  t('全无坐标不报错', none.before === 0 && none.after === 0 && none.positioned === 0);
  t('全无坐标保持原序', none.order.map(x => x.id).join(',') === '1,2');

  t('空数组不报错', optimizeOrder([]).order.length === 0);
  t('非数组入参不报错', optimizeOrder(null).order.length === 0);
}

console.log('\n[7] 时段角色锚点与时间重排（避免早餐排在最后/住宿排在中间/时间乱序）');
{
  const scrambled = [
    { id: 101, time: '09:00', name: '厦门园林植物园', category: '景点', lat: 24.4477, lng: 118.1092 },
    { id: 102, time: '12:00', name: '临家闽南菜', category: '餐饮', lat: 24.4242, lng: 118.1247 },
    { id: 103, time: '',      name: '观海长廊', category: '景点', lat: 24.4408, lng: 118.0762 },
    { id: 104, time: '19:30', name: '白鹭洲公园', category: '景点', note: '音乐喷泉夜景', lat: 24.4737, lng: 118.0917 },
    { id: 105, time: '16:30', name: '筼筜湖', category: '景点', lat: 24.4757, lng: 118.0942 },
    { id: 106, time: '21:00', name: '白鹭洲片区酒店', category: '住宿', lat: 24.6301, lng: 118.2101 },
    { id: 107, time: '14:00', name: '厦门山海健康步道', category: '景点', lat: 24.4811, lng: 118.0782 },
    { id: 108, time: '07:30', name: '酒店早餐', category: '餐饮', note: '含早房型', lat: 24.4566, lng: 118.0762 },
    { id: 109, time: '18:00', name: '阿忠食坊大排档', category: '餐饮', lat: 24.4719, lng: 118.1094 }
  ];
  const res = optimizeOrder(scrambled);
  const idx = id => res.order.findIndex(x => x.id === id);
  t('早餐固定排在首位', res.order[0].id === 108 && res.order[0].time === '07:30', res.order[0].name);
  t('住宿固定排在末尾', res.order[res.order.length - 1].id === 106 && res.order[res.order.length - 1].time === '21:00', res.order[res.order.length - 1].name);
  t('午餐在早餐之后、下午景点之前', idx(108) < idx(102) && idx(102) < idx(105) && idx(102) < idx(107));
  t('晚餐在下午景点之后、夜景之前', idx(105) < idx(109) && idx(107) < idx(109) && idx(109) < idx(104));
  t('无时间但有坐标的景点不会掉到住宿后面', idx(103) < idx(106));
  const timed = res.order.filter(x => x.time).map(x => x.time);
  const sortedTimed = timed.slice().sort();
  t('有时间的条目整体按时间升序排列', timed.join(',') === sortedTimed.join(','), timed.join(' → '));

  // 二次优化幂等
  const again = optimizeOrder(res.order);
  t('含锚点场景二次优化幂等', again.order.map(x => x.id).join(',') === res.order.map(x => x.id).join(',') && !again.changed);

  // 下午两景点交换顺序时，时间应跟着升序重排
  const afternoonSwap = [
    { id: 201, time: '12:00', name: '午餐店', category: '餐饮', lat: 24.45, lng: 118.08 },
    { id: 202, time: '14:00', name: '远点A', category: '景点', lat: 24.50, lng: 118.12 },
    { id: 203, time: '16:30', name: '近点B', category: '景点', lat: 24.452, lng: 118.081 },
    { id: 204, time: '18:00', name: '晚餐店', category: '餐饮', lat: 24.502, lng: 118.121 }
  ];
  const sw = optimizeOrder(afternoonSwap);
  t('下午顺路重排后时间跟随升序重算',
    sw.order[1].id === 203 && sw.order[1].time === '14:00' && sw.order[2].id === 202 && sw.order[2].time === '16:30',
    sw.order.map(x => `${x.time} ${x.name}`).join(' | '));
}

console.log('\n结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
