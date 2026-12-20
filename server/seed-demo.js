'use strict';

// 独立可幂等演示数据种子脚本 —— 仅供开发联调与 Phase 3 验收使用
// 不会影响 server/db.js 的默认空库初始化与现有单元测试。
//
// 用法：
//   node --no-warnings server/seed-demo.js            # 幂等写入 2 条完整演示行程（已存在则跳过）
//   node --no-warnings server/seed-demo.js --force    # 重建这 2 条演示行程（不影响用户自建行程）
//   DB_PATH=/tmp/test.db node --no-warnings server/seed-demo.js

const { db, DB_PATH } = require('./db');
const { calculateSplit } = require('./settlement-calc');
const { isoOf, offsetDay } = require('../utils/date');

const OWNER_OPENID = 'mock-dev-user';
const FORCE = process.argv.includes('--force');

function ensureUser(openid, nickname) {
  let row = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
  if (!row) {
    const r = db.prepare('INSERT INTO users (openid, nickname, avatar) VALUES (?, ?, ?)').run(openid, nickname, '');
    row = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
  }
  return row;
}

function buildDemoTrips() {
  const d0 = isoOf(offsetDay(0));
  const d1 = isoOf(offsetDay(1));
  const d2 = isoOf(offsetDay(2));

  const k0 = isoOf(offsetDay(12));
  const k1 = isoOf(offsetDay(13));
  const k2 = isoOf(offsetDay(14));
  const k3 = isoOf(offsetDay(15));

  return [
    {
      title: '贵阳山野周末 3 日',
      city: '贵阳',
      start_date: d0,
      end_date: d2,
      transport: '高铁',
      cover: '/images/trips/img/hero_city.jpg',
      budget: 2600,
      status: 'ongoing',
      lat: 26.5783,
      lng: 106.7135,
      share_code: 'gy26demo',
      companions: ['azhe', 'xiaoyun'],
      stay: {
        name: '甲秀楼畔静舍民宿',
        address: '贵阳市南明区翠微巷 18 号',
        phone: '0851-85801234',
        note: '步行 5 分钟到甲秀楼，含双早与行李寄存',
        lat: 26.5729,
        lng: 106.7042
      },
      days: [
        {
          date: d0,
          weather: '多云',
          temp: '14~22℃',
          route: '青岩古镇 → 花溪夜郎谷 → 甲秀楼',
          items: [
            { time: '09:30', name: '青岩古镇', category: '景点', note: '北门入园避开人流，逛背街石板巷与状元蹄', duration: '150分钟', lat: 26.3316, lng: 106.6869 },
            { time: '12:30', name: '金必轩卤猪脚', category: '餐饮', note: '古镇老店尝卤猪脚配玫瑰冰粉', duration: '60分钟', lat: 26.3324, lng: 106.6881 },
            { time: '14:30', name: '花溪夜郎谷', category: '景点', note: '石头城堡光影很出片，建议穿防滑鞋', duration: '120分钟', lat: 26.3917, lng: 106.6303 },
            { time: '19:30', name: '甲秀楼', category: '景点', note: '亮灯后沿南明河散步拍倒影', duration: '60分钟', lat: 26.5725, lng: 106.7176 }
          ]
        },
        {
          date: d1,
          weather: '晴',
          temp: '15~24℃',
          route: '黔灵山公园 → 民生路美食街 → 文昌阁',
          items: [
            { time: '08:30', name: '黔灵山公园', category: '景点', note: '弘福寺祈福与熊猫馆，注意收好随身零食', duration: '150分钟', lat: 26.5982, lng: 106.6934 },
            { time: '12:00', name: '民生路美食街', category: '餐饮', note: '丝娃娃、脆哨面与但家香酥鸭一站打卡', duration: '90分钟', lat: 26.5824, lng: 106.7168 },
            { time: '15:00', name: '文昌阁', category: '景点', note: '三层九角古建，适合午后静坐看老城墙', duration: '75分钟', lat: 26.5797, lng: 106.7219 },
            { time: '18:30', name: '老凯俚酸汤鱼', category: '餐饮', note: '红酸汤锅底配本地江团与木姜子蘸水', duration: '90分钟', lat: 26.5761, lng: 106.7141 }
          ]
        },
        {
          date: d2,
          weather: '阴',
          temp: '13~20℃',
          route: '贵州省博物馆 → 钟书阁 → 贵阳北站',
          items: [
            { time: '09:30', name: '贵州省博物馆', category: '景点', note: '提前预约民族服饰与古生物展厅', duration: '120分钟', lat: 26.6458, lng: 106.6331 },
            { time: '13:00', name: '贵阳钟书阁', category: '购物', note: '喀斯特溶洞主题书店，买手信明信片', duration: '60分钟', lat: 26.6476, lng: 106.6256 },
            { time: '16:00', name: '贵阳北站', category: '交通', note: '提前 40 分钟安检候车返程', duration: '45分钟', lat: 26.6197, lng: 106.6736 }
          ]
        }
      ],
      expenses: [
        {
          category: '交通',
          amount: 840,
          note: '往返高铁票（三人联程）',
          spent_on: d0,
          payer: 'owner',
          split_type: 'equal',
          participants: ['owner', 'azhe', 'xiaoyun'],
          request_id: 'demo-gy-exp-1'
        },
        {
          category: '住宿',
          amount: 760,
          note: '甲秀楼畔静舍两晚（双房）',
          spent_on: d0,
          payer: 'owner',
          split_type: 'by_share',
          participants: [
            { key: 'owner', share: 2 },
            { key: 'azhe', share: 1 },
            { key: 'xiaoyun', share: 1 }
          ],
          request_id: 'demo-gy-exp-2'
        },
        {
          category: '餐饮',
          amount: 320,
          note: '老凯俚酸汤鱼晚餐',
          spent_on: d1,
          payer: 'azhe',
          split_type: 'by_custom',
          participants: [
            { key: 'owner', amount: 120 },
            { key: 'azhe', amount: 100 },
            { key: 'xiaoyun', amount: 100 }
          ],
          request_id: 'demo-gy-exp-3'
        },
        {
          category: '门票',
          amount: 85,
          note: '青岩古镇与黔灵山联票',
          spent_on: d0,
          payer: 'owner',
          split_type: 'none',
          participants: [],
          request_id: 'demo-gy-exp-4'
        }
      ],
      payments: [
        { from: 'azhe', to: 'owner', amount: 200, note: '先转高铁与住宿部分' }
      ],
      checklist: [
        { text: '身份证与高铁电子票核对', done: 1 },
        { text: '折叠晴雨伞（贵阳多阵雨）', done: 1 },
        { text: '防滑徒步鞋（夜郎谷石阶）', done: 1 },
        { text: '充电宝与数据线', done: 1 },
        { text: '薄防风外套（早晚温差大）', done: 0 },
        { text: '贵州省博物馆免费预约码', done: 0 },
        { text: '肠胃药与创可贴', done: 0 },
        { text: '相机备用电池与存储卡', done: 0 }
      ],
      notes: [
        { title: '青岩古镇避峰建议', body: '上午 9 点半前从北门进入人最少，背街石墙适合侧逆光拍照。', day: 1 },
        { title: '黔灵山猕猴提醒', body: '不要手提透明塑料袋或当众开零食，水瓶尽量放进背包侧袋。', day: 2 },
        { title: '返程伴手礼清单', body: '刺梨干、但家香酥鸭真空装与钟书阁贵州手绘明信片。', day: 3 }
      ]
    },
    {
      title: '京都秋日慢行 4 日',
      city: '京都',
      start_date: k0,
      end_date: k3,
      transport: '飞机',
      cover: '/images/story/hero-river.jpg',
      budget: 8800,
      status: 'upcoming',
      lat: 35.0116,
      lng: 135.7681,
      share_code: null,
      companions: ['azhe'],
      stay: {
        name: '鸭川河畔町屋旅宿',
        address: '京都市东山区川端通四条下る',
        phone: '+81-75-555-0192',
        note: '近京阪祇园四条站，清晨可沿鸭川慢跑',
        lat: 35.0037,
        lng: 135.7712
      },
      days: [
        {
          date: k0,
          weather: '晴',
          temp: '11~19℃',
          route: '清水寺 → 二年坂三年坂 → 祇园花见小路',
          items: [
            { time: '08:00', name: '清水寺', category: '景点', note: '赶早看清水舞台与东山晨雾', duration: '120分钟', lat: 34.9949, lng: 135.7850 },
            { time: '10:30', name: '二年坂三年坂', category: '景点', note: '木造町屋街区漫步，避开正午团客', duration: '90分钟', lat: 34.9977, lng: 135.7808 },
            { time: '12:30', name: '奥丹汤豆腐', category: '餐饮', note: '百年庭院午餐，提前 15 分钟到店取号', duration: '75分钟', lat: 34.9972, lng: 135.7819 },
            { time: '17:30', name: '祇园花见小路', category: '景点', note: '傍晚灯笼亮起后沿白川散步', duration: '90分钟', lat: 35.0020, lng: 135.7751 }
          ]
        },
        {
          date: k1,
          weather: '多云',
          temp: '10~18℃',
          route: '岚山竹林小径 → 天龙寺 → 渡月桥',
          items: [
            { time: '08:00', name: '岚山竹林小径', category: '景点', note: '8 点前光影清透几乎无人', duration: '60分钟', lat: 35.0169, lng: 135.6713 },
            { time: '09:30', name: '天龙寺曹源池', category: '景点', note: '世界遗产回游式庭院赏枫', duration: '90分钟', lat: 35.0157, lng: 135.6738 },
            { time: '12:00', name: '渡月桥畔咖啡与荞麦面', category: '餐饮', note: '临河席看桂川山色', duration: '75分钟', lat: 35.0128, lng: 135.6778 }
          ]
        },
        {
          date: k2,
          weather: '晴',
          temp: '12~20℃',
          route: '伏见稻荷大社 → 锦市场 → 鸭川跳乌龟',
          items: [
            { time: '07:30', name: '伏见稻荷大社', category: '景点', note: '登至四辻观景台俯瞰京都南区', duration: '120分钟', lat: 34.9671, lng: 135.7727 },
            { time: '11:30', name: '锦市场', category: '餐饮', note: '玉子烧、抹茶甜点与腌菜小食', duration: '90分钟', lat: 35.0050, lng: 135.7649 },
            { time: '16:00', name: '鸭川出町柳', category: '景点', note: '日落前在河滩坐看本地人散步骑行', duration: '60分钟', lat: 35.0297, lng: 135.7722 }
          ]
        },
        {
          date: k3,
          weather: '晴',
          temp: '11~18℃',
          route: '南禅寺 → 哲学之道 → 京都站',
          items: [
            { time: '09:00', name: '南禅寺水路阁', category: '景点', note: '红砖拱桥与禅院青苔对比鲜明', duration: '90分钟', lat: 35.0112, lng: 135.7936 },
            { time: '11:00', name: '哲学之道', category: '景点', note: '沿疏水渠慢走至银阁寺方向', duration: '75分钟', lat: 35.0218, lng: 135.7955 },
            { time: '15:00', name: '京都站', category: '交通', note: '搭乘 Haruka 特急前往关西机场', duration: '60分钟', lat: 34.9858, lng: 135.7588 }
          ]
        }
      ],
      expenses: [
        {
          category: '交通',
          amount: 3680,
          note: '关西往返机票（双人）',
          spent_on: k0,
          payer: 'owner',
          split_type: 'equal',
          participants: ['owner', 'azhe'],
          request_id: 'demo-kyoto-exp-1'
        },
        {
          category: '住宿',
          amount: 2460,
          note: '鸭川町屋 3 晚预付',
          spent_on: k0,
          payer: 'azhe',
          split_type: 'equal',
          participants: ['owner', 'azhe'],
          request_id: 'demo-kyoto-exp-2'
        },
        {
          category: '门票',
          amount: 180,
          note: '天龙寺与南禅寺门票预购',
          spent_on: k1,
          payer: 'owner',
          split_type: 'by_share',
          participants: [
            { key: 'owner', share: 1 },
            { key: 'azhe', share: 1 }
          ],
          request_id: 'demo-kyoto-exp-3'
        }
      ],
      payments: [],
      checklist: [
        { text: '护照原件与签证页检查', done: 1 },
        { text: 'ICOCA 交通卡与漫游流量包', done: 1 },
        { text: '双孔日标转换插头', done: 0 },
        { text: '轻便针织开衫与风衣', done: 0 },
        { text: '少量日元现金（寺庙门票与老店用）', done: 0 },
        { text: '町屋入住密码邮件截图', done: 0 }
      ],
      notes: [
        { title: '清水寺清晨路线', body: '7:45 抵达清水寺正门，拍完舞台后顺坡逛二年坂，10 点前体验最佳。', day: 1 },
        { title: '岚山回程换乘', body: '返程从岚电岚山站坐有轨电车回四条大宫，顺路逛河原町。', day: 2 }
      ]
    }
  ];
}

function seedDemo() {
  const owner = ensureUser(OWNER_OPENID, '林川');
  const companions = {
    owner,
    azhe: ensureUser('demo-companion-azhe', '阿泽'),
    xiaoyun: ensureUser('demo-companion-xiaoyun', '小云')
  };

  const summary = { dbPath: DB_PATH, ownerId: owner.id, insertedTrips: [], skippedTrips: [], favoritesAdded: 0 };
  const demoTrips = buildDemoTrips();

  db.exec('BEGIN');
  try {
    for (const spec of demoTrips) {
      const existing = db.prepare('SELECT id FROM trips WHERE user_id = ? AND title = ?').get(owner.id, spec.title);
      if (existing) {
        if (!FORCE) {
          summary.skippedTrips.push({ id: existing.id, title: spec.title });
          continue;
        }
        // notes.trip_id 外键为 ON DELETE SET NULL，重建演示行程前显式清理归属备忘避免残留重复
        db.prepare('DELETE FROM notes WHERE user_id = ? AND trip_id = ?').run(owner.id, existing.id);
        db.prepare('DELETE FROM trips WHERE id = ?').run(existing.id);
      }

      // 避免 share_code 与用户已有行程撞码
      let shareCode = spec.share_code || null;
      if (shareCode) {
        const clash = db.prepare('SELECT id FROM trips WHERE share_code = ?').get(shareCode);
        if (clash) shareCode = null;
      }

      const tripRes = db.prepare(`
        INSERT INTO trips (user_id, title, city, start_date, end_date, transport, cover, budget, status, lat, lng, share_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        owner.id, spec.title, spec.city, spec.start_date, spec.end_date,
        spec.transport, spec.cover, spec.budget, spec.status, spec.lat, spec.lng, shareCode
      );
      const tripId = Number(tripRes.lastInsertRowid);

      // 行程成员
      for (const key of ['owner', ...(spec.companions || [])]) {
        const u = companions[key];
        if (!u) continue;
        db.prepare('INSERT OR IGNORE INTO trip_members (trip_id, user_id) VALUES (?, ?)').run(tripId, u.id);
      }

      // 住宿
      if (spec.stay) {
        db.prepare(`
          INSERT INTO stays (trip_id, name, address, phone, note, lat, lng)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(tripId, spec.stay.name, spec.stay.address, spec.stay.phone, spec.stay.note, spec.stay.lat, spec.stay.lng);
      }

      // 每日日程与时间轴条目
      spec.days.forEach((day, idx) => {
        const dayRes = db.prepare(`
          INSERT INTO trip_days (trip_id, day_index, date, weather, temp, route)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(tripId, idx + 1, day.date, day.weather, day.temp, day.route);
        const dayId = Number(dayRes.lastInsertRowid);

        day.items.forEach((it, order) => {
          db.prepare(`
            INSERT INTO day_items (day_id, time, name, category, note, duration, lat, lng, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(dayId, it.time, it.name, it.category, it.note, it.duration, it.lat, it.lng, order + 1);
        });
      });

      // 账目与分摊
      for (const exp of spec.expenses) {
        const payer = companions[exp.payer] || owner;
        let participants = [];
        let splitMeta = '';
        let splitRows = [];

        if (exp.split_type !== 'none') {
          participants = exp.participants.map(p => {
            if (typeof p === 'string') return { user_id: companions[p].id, share: 1 };
            const u = companions[p.key];
            return {
              user_id: u.id,
              ...(p.share !== undefined ? { share: p.share } : {}),
              ...(p.amount !== undefined ? { amount: p.amount } : {})
            };
          });
          splitRows = calculateSplit(
            exp.amount,
            exp.split_type,
            participants,
            exp.split_type === 'by_custom' ? participants : undefined
          );
          splitMeta = JSON.stringify(participants);
        }

        const expRes = db.prepare(`
          INSERT INTO expenses (trip_id, category, amount, note, spent_on, payer_id, split_type, split_meta, request_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(tripId, exp.category, exp.amount, exp.note, exp.spent_on, payer.id, exp.split_type, splitMeta, exp.request_id);
        const expId = Number(expRes.lastInsertRowid);

        for (const s of splitRows) {
          db.prepare('INSERT INTO expense_splits (expense_id, user_id, amount) VALUES (?, ?, ?)').run(expId, s.user_id, s.amount);
        }
      }

      // 还款记录
      for (const pay of spec.payments) {
        db.prepare(`
          INSERT INTO settlement_payments (trip_id, from_user_id, to_user_id, amount, note)
          VALUES (?, ?, ?, ?, ?)
        `).run(tripId, companions[pay.from].id, companions[pay.to].id, pay.amount, pay.note);
      }

      // 行前清单
      spec.checklist.forEach((item, idx) => {
        db.prepare('INSERT INTO checklists (trip_id, text, done, sort_order) VALUES (?, ?, ?, ?)').run(tripId, item.text, item.done, idx + 1);
      });

      // 备忘录
      for (const note of spec.notes) {
        db.prepare('INSERT INTO notes (user_id, trip_id, title, body, day) VALUES (?, ?, ?, ?, ?)').run(owner.id, tripId, note.title, note.body, note.day);
      }

      summary.insertedTrips.push({ id: tripId, title: spec.title });
    }

    // 幂等写入 3 条常用地点收藏（复用已有 spots 种子）
    const favNames = ['青岩古镇', '西湖风景名胜区', '鼓浪屿'];
    for (const name of favNames) {
      const spot = db.prepare('SELECT id, city FROM spots WHERE name = ?').get(name);
      if (!spot) continue;
      const exists = db.prepare('SELECT id FROM favorites WHERE user_id = ? AND spot_id = ?').get(owner.id, spot.id);
      if (exists) continue;
      db.prepare('INSERT INTO favorites (user_id, spot_id, city, note) VALUES (?, ?, ?, ?)').run(owner.id, spot.id, spot.city, '演示收藏');
      summary.favoritesAdded += 1;
    }

    // 幂等写入 3 条公开社区精选攻略（独立演示作者，不污染当前用户个人行程）
    const communityGuides = [
      {
        openid: 'demo-guide-orange',
        nickname: '小橘漫游',
        bio: '偏好城市慢逛与老街美食',
        title: '杭州西湖 2 日经典慢游',
        city: '杭州',
        cover: '/images/trips/img/hero_city.jpg',
        summary: '避开扎堆路线，串联西湖断桥、灵隐寺与河坊街夜市，适合周末轻松出行。',
        likes: 28,
        copies: 14,
        days: [
          [
            { time: '09:00', name: '断桥残雪', category: '景点', note: '晨间光线柔和，顺白堤慢行', duration: '90分钟', lat: 30.2589, lng: 120.1515 },
            { time: '12:00', name: '知味观味庄', category: '餐饮', note: '尝片儿川与东坡肉', duration: '75分钟', lat: 30.2464, lng: 120.1419 },
            { time: '14:30', name: '雷峰塔', category: '景点', note: '登塔俯瞰西湖全景', duration: '90分钟', lat: 30.2314, lng: 120.1489 },
            { time: '18:30', name: '河坊街', category: '餐饮', note: '傍晚逛古街吃小吃', duration: '90分钟', lat: 30.2412, lng: 120.1712 }
          ],
          [
            { time: '08:30', name: '灵隐寺', category: '景点', note: '早到避开高峰，先逛飞来峰', duration: '150分钟', lat: 30.2408, lng: 120.1014 },
            { time: '12:30', name: '龙井村', category: '餐饮', note: '农家茶餐配龙井茶', duration: '90分钟', lat: 30.2233, lng: 120.1112 },
            { time: '15:00', name: '九溪烟树', category: '景点', note: '溪水茶园徒步吸氧', duration: '120分钟', lat: 30.2072, lng: 120.1135 }
          ]
        ]
      },
      {
        openid: 'demo-guide-aze',
        nickname: '阿泽笔记',
        bio: '专挖不绕路的川渝吃逛线',
        title: '成都烟火气 3 日吃逛攻略',
        city: '成都',
        cover: '/images/trips/img/hero_city.jpg',
        summary: '大熊猫基地 + 宽窄巷子 + 锦里 + 建设路夜宵，每天按片区排好不折返。',
        likes: 46,
        copies: 31,
        days: [
          [
            { time: '09:30', name: '宽窄巷子', category: '景点', note: '青砖四合院拍照打卡', duration: '120分钟', lat: 30.6634, lng: 104.0537 },
            { time: '12:00', name: '人民公园鹤鸣茶社', category: '餐饮', note: '体验盖碗茶与掏耳朵', duration: '90分钟', lat: 30.6584, lng: 104.0568 },
            { time: '15:00', name: '武侯祠', category: '景点', note: '红墙竹影经典机位', duration: '90分钟', lat: 30.6461, lng: 104.0479 },
            { time: '18:30', name: '锦里古街', category: '餐饮', note: '亮灯后氛围感十足', duration: '90分钟', lat: 30.6458, lng: 104.0499 }
          ],
          [
            { time: '08:00', name: '大熊猫繁育研究基地', category: '景点', note: '尽量早入园看熊猫活跃时段', duration: '180分钟', lat: 30.7336, lng: 104.1449 },
            { time: '12:30', name: '建设路小吃街', category: '餐饮', note: '烤脑花、锅巴土豆一站吃齐', duration: '90分钟', lat: 30.6673, lng: 104.1014 },
            { time: '15:30', name: '太古里与春熙路', category: '景点', note: '逛街喝咖啡看大屏熊猫', duration: '150分钟', lat: 30.6538, lng: 104.0811 }
          ],
          [
            { time: '09:30', name: '杜甫草堂', category: '景点', note: '清幽园林与茅屋故居', duration: '120分钟', lat: 30.6606, lng: 104.0285 },
            { time: '12:30', name: '奎星楼街', category: '餐饮', note: '地道串串与冰粉收尾', duration: '90分钟', lat: 30.6669, lng: 104.0562 }
          ]
        ]
      },
      {
        openid: 'demo-guide-linye',
        nickname: '林野看海',
        bio: '热爱海岛、日落和胶片风路线',
        title: '厦门海风环岛 2 日路线',
        city: '厦门',
        cover: '/images/trips/img/hero_city.jpg',
        summary: '鼓浪屿慢走一天、环岛路骑行追日落一天，轻松拍出清爽海边大片。',
        likes: 33,
        copies: 19,
        days: [
          [
            { time: '09:00', name: '鼓浪屿轮渡', category: '交通', note: '提前订好船票从厦鼓码头出发', duration: '40分钟', lat: 24.4465, lng: 118.0694 },
            { time: '10:00', name: '日光岩', category: '景点', note: '岛上制高点俯瞰红瓦海岸', duration: '90分钟', lat: 24.4449, lng: 118.0672 },
            { time: '12:30', name: '龙头路小吃', category: '餐饮', note: '沙茶面与花生汤', duration: '75分钟', lat: 24.4468, lng: 118.0685 },
            { time: '15:00', name: '菽庄花园', category: '景点', note: '听海钢琴博物馆与栈桥', duration: '90分钟', lat: 24.4414, lng: 118.0643 }
          ],
          [
            { time: '09:30', name: '南普陀寺', category: '景点', note: '清静祈福可尝素饼', duration: '90分钟', lat: 24.4408, lng: 118.0974 },
            { time: '12:30', name: '沙坡尾', category: '餐饮', note: '老渔港文创街区与咖啡馆', duration: '120分钟', lat: 24.4397, lng: 118.0869 },
            { time: '16:30', name: '环岛路黄厝海滩', category: '景点', note: '沿海岸骑行等海上日落', duration: '120分钟', lat: 24.4328, lng: 118.1497 }
          ]
        ]
      }
    ];

    summary.guidesAdded = 0;
    for (const g of communityGuides) {
      const author = ensureUser(g.openid, g.nickname);
      db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(g.bio, author.id);
      const existsGuide = db.prepare('SELECT id FROM trips WHERE user_id = ? AND title = ?').get(author.id, g.title);
      if (existsGuide && !FORCE) continue;
      if (existsGuide && FORCE) db.prepare('DELETE FROM trips WHERE id = ?').run(existsGuide.id);

      const gStart = isoOf(offsetDay(-3));
      const gEnd = isoOf(offsetDay(-3 + g.days.length - 1));
      const r = db.prepare(`INSERT INTO trips (user_id, title, city, start_date, end_date, transport, cover, budget, status, is_public, published_at, guide_summary, copy_count)
        VALUES (?, ?, ?, ?, ?, '高铁', ?, 0, 'past', 1, datetime('now'), ?, ?)`).run(
        author.id, g.title, g.city, gStart, gEnd, g.cover, g.summary, g.copies
      );
      const gid = Number(r.lastInsertRowid);
      g.days.forEach((items, dIdx) => {
        const dDate = isoOf(offsetDay(-3 + dIdx));
        const dr = db.prepare('INSERT INTO trip_days (trip_id, day_index, date) VALUES (?, ?, ?)').run(gid, dIdx + 1, dDate);
        const dayId = Number(dr.lastInsertRowid);
        items.forEach((it, iIdx) => {
          db.prepare('INSERT INTO day_items (day_id, time, name, category, note, duration, lat, lng, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(dayId, it.time, it.name, it.category, it.note, it.duration, it.lat, it.lng, iIdx + 1);
        });
      });
      // 用轻量点赞账号填充点赞数，保证榜单与点赞交互真实可测
      db.prepare('INSERT OR IGNORE INTO trip_likes (trip_id, user_id) VALUES (?, ?)').run(gid, author.id);
      summary.guidesAdded += 1;
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return summary;
}

if (require.main === module) {
  const result = seedDemo();
  console.log('[voyage-seed-demo]', JSON.stringify(result));
}

module.exports = { seedDemo };
