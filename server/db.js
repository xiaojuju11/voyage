// 数据库层 —— Voyage 后端
// 使用 Node 22 内置 node:sqlite（零外部依赖，无需 npm install）
// 运行 `node db.js --reset` 可清空并重建种子数据

const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const config = require('./config');

const DB_PATH = config.DB_PATH;
const DATA_DIR = path.dirname(DB_PATH);
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON');

function init() {
  db.exec(`
    -- 用户（微信登录）
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      openid      TEXT UNIQUE NOT NULL,
      nickname    TEXT DEFAULT '旅行者',
      avatar      TEXT DEFAULT '',
      created_at  TEXT DEFAULT (datetime('now'))
    );

    -- 行程（s01 新建 / s02 日历 / Tab 行程）
    CREATE TABLE IF NOT EXISTS trips (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      city        TEXT NOT NULL,
      start_date  TEXT NOT NULL,
      end_date    TEXT NOT NULL,
      transport   TEXT DEFAULT '',
      cover       TEXT DEFAULT '',
      budget      REAL DEFAULT 0,
      status      TEXT DEFAULT 'upcoming',   -- upcoming | ongoing | past
      lat         REAL,                      -- 目的地坐标（高德地理编码，可为空）
      lng         REAL,
      share_code  TEXT UNIQUE,               -- 只读分享码，非空表示已开启分享
      created_at  TEXT DEFAULT (datetime('now'))
    );

    -- 每日安排（s05 当日计划）
    CREATE TABLE IF NOT EXISTS trip_days (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      day_index   INTEGER NOT NULL,
      date        TEXT NOT NULL,
      weather     TEXT DEFAULT '',
      temp        TEXT DEFAULT '',
      route       TEXT DEFAULT '',
      UNIQUE(trip_id, day_index)
    );

    -- 时间轴上的地点项（s05 时间轴 / s07 路线地图 / s13 地点详情）
    CREATE TABLE IF NOT EXISTS day_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      day_id      INTEGER NOT NULL REFERENCES trip_days(id) ON DELETE CASCADE,
      time        TEXT NOT NULL,
      name        TEXT NOT NULL,
      category    TEXT DEFAULT '',           -- 景点 / 餐饮 / 交通 / 住宿
      note        TEXT DEFAULT '',
      duration    TEXT DEFAULT '',
      lat         REAL,
      lng         REAL,
      sort_order  INTEGER DEFAULT 0
    );

    -- 地点库（s13 地点详情 / 收藏来源）
    CREATE TABLE IF NOT EXISTS spots (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      city        TEXT NOT NULL,
      category    TEXT DEFAULT '',
      address     TEXT DEFAULT '',
      hours       TEXT DEFAULT '',
      ticket      TEXT DEFAULT '',
      cover       TEXT DEFAULT '',
      rating      REAL DEFAULT 0
    );

    -- 收藏（Tab 收藏）
    CREATE TABLE IF NOT EXISTS favorites (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      spot_id     INTEGER REFERENCES spots(id) ON DELETE SET NULL,
      city        TEXT DEFAULT '',
      note        TEXT DEFAULT '',
      created_at  TEXT DEFAULT (datetime('now'))
    );

    -- 记账（s09 预算 / s10 记一笔）
    CREATE TABLE IF NOT EXISTS expenses (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      category    TEXT NOT NULL,             -- 交通/住宿/餐饮/门票/购物/其他
      amount      REAL NOT NULL,
      note        TEXT DEFAULT '',
      spent_on    TEXT NOT NULL,
      payer_id    INTEGER REFERENCES users(id),
      split_type  TEXT DEFAULT 'none',
      split_meta  TEXT DEFAULT '',
      created_at  TEXT DEFAULT (datetime('now'))
    );

    -- 行程成员（旅伴协作、新建行程也能多人 AA 分摊）
    CREATE TABLE IF NOT EXISTS trip_members (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  TEXT DEFAULT (datetime('now')),
      UNIQUE(trip_id, user_id)
    );

    -- 还款结算登记（不计入消费预算，只冲抵结算净额）
    CREATE TABLE IF NOT EXISTS settlement_payments (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id      INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      from_user_id INTEGER NOT NULL REFERENCES users(id),
      to_user_id   INTEGER NOT NULL REFERENCES users(id),
      amount       REAL NOT NULL,
      note         TEXT DEFAULT '',
      created_at   TEXT DEFAULT (datetime('now'))
    );

    -- 分摊（s11 费用分摊）
    CREATE TABLE IF NOT EXISTS expense_splits (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id  INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users(id),
      amount      REAL NOT NULL
    );

    -- 行前清单（s03）
    CREATE TABLE IF NOT EXISTS checklists (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id     INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
      text        TEXT NOT NULL,
      done        INTEGER DEFAULT 0,
      sort_order  INTEGER DEFAULT 0
    );

    -- 备忘录（s04）
    CREATE TABLE IF NOT EXISTS notes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      trip_id     INTEGER REFERENCES trips(id) ON DELETE SET NULL,
      title       TEXT NOT NULL,
      body        TEXT DEFAULT '',
      day         INTEGER DEFAULT 1,          -- 归属第几天，随账号跨设备同步
      updated_at  TEXT DEFAULT (datetime('now'))
    );

    -- 助手对话（s12）
    CREATE TABLE IF NOT EXISTS assistant_messages (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      trip_id     INTEGER REFERENCES trips(id) ON DELETE SET NULL,
      role        TEXT NOT NULL,             -- user | assistant
      content     TEXT NOT NULL,
      created_at  TEXT DEFAULT (datetime('now'))
    );

    -- 住宿（s08 添加住宿弹层）—— 一个行程一条，用 trip_id 唯一约束做 UPSERT
    CREATE TABLE IF NOT EXISTS stays (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      trip_id     INTEGER NOT NULL UNIQUE REFERENCES trips(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      address     TEXT DEFAULT '',
      phone       TEXT DEFAULT '',
      note        TEXT DEFAULT '',
      lat         REAL,
      lng         REAL,
      created_at  TEXT DEFAULT (datetime('now')),
      updated_at  TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id);
    CREATE INDEX IF NOT EXISTS idx_days_trip ON trip_days(trip_id);
    CREATE INDEX IF NOT EXISTS idx_items_day ON day_items(day_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_trip ON expenses(trip_id);
    CREATE INDEX IF NOT EXISTS idx_fav_user ON favorites(user_id);
    CREATE INDEX IF NOT EXISTS idx_members_trip ON trip_members(trip_id);
    CREATE INDEX IF NOT EXISTS idx_payments_trip ON settlement_payments(trip_id);
  `);
}

// 旧库兼容：CREATE TABLE IF NOT EXISTS 不会给已存在的表补新列，这里显式补上（不丢数据）
function migrate() {
  const trips = db.prepare('PRAGMA table_info(trips)').all().map(c => c.name);
  if (!trips.includes('lat')) db.exec('ALTER TABLE trips ADD COLUMN lat REAL');
  if (!trips.includes('lng')) db.exec('ALTER TABLE trips ADD COLUMN lng REAL');
  if (!trips.includes('share_code')) db.exec('ALTER TABLE trips ADD COLUMN share_code TEXT');
  // 分享码要能按码反查行程，且必须唯一（SQLite 的 ALTER TABLE 加不了 UNIQUE，用唯一索引补）
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_trips_share ON trips(share_code) WHERE share_code IS NOT NULL');
  const notes = db.prepare('PRAGMA table_info(notes)').all().map(c => c.name);
  if (!notes.includes('day')) db.exec('ALTER TABLE notes ADD COLUMN day INTEGER DEFAULT 1');
  const expenses = db.prepare('PRAGMA table_info(expenses)').all().map(c => c.name);
  if (!expenses.includes('split_type')) db.exec("ALTER TABLE expenses ADD COLUMN split_type TEXT DEFAULT 'none'");
  if (!expenses.includes('split_meta')) db.exec("ALTER TABLE expenses ADD COLUMN split_meta TEXT DEFAULT ''");
}

function seed() {
  // 开发账号：任何 mock 登录都映射到这个用户，方便四个队友联调
  db.exec(`INSERT OR IGNORE INTO users (id, openid, nickname, avatar)
           VALUES (1, 'mock-dev-user', '林川', '')`);

  const exists = db.prepare('SELECT COUNT(*) AS n FROM trips').get().n;
  if (exists > 0) {
    // 兼容已在使用的本地库：只补住宿种子，不覆盖队友已有的业务数据
    const first = db.prepare('SELECT id FROM trips ORDER BY id LIMIT 1').get();
    if (first) {
      db.prepare(`INSERT OR IGNORE INTO stays (trip_id, name, address, phone, note, lat, lng)
                  VALUES (?,?,?,?,?,?,?)`).run(first.id, '甲秀楼附近酒店',
        '贵阳市南明区翠微巷 12 号', '0851-85801234', '近地铁，步行到甲秀楼 5 分钟', 26.5729, 106.7042);
    }
    return;
  }

  // 行程：贵阳（对齐设计稿 s05 当日计划）
  const trip = db.prepare(`INSERT INTO trips
    (user_id, title, city, start_date, end_date, transport, cover, budget, status)
    VALUES (1, '贵阳 · 山城慢游', '贵阳', '2026-07-24', '2026-07-27', '高铁', '', 3200, 'upcoming')`).run();
  const tripId = Number(trip.lastInsertRowid);

  db.exec(`
    INSERT INTO trip_days (trip_id, day_index, date, weather, temp, route) VALUES
      (${tripId}, 1, '2026-07-24', '多云', '22~28℃', '青岩古镇 → 甲秀楼'),
      (${tripId}, 2, '2026-07-25', '晴', '23~30℃', '黔灵山公园 → 贵阳北站'),
      (${tripId}, 3, '2026-07-26', '阵雨', '21~26℃', '甲秀楼 → 河滨公园');

    INSERT INTO spots (id, name, city, category, address, hours, ticket, cover, rating) VALUES
      (1, '青岩古镇', '贵阳', '景点', '贵阳市花溪区青岩镇', '08:00-18:00', '10 元', '', 4.7),
      (2, '甲秀楼', '贵阳', '景点', '贵阳市南明区翠微巷', '全天开放', '免费', '', 4.6),
      (3, '黔灵山公园', '贵阳', '景点', '贵阳市云岩区枣山路', '06:30-22:00', '5 元', '', 4.8),
      (4, '贵阳北站', '贵阳', '交通', '贵阳市观山湖区西二环', '全天开放', '—', '', 4.2),
      (5, '宽窄巷子', '成都', '景点', '成都市青羊区金河路口宽窄巷子', '全天开放', '免费', '', 4.7),
      (6, '大熊猫繁育研究基地', '成都', '景点', '成都市成华区熊猫大道1375号', '07:30-18:00', '55 元', '', 4.9),
      (7, '故宫博物院', '北京', '景点', '北京市东城区景山前街4号', '08:30-17:00', '60 元', '', 4.9),
      (8, '颐和园', '北京', '景点', '北京市海淀区新建宫门路19号', '06:00-20:00', '30 元', '', 4.8),
      (9, '外滩', '上海', '景点', '上海市黄浦区中山东一路', '全天开放', '免费', '', 4.8),
      (10, '武康路历史文化街区', '上海', '景点', '上海市徐汇区武康路', '全天开放', '免费', '', 4.6),
      (11, '西湖风景名胜区', '杭州', '景点', '杭州市西湖区龙井路1号', '全天开放', '免费', '', 4.9),
      (12, '灵隐寺', '杭州', '景点', '杭州市西湖区法云弄1号', '07:00-18:15', '30 元', '', 4.8),
      (13, '大雁塔', '西安', '景点', '西安市雁塔区广场南路', '08:30-17:30', '40 元', '', 4.7),
      (14, '鼓浪屿', '厦门', '景点', '厦门市思明区鼓浪屿', '全天开放', '船票 35 元起', '', 4.8);

    INSERT INTO day_items (day_id, time, name, category, note, duration, lat, lng, sort_order) VALUES
      (1, '09:00', '青岩古镇', '景点', '西门进，先逛背街', '2.5h', 26.35, 106.66, 1),
      (1, '12:30', '古镇卤猪脚', '餐饮', '午餐', '1h', 26.35, 106.66, 2),
      (1, '15:00', '甲秀楼', '景点', '傍晚光线最好', '1.5h', 26.57, 106.71, 3),
      (1, '18:30', '二七路小吃街', '餐饮', '晚餐', '1.5h', 26.57, 106.70, 4);

    INSERT INTO stays (trip_id, name, address, phone, note, lat, lng) VALUES
      (${tripId}, '甲秀楼附近酒店', '贵阳市南明区翠微巷 12 号', '0851-85801234', '近地铁，步行到甲秀楼 5 分钟', 26.5729, 106.7042);

    INSERT INTO expenses (trip_id, category, amount, note, spent_on, payer_id) VALUES
      (${tripId}, '交通', 860, '往返高铁票', '2026-07-24', 1),
      (${tripId}, '住宿', 720, '甲秀楼附近酒店 3 晚', '2026-07-24', 1),
      (${tripId}, '餐饮', 320, '青岩古镇午餐 + 小吃', '2026-07-24', 1),
      (${tripId}, '门票', 45, '青岩古镇 + 黔灵山', '2026-07-25', 1);

    -- 费用分摊：把几笔账目在 2 人之间平摊（开发态第二个成员用 id=2 占位）
    INSERT INTO users (id, openid, nickname) VALUES (2, 'mock-dev-user-2', '旅伴');
    INSERT INTO trip_members (trip_id, user_id) VALUES (${tripId}, 1), (${tripId}, 2);
    INSERT INTO expense_splits (expense_id, user_id, amount) VALUES
      (1, 1, 430), (1, 2, 430),
      (2, 1, 360), (2, 2, 360),
      (3, 1, 160), (3, 2, 160);

    INSERT INTO checklists (trip_id, text, done, sort_order) VALUES
      (${tripId}, '身份证 / 学生证', 1, 1),
      (${tripId}, '充电器与充电宝', 1, 2),
      (${tripId}, '雨伞（贵阳多雨）', 0, 3),
      (${tripId}, '防晒与驱蚊', 0, 4);

    INSERT INTO notes (user_id, trip_id, title, body) VALUES
      (1, ${tripId}, '行前提醒', '身份证、充电器、雨伞别忘了'),
      (1, ${tripId}, '餐厅收藏', '二七路小吃街的丝娃娃，周六去');

    INSERT INTO favorites (user_id, spot_id, city, note) VALUES
      (1, 1, '贵阳', '古镇背街很出片'),
      (1, 3, '贵阳', '可以喂小猴子');
  `);
}

function reset() {
  db.exec(`
    DROP TABLE IF EXISTS settlement_payments;
    DROP TABLE IF EXISTS trip_members;
    DROP TABLE IF EXISTS stays;
    DROP TABLE IF EXISTS assistant_messages;
    DROP TABLE IF EXISTS notes;
    DROP TABLE IF EXISTS checklists;
    DROP TABLE IF EXISTS expense_splits;
    DROP TABLE IF EXISTS expenses;
    DROP TABLE IF EXISTS favorites;
    DROP TABLE IF EXISTS day_items;
    DROP TABLE IF EXISTS trip_days;
    DROP TABLE IF EXISTS spots;
    DROP TABLE IF EXISTS trips;
    DROP TABLE IF EXISTS users;
  `);
  init();
  seed();
  console.log('[db] 已重建并写入种子数据:', DB_PATH);
}

init();
migrate();
seed();

if (require.main === module && process.argv.includes('--reset')) {
  reset();
}

module.exports = { db, init, seed, reset, DB_PATH };
