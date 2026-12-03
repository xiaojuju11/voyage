// 二维码编码器单元测试 —— 纯函数，无需启动服务
// 运行：node server/qrcode.test.js
//
// 说明：这里只做结构性断言（版本选择、定位图案、定时图案、输出稳定），
// 因为项目零依赖，不能引入解码库。编码正确性另用外部解码器做过一次性验证：
// 把矩阵渲染成像素后用 jsQR 解码，8 组文本 × 8 种掩码共 64 例全部还原出原文。
const assert = require('node:assert');
const qr = require('./qrcode');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  ✓', name);
  } catch (err) {
    fail += 1;
    console.log('  ✗', name, '→', err.message);
  }
}

const dark = (m, r, c) => m.modules[r * m.size + c] === 1;

console.log('\n[1] 版本选择：按字节容量卡边界（纠错级别 M）');
t('14 字节刚好放进版本 1', () => {
  assert.strictEqual(qr.chooseVersion(14), 1);
});
t('15 字节溢出到版本 2', () => {
  assert.strictEqual(qr.chooseVersion(15), 2);
});
t('26 字节仍是版本 2，27 字节进版本 3', () => {
  assert.strictEqual(qr.chooseVersion(26), 2);
  assert.strictEqual(qr.chooseVersion(27), 3);
});
t('42 字节版本 3，43 字节版本 4', () => {
  assert.strictEqual(qr.chooseVersion(42), 3);
  assert.strictEqual(qr.chooseVersion(43), 4);
});
t('213 字节可编码，214 字节报错', () => {
  assert.strictEqual(qr.chooseVersion(213), 10);
  assert.throws(() => qr.chooseVersion(214), /内容过长/);
});
t('中文按 UTF-8 三字节计算（10 个汉字 = 30 字节 → 版本 3）', () => {
  const bytes = Buffer.from('一二三四五六七八九十', 'utf8').length;
  assert.strictEqual(bytes, 30);
  assert.strictEqual(qr.chooseVersion(bytes), 3);
});

console.log('\n[2] 矩阵尺寸与功能区');
t('尺寸 = 版本 × 4 + 17', () => {
  [1, 2, 3, 5, 7, 10].forEach((v) => {
    const m = qr.encode('x'.repeat(Math.max(1, qr.dataCapacityBytes(v) - 6)), { forceVersion: v });
    assert.strictEqual(m.size, v * 4 + 17);
  });
});
t('三个角都有 7×7 定位图案（外框黑、里面 3×3 黑、第 2 圈白）', () => {
  const m = qr.encode('https://voyage.example/s/abc23def');
  const size = m.size;
  [[0, 0], [0, size - 7], [size - 7, 0]].forEach(([top, left]) => {
    for (let i = 0; i < 7; i += 1) {
      assert.ok(dark(m, top, left + i), `上边 ${top},${left + i}`);
      assert.ok(dark(m, top + 6, left + i), `下边 ${top + 6},${left + i}`);
      assert.ok(dark(m, top + i, left), `左边 ${top + i},${left}`);
      assert.ok(dark(m, top + i, left + 6), `右边 ${top + i},${left + 6}`);
    }
    for (let i = 2; i <= 4; i += 1) {
      for (let j = 2; j <= 4; j += 1) {
        assert.ok(dark(m, top + i, left + j));
      }
    }
    assert.ok(!dark(m, top + 1, left + 1), '定位图案内圈应为白色');
  });
});
t('定位图案与数据区之间有 1 格白色分隔符', () => {
  const m = qr.encode('https://voyage.example/s/abc23def');
  for (let i = 0; i < 8; i += 1) {
    assert.ok(!dark(m, 7, i), `第 7 行第 ${i} 列应为空`);
    assert.ok(!dark(m, i, 7), `第 ${i} 行第 7 列应为空`);
  }
});
t('定时图案在行列 6 上黑白交替', () => {
  const m = qr.encode('https://voyage.example/s/abc23def');
  for (let i = 8; i < m.size - 8; i += 1) {
    assert.strictEqual(dark(m, 6, i), i % 2 === 0, `横向定时 ${i}`);
    assert.strictEqual(dark(m, i, 6), i % 2 === 0, `纵向定时 ${i}`);
  }
});
t('右下角固定深色模块存在', () => {
  const m = qr.encode('https://voyage.example/s/abc23def');
  assert.ok(dark(m, m.size - 8, 8));
});

console.log('\n[3] 输出特性');
t('同一输入两次编码完全一致（确定性）', () => {
  const a = qr.encode('https://voyage.example/s/abc23def');
  const b = qr.encode('https://voyage.example/s/abc23def');
  assert.strictEqual(a.size, b.size);
  assert.strictEqual(Buffer.compare(Buffer.from(a.modules), Buffer.from(b.modules)), 0);
});
t('内容不同则矩阵不同', () => {
  const a = qr.encode('https://voyage.example/s/abc23def');
  const b = qr.encode('https://voyage.example/s/abc23ef');
  assert.notStrictEqual(Buffer.compare(Buffer.from(a.modules), Buffer.from(b.modules)), 0);
});
t('掩码索引始终落在 0~7', () => {
  ['a', 'https://voyage.example/s/abc23def', 'x'.repeat(80)].forEach((text) => {
    const m = qr.encode(text);
    assert.ok(m.mask >= 0 && m.mask <= 7, `掩码越界：${m.mask}`);
  });
});
t('深色模块占比在 35%~65%（不会整体偏黑或偏白）', () => {
  ['a', 'https://voyage.example/s/abc23def', 'x'.repeat(120)].forEach((text) => {
    const m = qr.encode(text);
    let d = 0;
    for (let i = 0; i < m.modules.length; i += 1) d += m.modules[i];
    const ratio = d / m.modules.length;
    assert.ok(ratio > 0.35 && ratio < 0.65, `占比 ${ratio.toFixed(2)}`);
  });
});
t('码字数与版本总容量吻合（内部交织校验不抛错）', () => {
  Object.keys(qr.TOTAL_CODEWORDS).forEach((v) => {
    const cap = qr.dataCapacityBytes(Number(v));
    const m = qr.encode('y'.repeat(cap), { forceVersion: Number(v) });
    assert.strictEqual(m.version, Number(v));
  });
});
t('强制指定掩码时输出仍然稳定', () => {
  for (let mask = 0; mask < 8; mask += 1) {
    const m = qr.encode('https://voyage.example/s/abc23def', { forceMask: mask });
    assert.strictEqual(m.mask, mask);
  }
});

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
if (fail > 0) process.exit(1);
