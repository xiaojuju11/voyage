// 单日多点路线排序 —— 最近邻构造 + 2-opt 改进
//
// 用途：一天里排了 4~6 个地点时，用户按灵感加的顺序往往来回折返。
// 这里在「只重排顺序、不改内容」的前提下把走法压短，属于 TSP 路径问题的近似解：
//   1) 最近邻（Nearest Neighbor）：从起点出发每次去最近的点，O(n²)，结果粗糙但稳定；
//   2) 2-opt：反复反转一段子路径消除交叉，直到没有改进或达到迭代上限。
// 为什么不上蚁群/遗传算法：一天的景点通常不超过 8 个，2-opt 已能拿到接近最优解，
// 而且随机性为零 —— 同样的输入永远得到同样的顺序，用户不会觉得「多点一次就变了」。

const EARTH_KM = 6371;
const MAX_ITER = 60;          // 2-opt 外层迭代上限，防止病态输入死循环
const EPS = 1e-9;             // 距离改进判定的浮点容差（公里）

const toRad = deg => (deg * Math.PI) / 180;

// 球面距离（公里）。用 haversine 而不是平面勾股：跨纬度的城市差别很大，且不需要投影。
function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// 开放路径总长：不算回到起点（一天的行程是线性的，最后回到酒店是额外一段）
function pathLength(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) sum += haversine(points[i - 1], points[i]);
  return sum;
}

const dist = (a, b) => haversine(a, b);

// 最近邻：从 startIdx 指定的点出发，每次挑最近的未访问点
function nearestNeighbor(points, startIdx = 0) {
  if (points.length <= 2) return points.slice();
  const n = points.length;
  const used = new Array(n).fill(false);
  const order = [startIdx];
  used[startIdx] = true;

  for (let step = 1; step < n; step += 1) {
    const cur = points[order[order.length - 1]];
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < n; j += 1) {
      if (used[j]) continue;
      const d = dist(cur, points[j]);
      if (d < bestD) { bestD = d; best = j; }
    }
    order.push(best);
    used[best] = true;
  }
  return order.map(i => points[i]);
}

// 2-opt：反转 route[i..k] 段，若边界两条边变短就接受。
// 开放路径（最后一点后面没有边），所以 k 到 n-1 时只比较前半段边界。
// 索引 0 固定为出发点（用户排的第一个点通常是酒店或车站），从 i=1 开始反转，
// 这样既保住起点，又保证 a=r[i-1] 永远存在。
function twoOpt(route) {
  const n = route.length;
  if (n < 4) return route.slice();
  const r = route.slice();
  let improved = true;
  let iter = 0;

  while (improved && iter < MAX_ITER) {
    improved = false;
    iter += 1;
    for (let i = 1; i < n - 1; i += 1) {
      for (let k = i + 1; k < n; k += 1) {
        const a = r[i - 1];
        const b = r[i];
        const c = r[k];
        const d = k + 1 < n ? r[k + 1] : null;

        const before = dist(a, b) + (d ? dist(c, d) : 0);
        const after = dist(a, c) + (d ? dist(b, d) : 0);
        if (after < before - EPS) {
          // 反转 i..k
          let lo = i;
          let hi = k;
          while (lo < hi) {
            const tmp = r[lo];
            r[lo] = r[hi];
            r[hi] = tmp;
            lo += 1;
            hi -= 1;
          }
          improved = true;
        }
      }
    }
  }
  return r;
}

// 坐标解析：null / undefined / 空串都算「没有坐标」。
// 不能直接 Number(v) —— Number(null) 和 Number('') 都是 0，
// 会把没坐标的安排误判成赤道本初子午线，排序时所有点白白绕过去一趟。
function toCoord(v, max) {
  if (v === null || v === undefined || v === '') return null;
  const num = Number(v);
  if (!Number.isFinite(num) || Math.abs(num) > max) return null;
  return num;
}

function hasValidCoord(it) {
  const lat = toCoord(it && it.lat, 90);
  const lng = toCoord(it && it.lng, 180);
  return lat !== null && lng !== null && !(lat === 0 && lng === 0);
}

function parseTimeMinutes(raw) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function classifyRole(it) {
  const cat = String((it && it.category) || '').trim();
  const text = String((it && it.name) || '') + ' ' + String((it && it.note) || '');
  const mins = parseTimeMinutes(it && it.time);

  if (cat === '住宿') return 'stay';
  if (/早餐|早饭|早点|早茶|含早/.test(text)) return 'breakfast';
  if (/午餐|午饭|中餐/.test(text)) return 'lunch';
  if (/晚餐|晚饭|宵夜|夜宵/.test(text)) return 'dinner';
  if (cat === '餐饮') {
    if (mins !== null && mins < 10 * 60) return 'breakfast';
    if (mins !== null && mins >= 11 * 60 && mins < 14 * 60) return 'lunch';
    if (mins !== null && mins >= 17 * 60 && mins < 22 * 60) return 'dinner';
  }
  if ((/夜景|夜游|灯光秀|音乐喷泉|夜场/.test(text) && (mins === null || mins >= 17 * 60)) ||
      (mins !== null && mins >= 19 * 60 && !/住宿/.test(cat))) {
    return 'night';
  }
  return 'day';
}

function sortByTimeStable(list) {
  return list
    .map((it, idx) => ({ it, idx, mins: parseTimeMinutes(it && it.time) }))
    .sort((a, b) => {
      if (a.mins !== null && b.mins !== null && a.mins !== b.mins) return a.mins - b.mins;
      if (a.mins !== null && b.mins === null) return -1;
      if (a.mins === null && b.mins !== null) return 1;
      return a.idx - b.idx;
    })
    .map(x => x.it);
}

// 阶段内按「衔接前后锚点」做最近邻 + 2-opt
function optimizeSegment(items, prevAnchor, nextAnchor) {
  const withCoord = [];
  const withoutCoord = [];
  items.forEach((it) => {
    if (hasValidCoord(it)) {
      withCoord.push({ ...it, lat: toCoord(it.lat, 90), lng: toCoord(it.lng, 180) });
    } else {
      withoutCoord.push(it);
    }
  });
  if (withCoord.length < 2) return withCoord.concat(withoutCoord);

  // 若有前一个锚点，选择离它最近的起点；否则从当前第一个点出发
  let startIdx = 0;
  if (prevAnchor && hasValidCoord(prevAnchor)) {
    let bestD = Infinity;
    withCoord.forEach((p, i) => {
      const d = dist(prevAnchor, p);
      if (d < bestD) { bestD = d; startIdx = i; }
    });
  }

  let route = withCoord.length < 3
    ? (startIdx === 0 ? withCoord.slice() : [withCoord[startIdx]].concat(withCoord.filter((_, i) => i !== startIdx)))
    : twoOpt(nearestNeighbor(withCoord, startIdx));

  // 若本段只有 2 个点且前后锚点明确，选总衔接距离更短的排列方向
  if (route.length === 2 && prevAnchor && nextAnchor && hasValidCoord(prevAnchor) && hasValidCoord(nextAnchor)) {
    const keep = dist(prevAnchor, route[0]) + dist(route[1], nextAnchor);
    const flip = dist(prevAnchor, route[1]) + dist(route[0], nextAnchor);
    if (flip < keep - EPS) route = [route[1], route[0]];
  } else if (route.length >= 2 && nextAnchor && hasValidCoord(nextAnchor) && (!prevAnchor || !hasValidCoord(prevAnchor))) {
    // 无前锚点但有后锚点时，若反转后更顺路且接近后锚点则反转
    const keep = dist(route[route.length - 1], nextAnchor);
    const flip = dist(route[0], nextAnchor);
    if (flip < keep - EPS) route = route.slice().reverse();
  }

  return route.concat(withoutCoord);
}

// 重排后把本段内原本有时间的条目按升序重新分配时间，保持时间轴从早到晚合理递增
function reassignTimesInSegment(items) {
  const timedIndices = [];
  const times = [];
  items.forEach((it, idx) => {
    const mins = parseTimeMinutes(it && it.time);
    if (mins !== null) {
      timedIndices.push(idx);
      times.push({ raw: String(it.time).trim(), mins });
    }
  });
  if (times.length < 2) return items;
  times.sort((a, b) => a.mins - b.mins);
  const out = items.slice();
  timedIndices.forEach((itemIdx, k) => {
    if (out[itemIdx].time !== times[k].raw) {
      out[itemIdx] = { ...out[itemIdx], time: times[k].raw };
    }
  });
  return out;
}

function nearestPhaseDist(point, phaseItems) {
  const anchored = phaseItems.filter(hasValidCoord);
  if (!anchored.length) return Infinity;
  let best = Infinity;
  for (const p of anchored) {
    const d = dist(point, p);
    if (d < best) best = d;
  }
  return best;
}

// 有坐标的点参与排序，没坐标（用户手输、没解析出经纬度，或 (0, 0) 无效占位坐标）的原样沉到对应阶段末尾，
// 保持它们彼此之间的相对顺序 —— 不能因为「算不出距离」就把用户的安排丢掉。
// 若当天存在明确时段角色（早餐/午餐/晚餐/夜景/住宿），按「早餐 → 上午 → 午餐 → 下午 → 晚餐 → 夜景 → 住宿」
// 分段优化并重排各段内时间，杜绝「早餐排到晚上」「住宿排到中午」「时间乱序」；
// 若是纯景点列表（无时段锚点），保留原有「固定起点 + 最近邻 + 2-opt」行为。
function optimizeOrder(items) {
  const list = Array.isArray(items) ? items : [];
  const normalized = list.map((it) => {
    const lat = toCoord(it && it.lat, 90);
    const lng = toCoord(it && it.lng, 180);
    const valid = lat !== null && lng !== null && !(lat === 0 && lng === 0);
    return valid ? { ...it, lat, lng, _hasCoord: true } : { ...it, _hasCoord: false };
  });

  const origWithCoord = normalized.filter(it => it._hasCoord);
  const before = pathLength(origWithCoord);
  const roles = normalized.map(classifyRole);
  const hasAnchors = roles.some(r => r !== 'day');

  let finalOrder;
  if (!hasAnchors) {
    const withCoord = normalized.filter(it => it._hasCoord);
    const withoutCoord = normalized.filter(it => !it._hasCoord);
    const ordered = withCoord.length < 3
      ? withCoord
      : twoOpt(nearestNeighbor(withCoord, 0));
    finalOrder = reassignTimesInSegment(ordered).concat(withoutCoord);
  } else {
    const breakfast = [];
    const lunch = [];
    const dinner = [];
    const night = [];
    const stay = [];
    const morning = [];
    const afternoon = [];
    const untimedDay = [];

    const lunchMins = normalized
      .filter((_, i) => roles[i] === 'lunch')
      .map(it => parseTimeMinutes(it.time))
      .filter(v => v !== null);
    const dinnerMins = normalized
      .filter((_, i) => roles[i] === 'dinner')
      .map(it => parseTimeMinutes(it.time))
      .filter(v => v !== null);
    const splitLunch = lunchMins.length ? Math.min(...lunchMins) : 12 * 60 + 30;
    const splitDinner = dinnerMins.length ? Math.min(...dinnerMins) : 18 * 60;

    normalized.forEach((it, i) => {
      const role = roles[i];
      if (role === 'breakfast') { breakfast.push(it); return; }
      if (role === 'lunch') { lunch.push(it); return; }
      if (role === 'dinner') { dinner.push(it); return; }
      if (role === 'night') { night.push(it); return; }
      if (role === 'stay') { stay.push(it); return; }
      const mins = parseTimeMinutes(it.time);
      if (mins === null) {
        untimedDay.push(it);
      } else if (mins < splitLunch) {
        morning.push(it);
      } else if (mins < splitDinner || !dinner.length && mins < 19 * 60) {
        afternoon.push(it);
      } else {
        night.push(it);
      }
    });

    // 无时间但有坐标的景点按就近原则并入上午或下午，避免掉到住宿之后；无坐标的留在下午末尾
    untimedDay.forEach((it) => {
      if (!it._hasCoord) {
        afternoon.push(it);
        return;
      }
      if (morning.length && afternoon.length) {
        const dM = nearestPhaseDist(it, morning.concat(breakfast));
        const dA = nearestPhaseDist(it, afternoon.concat(lunch));
        if (dM <= dA) morning.push(it);
        else afternoon.push(it);
      } else if (morning.length || !lunch.length) {
        morning.push(it);
      } else {
        afternoon.push(it);
      }
    });

    const sortedBreakfast = sortByTimeStable(breakfast);
    const sortedLunch = sortByTimeStable(lunch);
    const sortedDinner = sortByTimeStable(dinner);
    const sortedStay = sortByTimeStable(stay);

    const optMorning = reassignTimesInSegment(optimizeSegment(
      morning,
      sortedBreakfast[sortedBreakfast.length - 1] || null,
      sortedLunch[0] || sortedDinner[0] || null
    ));
    const optAfternoon = reassignTimesInSegment(optimizeSegment(
      afternoon,
      sortedLunch[sortedLunch.length - 1] || optMorning.filter(x => x._hasCoord).slice(-1)[0] || null,
      sortedDinner[0] || sortedStay[0] || null
    ));
    const optNight = reassignTimesInSegment(optimizeSegment(
      night,
      sortedDinner[sortedDinner.length - 1] || optAfternoon.filter(x => x._hasCoord).slice(-1)[0] || null,
      sortedStay[0] || null
    ));

    finalOrder = sortedBreakfast
      .concat(optMorning, sortedLunch, optAfternoon, sortedDinner, optNight, sortedStay);
  }

  const cleaned = finalOrder.map(({ _hasCoord, ...rest }) => rest);
  const afterWithCoord = finalOrder.filter(it => it._hasCoord);
  const after = pathLength(afterWithCoord);
  const orderChanged = cleaned.some((it, i) => it.id !== list[i].id);
  const timeChanged = cleaned.some((it, i) => String(it.time || '') !== String((list[i] && list[i].time) || ''));

  return {
    order: cleaned,
    before,
    after,
    saved: Math.max(0, before - after),
    changed: orderChanged || timeChanged,
    orderChanged,
    timeChanged,
    positioned: origWithCoord.length,
    skipped: normalized.length - origWithCoord.length
  };
}

module.exports = {
  haversine,
  pathLength,
  nearestNeighbor,
  twoOpt,
  optimizeOrder
};
