'use strict';

// 零依赖 QR 码编码器 —— 只做「字节模式 + 纠错级别 M + 版本 1~10 自适应」。
//
// 为什么自己写：项目约定后端零依赖（不许装 npm 包），而分享海报需要一枚
// 能被相机识别的二维码。QR 是公开标准（ISO/IEC 18004），照着实现即可，
// 代码量约 350 行，比引入依赖更符合这个作业的约束。
//
// 只支持到版本 10（57×57，纠错 M 可容纳 213 字节）—— 我们的内容是一条
// 几十字符的分享链接，版本 3~5 就够，留到 10 是给长域名兜底。
//
// 输出：{ size, modules: Uint8Array(size*size), version, ecl, mask }
// modules[i*size+j] === 1 表示该模块为深色。

const ECL_M = 'M';

// 版本容量表（纠错级别 M）：[每块纠错码字数, [[块数, 每块数据码字数], ...]]
// 块大小不齐的版本（8/9/10）用两个 group 表示，前 group 码字少 1。
const BLOCKS = {
  1: { ec: 10, groups: [[1, 16]] },
  2: { ec: 16, groups: [[1, 28]] },
  3: { ec: 26, groups: [[1, 44]] },
  4: { ec: 18, groups: [[2, 32]] },
  5: { ec: 24, groups: [[2, 43]] },
  6: { ec: 16, groups: [[4, 27]] },
  7: { ec: 18, groups: [[4, 31]] },
  8: { ec: 22, groups: [[2, 38], [2, 39]] },
  9: { ec: 22, groups: [[3, 36], [2, 37]] },
  10: { ec: 26, groups: [[4, 43], [1, 44]] }
};

// 每个版本的数据区总码字数（含纠错），用于校验上表
const TOTAL_CODEWORDS = {
  1: 26, 2: 44, 3: 70, 4: 100, 5: 134,
  6: 172, 7: 196, 8: 242, 9: 292, 10: 346
};

// 对齐图案中心坐标（版本 2 起才有）
const ALIGN = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50]
};

// 版本信息（v>=7）的 18 位 BCH 码，已含 6 位版本号
const VERSION_INFO = {
  7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3
};

const MAX_VERSION = 10;
// 纠错级别 M 的格式位（L=01 / M=00 / Q=11 / H=10）
const ECL_BITS_M = 0;

// ---------- Reed-Solomon（GF(256)，本原多项式 0x11d）----------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function initGalois() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
}());

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

// 生成多项式 g(x) = (x - a^0)(x - a^1)...(x - a^(degree-1))，系数降幂（poly[0] 为最高次，恒为 1）
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];                       // 乘以 x：系数整体左移一位
      next[j + 1] ^= gfMul(poly[j], EXP[i]);    // 乘以 a^i
    }
    poly = next;
  }
  return poly; // 长度 degree+1，poly[0] = 1
}

// 综合除法求余：data 乘以 x^degree 后除以 g(x)，余数即纠错码字（降幂）
function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const rem = new Uint8Array(degree);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[degree - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < degree; j += 1) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

// ---------- 位缓冲 ----------
class BitBuffer {
  constructor() {
    this.bits = [];
  }

  put(value, length) {
    for (let i = length - 1; i >= 0; i -= 1) {
      this.bits.push((value >>> i) & 1);
    }
  }

  get length() {
    return this.bits.length;
  }
}

// ---------- 编码：文本 -> 码字序列 ----------
function dataCapacityBytes(version) {
  const spec = BLOCKS[version];
  return spec.groups.reduce((sum, g) => sum + g[0] * g[1], 0);
}

function chooseVersion(byteLength) {
  for (let v = 1; v <= MAX_VERSION; v += 1) {
    // 模式指示符 4 位 + 字符计数 8 位（v1~9）或 16 位（v10+）
    const countBits = v <= 9 ? 8 : 16;
    const needBits = 4 + countBits + byteLength * 8;
    if (needBits <= dataCapacityBytes(v) * 8) return v;
  }
  throw new Error('内容过长，超出二维码版本 10 的容量');
}

function buildCodewords(bytes, version) {
  const capacity = dataCapacityBytes(version);
  const countBits = version <= 9 ? 8 : 16;
  const bb = new BitBuffer();
  bb.put(0b0100, 4);              // 字节模式
  bb.put(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i += 1) bb.put(bytes[i], 8);

  // 终止符（最多 4 位）
  const capacityBits = capacity * 8;
  const terminator = Math.min(4, capacityBits - bb.length);
  bb.put(0, terminator);
  // 补齐到字节边界
  while (bb.length % 8 !== 0) bb.bits.push(0);

  const data = new Uint8Array(capacity);
  for (let i = 0; i < bb.length / 8; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bb.bits[i * 8 + b];
    data[i] = byte;
  }
  // 填充字节 0xEC / 0x11 交替，直到填满数据容量
  let padIndex = 0;
  for (let i = bb.length / 8; i < capacity; i += 1) {
    data[i] = padIndex % 2 === 0 ? 0xec : 0x11;
    padIndex += 1;
  }
  return data;
}

// 分块 + 纠错 + 交织，得到最终码字流
function interleave(data, version) {
  const spec = BLOCKS[version];
  const blocks = [];
  let offset = 0;
  spec.groups.forEach(([count, size]) => {
    for (let i = 0; i < count; i += 1) {
      const chunk = data.slice(offset, offset + size);
      offset += size;
      blocks.push({ data: chunk, ec: rsRemainder(chunk, spec.ec) });
    }
  });

  const out = [];
  const maxData = Math.max(...blocks.map(b => b.data.length));
  for (let i = 0; i < maxData; i += 1) {
    blocks.forEach(b => {
      if (i < b.data.length) out.push(b.data[i]);
    });
  }
  for (let i = 0; i < spec.ec; i += 1) {
    blocks.forEach(b => out.push(b.ec[i]));
  }

  // 余位（remainder bits）：数据区比总码字数多出的模块补 0
  const expected = TOTAL_CODEWORDS[version];
  if (out.length !== expected) {
    throw new Error(`码字数异常：得到 ${out.length}，期望 ${expected}（版本 ${version}）`);
  }
  return out;
}

// ---------- 矩阵 ----------
function createMatrix(version) {
  const size = version * 4 + 17;
  return {
    size,
    version,
    modules: new Uint8Array(size * size),
    reserved: new Uint8Array(size * size)
  };
}

function setModule(m, row, col, dark, reserve = true) {
  m.modules[row * m.size + col] = dark ? 1 : 0;
  if (reserve) m.reserved[row * m.size + col] = 1;
}

function placeFinder(m, row, col) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= m.size || cc >= m.size) continue;
      const inRing = (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
        (c >= 0 && c <= 6 && (r === 0 || r === 6));
      const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setModule(m, rr, cc, inRing || inCore);
    }
  }
}

function placeAlignment(m, version) {
  const centers = ALIGN[version];
  centers.forEach(r => {
    centers.forEach(c => {
      // 与三个定位图案重叠的位置跳过
      if ((r === 6 && c === 6) || (r === 6 && c === m.size - 7) || (r === m.size - 7 && c === 6)) return;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(m, r + dr, c + dc, dark);
        }
      }
    });
  });
}

function placeTiming(m) {
  for (let i = 8; i < m.size - 8; i += 1) {
    const dark = i % 2 === 0;
    if (!m.reserved[6 * m.size + i]) setModule(m, 6, i, dark);
    if (!m.reserved[i * m.size + 6]) setModule(m, i, 6, dark);
  }
}

// 格式信息：15 位，BCH(15,5)，固定掩码 101010000010010
function formatBits(mask) {
  let data = (ECL_BITS_M << 3) | mask; // 5 位
  let value = data << 10;
  const generator = 0b10100110111;
  for (let i = 14; i >= 10; i -= 1) {
    if ((value >>> i) & 1) value ^= generator << (i - 10);
  }
  return ((data << 10) | value) ^ 0b101010000010010;
}

function placeFormat(m, mask) {
  const bits = formatBits(mask);
  const size = m.size;
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    // 左上角
    if (i < 6) setModule(m, i, 8, dark);
    else if (i === 6) setModule(m, 7, 8, dark);
    else if (i === 7) setModule(m, 8, 8, dark);
    else if (i === 8) setModule(m, 8, 7, dark);
    else setModule(m, 8, 14 - i, dark);

    // 右上 + 左下（复制一份）
    if (i < 8) setModule(m, 8, size - 1 - i, dark);
    else setModule(m, size - 15 + i, 8, dark);
  }
  // 固定深色模块
  setModule(m, size - 8, 8, true);
}

function placeVersion(m) {
  const info = VERSION_INFO[m.version];
  if (!info) return;
  for (let i = 0; i < 18; i += 1) {
    const dark = ((info >>> i) & 1) === 1;
    const r = Math.floor(i / 3);
    const c = i % 3;
    setModule(m, r, m.size - 11 + c, dark);
    setModule(m, m.size - 11 + c, r, dark);
  }
}

// 数据按之字形从右下角往左上填，两列一组，方向上下交替
function placeData(m, codewords) {
  const size = m.size;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // 跳过第 6 列（竖向定时图案）
    for (let vert = 0; vert < size; vert += 1) {
      const row = upward ? size - 1 - vert : vert;
      for (let k = 0; k < 2; k += 1) {
        const col = right - k;
        if (m.reserved[row * size + col]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        m.modules[row * size + col] = bit;
      }
    }
    upward = !upward;
  }
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r, c) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];

// 罚分规则（ISO/IEC 18004 §8.8.2）
function penalty(modules, size) {
  let score = 0;

  // N1：同色连续 >= 5，每段罚 3 + (len - 5)
  const runScore = (len) => (len >= 5 ? 3 + (len - 5) : 0);
  for (let r = 0; r < size; r += 1) {
    let run = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r * size + c] === modules[r * size + c - 1]) run += 1;
      else { score += runScore(run); run = 1; }
    }
    score += runScore(run);
  }
  for (let c = 0; c < size; c += 1) {
    let run = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r * size + c] === modules[(r - 1) * size + c]) run += 1;
      else { score += runScore(run); run = 1; }
    }
    score += runScore(run);
  }

  // N2：2×2 同色块，每块罚 3
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c];
      if (v === modules[r * size + c + 1] &&
          v === modules[(r + 1) * size + c] &&
          v === modules[(r + 1) * size + c + 1]) {
        score += 3;
      }
    }
  }

  // N3：形如 10111010000 / 00001011101 的模式，每处罚 40
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const matches = (get, start) => {
    let a = true;
    let b = true;
    for (let i = 0; i < 11; i += 1) {
      const v = get(start + i);
      if (v !== p1[i]) a = false;
      if (v !== p2[i]) b = false;
      if (!a && !b) return 0;
    }
    return (a ? 1 : 0) + (b ? 1 : 0);
  };
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      score += 40 * matches(i => modules[r * size + i], c);
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r <= size - 11; r += 1) {
      score += 40 * matches(i => modules[i * size + c], r);
    }
  }

  // N4：深色比例偏离 50%，每 5% 罚 10
  let dark = 0;
  for (let i = 0; i < modules.length; i += 1) dark += modules[i];
  const percent = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return score;
}

// ---------- 对外接口 ----------
// encode(text) -> { size, modules, version, ecl, mask }
// opts.forceMask 仅用于和参考实现逐位对照的测试
function encode(text, opts = {}) {
  const bytes = Buffer.from(String(text), 'utf8');
  const version = opts.forceVersion || chooseVersion(bytes.length);
  const codewords = interleave(buildCodewords(bytes, version), version);

  const base = createMatrix(version);
  placeFinder(base, 0, 0);
  placeFinder(base, 0, base.size - 7);
  placeFinder(base, base.size - 7, 0);
  placeAlignment(base, version);
  placeTiming(base);
  placeVersion(base);
  // 格式信息先占位（真正值随掩码确定，但位置必须提前保留）
  placeFormat(base, 0);
  placeData(base, codewords);

  const masks = opts.forceMask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [opts.forceMask];
  let best = null;

  masks.forEach((mask) => {
    const m = {
      size: base.size,
      version,
      modules: new Uint8Array(base.modules),
      reserved: base.reserved
    };
    // 掩码：仅翻转非功能区。功能区（含格式信息本身）先涂成 0 再重写
    const fn = MASKS[mask];
    for (let r = 0; r < m.size; r += 1) {
      for (let c = 0; c < m.size; c += 1) {
        const idx = r * m.size + c;
        if (base.reserved[idx]) continue;
        if (fn(r, c)) m.modules[idx] ^= 1;
      }
    }
    // 写入该掩码对应的格式信息（会重置 reserved 区域里那 15+15 个模块）
    const fmtMatrix = { size: m.size, modules: m.modules };
    placeFormatInto(fmtMatrix, mask);
    const score = penalty(m.modules, m.size);
    if (!best || score < best.score) best = { mask, modules: m.modules, score };
  });

  return {
    size: base.size,
    modules: best.modules,
    version,
    ecl: ECL_M,
    mask: best.mask,
    score: best.score
  };
}

// 只写格式信息位（不碰 reserved，矩阵已经建好）
function placeFormatInto(m, mask) {
  const bits = formatBits(mask);
  const size = m.size;
  const set = (r, c, dark) => { m.modules[r * size + c] = dark ? 1 : 0; };
  for (let i = 0; i < 15; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    if (i < 6) set(i, 8, dark);
    else if (i === 6) set(7, 8, dark);
    else if (i === 7) set(8, 8, dark);
    else if (i === 8) set(8, 7, dark);
    else set(8, 14 - i, dark);

    if (i < 8) set(8, size - 1 - i, dark);
    else set(size - 15 + i, 8, dark);
  }
  set(size - 8, 8, true);
}

// 测试专用：暴露中间结果，方便和参考实现逐个码字对照（生产代码不调用）
function _debug(text, opts = {}) {
  const bytes = Buffer.from(String(text), 'utf8');
  const version = opts.forceVersion || chooseVersion(bytes.length);
  const data = buildCodewords(bytes, version);
  const codewords = interleave(data, version);
  const base = createMatrix(version);
  placeFinder(base, 0, 0);
  placeFinder(base, 0, base.size - 7);
  placeFinder(base, base.size - 7, 0);
  placeAlignment(base, version);
  placeTiming(base);
  placeVersion(base);
  placeFormat(base, 0);
  return { version, data, codewords, size: base.size, reserved: base.reserved };
}

module.exports = { encode, chooseVersion, dataCapacityBytes, BLOCKS, TOTAL_CODEWORDS, _debug };
