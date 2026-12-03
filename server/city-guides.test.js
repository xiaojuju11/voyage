// 内置城市攻略库结构校验 —— 纯数据，无需启动服务
// 运行：node server/city-guides.test.js
// 攻略库是 quick 接口的内容底座：任何一条数据不合法，生成的路线就直接难看或不合理，
// 所以这里逐城逐条校验格式与内容约定。
const assert = require('node:assert');
const { GUIDES, findGuide, cityNames, guideSpots, guidePlan, normalizeCity } = require('./city-guides');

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

const CATEGORIES = ['景点', '餐饮', '交通', '住宿', '购物'];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const CITY_COUNT = 10;

console.log('\n[1] 覆盖范围');
t('城市数量为 ' + CITY_COUNT, () => {
  assert.strictEqual(cityNames().length, CITY_COUNT);
});
t('含成都/重庆/西安/杭州/长沙/广州/厦门/昆明/北京/上海', () => {
  const names = cityNames();
  ['成都', '重庆', '西安', '杭州', '长沙', '广州', '厦门', '昆明', '北京', '上海']
    .forEach(c => assert.ok(names.includes(c), '缺少 ' + c));
});

console.log('\n[2] 逐城结构校验');
cityNames().forEach(city => {
  t(city + '：3 条片区线，每线 4~5 个条目，时间升序、分类合法', () => {
    const guide = GUIDES[city];
    assert.ok(guide && Array.isArray(guide.days) && guide.days.length === 3, '片区线数量应为 3');
    guide.days.forEach((d, di) => {
      assert.ok(d.area && d.area.length <= 12, '第 ' + (di + 1) + ' 线 area 缺失或超 12 字');
      assert.ok(Array.isArray(d.items) && d.items.length >= 4 && d.items.length <= 5,
        '第 ' + (di + 1) + ' 线条目数应在 4~5');
      let prevMin = -1;
      d.items.forEach((it, ii) => {
        const m = TIME_RE.exec(it.time);
        assert.ok(m, '条目 ' + ii + ' 时间格式非法: ' + it.time);
        const minutes = Number(m[1]) * 60 + Number(m[2]);
        assert.ok(minutes >= prevMin, '条目 ' + ii + ' 时间未升序');
        prevMin = minutes;
        assert.ok(CATEGORIES.includes(it.category), '条目 ' + ii + ' 分类非法: ' + it.category);
        assert.ok(it.name && it.name.length <= 20, '条目 ' + ii + ' 地点名超 20 字: ' + it.name);
        assert.ok(it.note && it.note.length <= 40, '条目 ' + ii + ' 理由超 40 字: ' + it.note);
        assert.ok(it.duration && it.duration.length <= 10, '条目 ' + ii + ' 时长缺失或超长');
      });
      // 每条线至少有一个吃的地方或交通工具，纯打卡线不现实
      assert.ok(d.items.some(it => it.category === '餐饮' || it.category === '交通'),
        '第 ' + (di + 1) + ' 线缺餐饮/交通安排');
      // 同一天不重复去同一个地方
      const names = d.items.map(it => it.name);
      assert.strictEqual(new Set(names).size, names.length, '第 ' + (di + 1) + ' 线地点重复');
    });
  });
});

console.log('\n[3] 城市名归一化');
t('「成都市」「西安市」带市后缀能命中', () => {
  assert.strictEqual(findGuide('成都市').name, '成都');
  assert.strictEqual(findGuide('西安市').name, '西安');
});
t('前后空格不影响匹配', () => {
  assert.strictEqual(findGuide('  成都  ').name, '成都');
});
t('不在库中的城市返回 null', () => {
  assert.strictEqual(findGuide('乌鲁木齐'), null);
  assert.strictEqual(findGuide('火星市'), null);
});
t('空输入返回 null 不抛错', () => {
  assert.strictEqual(findGuide(''), null);
  assert.strictEqual(findGuide(null), null);
});
t('normalizeCity 去掉多种后缀', () => {
  assert.strictEqual(normalizeCity('北京市'), '北京');
  assert.strictEqual(normalizeCity('厦门'), '厦门');
});

console.log('\n[4] 候选地点提取');
t('guideSpots 去重且排除交通条目', () => {
  const guide = findGuide('成都');
  const spots = guideSpots(guide);
  assert.strictEqual(new Set(spots).size, spots.length, '存在重复地点');
  spots.forEach(s => assert.ok(!/前往|返程|城际铁路|动车/.test(s), '交通条目不应进入候选: ' + s));
});
t('未识别城市 guideSpots 返回空数组', () => {
  assert.deepStrictEqual(guideSpots({ days: [] }), []);
  assert.deepStrictEqual(guideSpots(null), []);
});

console.log('\n[5] 路线拼装');
t('3 天行程取 3 条片区线，日期一一对应', () => {
  const plan = guidePlan('成都', ['2027-01-01', '2027-01-02', '2027-01-03']);
  assert.strictEqual(plan.source, 'guide');
  assert.strictEqual(plan.title, '成都 · 经典路线');
  assert.strictEqual(plan.days.length, 3);
  plan.days.forEach((d, i) => {
    assert.strictEqual(d.date, '2027-01-0' + (i + 1));
    assert.ok(d.area && d.area.indexOf('（深度游）') < 0, '未超片片区数不应加深度游标记');
    assert.ok(d.items.length >= 4);
  });
});
t('5 天行程循环复用片区并加深度游标记', () => {
  const plan = guidePlan('成都', ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05']);
  assert.strictEqual(plan.days.length, 5);
  assert.strictEqual(plan.days[3].area.indexOf('（深度游）') > 0, true);
  assert.strictEqual(plan.days[4].area.indexOf('（深度游）') > 0, true);
});
t('未收录城市 guidePlan 返回 null', () => {
  assert.strictEqual(guidePlan('拉萨', ['2027-01-01']), null);
});

console.log('\n===== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 =====');
process.exit(fail ? 1 : 0);
