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

// 有坐标的点参与排序，没坐标（用户手输、没解析出经纬度，或 (0, 0) 无效占位坐标）的原样沉到最后，
// 保持它们彼此之间的相对顺序 —— 不能因为「算不出距离」就把用户的安排丢掉。
// 第一个有坐标的点固定为出发点，只优化它之后的顺序。
function optimizeOrder(items) {
  const list = Array.isArray(items) ? items : [];

  const withCoord = [];
  const withoutCoord = [];
  list.forEach((it) => {
    const lat = toCoord(it && it.lat, 90);
    const lng = toCoord(it && it.lng, 180);
    if (lat !== null && lng !== null && !(lat === 0 && lng === 0)) {
      withCoord.push({ ...it, lat, lng });
    } else {
      withoutCoord.push(it);
    }
  });

  const before = pathLength(withCoord);
  // 少于 3 个点没有优化空间（两点之间只有一种走法）
  const ordered = withCoord.length < 3
    ? withCoord
    : twoOpt(nearestNeighbor(withCoord, 0));
  const after = pathLength(ordered);

  return {
    order: ordered.concat(withoutCoord),
    before,
    after,
    saved: Math.max(0, before - after),
    changed: ordered.some((it, i) => it.id !== withCoord[i].id),
    positioned: withCoord.length,
    skipped: withoutCoord.length
  };
}

module.exports = {
  haversine,
  pathLength,
  nearestNeighbor,
  twoOpt,
  optimizeOrder
};
