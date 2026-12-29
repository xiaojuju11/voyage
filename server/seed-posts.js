// 社区「演示笔记」种子数据 —— Voyage 后端
//
// 用途：演示 / 答辩时「好去处」不是一片空白，而是像小红书一样的图文笔记流。
//
// 设计约束（很重要，别改成假的）：
// 1) 只在 development 且 posts 表为空时写入，绝不覆盖或删除用户真实发布的内容；
// 2) 图片先复制到 server/uploads/items/，帖子里只存 /uploads/items/xxx.jpg，
//    这样能通过接口的图片白名单（isAllowedItemImageUrl），模拟器和真机都能显示；
// 3) 作者是演示账号（openid 前缀 demo-author-），不绑定真实微信用户；
// 4) 帖子是真实入库的 posts 记录，所以能点开详情、能点赞、能评论，不是前端假卡片。
//
// 想换文案 / 换图只改下面的 DEMO_POSTS，重新执行 `node db.js --reset` 即可重建。

const fs = require('fs');
const path = require('path');
const config = require('./config');

const IMG_ROOT = path.join(__dirname, '..', 'images');
const ITEM_DIR = config.ITEM_MEDIA_DIR;
const ITEM_PREFIX = '/uploads/items/';

const DEMO_AUTHORS = [
  { openid: 'demo-author-ayu', nickname: '阿柚在旅行' },
  { openid: 'demo-author-xiaoman', nickname: '小满的周末' },
  { openid: 'demo-author-alan', nickname: '山里的阿岚' }
];

// src: 相对 images/ 的源图；name: 复制到 /uploads/items/ 下的文件名（命中白名单正则）
const DEMO_POSTS = [
  {
    author: 'demo-author-ayu',
    city: '贵阳',
    title: '甲秀楼夜景｜贵阳人下班后的散步路线',
    content: '傍晚六点半到南明河边，天还没黑，楼上的灯先亮了。\n沿着河走到浮玉桥，风很凉，拍照的人不多。\n地铁 1 号线河滨公园站下，走过去十分钟。',
    tags: ['城市漫步', '夜景', '免费'],
    images: [{ src: 'trips/img/thumb_jiaxiu.jpg', name: 'demo-jiaxiu.jpg' }]
  },
  {
    author: 'demo-author-xiaoman',
    city: '贵阳',
    title: '青岩古镇半日｜石板路、卤猪脚和玫瑰糖',
    content: '从市区坐车过去四十分钟，门票十块。\n古镇不大，慢慢逛两三个小时刚好。\n卤猪脚和状元蹄都在这条街上，玫瑰糖记得带一包走。',
    tags: ['古镇', '周末去哪儿', '小吃'],
    images: [{ src: 'trips/img/thumb_qingyan.jpg', name: 'demo-qingyan.jpg' }]
  },
  {
    author: 'demo-author-ayu',
    city: '成都',
    title: '成都两天一夜｜宽窄巷子到玉林路',
    content: '第一天下午逛宽窄巷子，青瓦屋顶后面就是高楼，意外地好看。\n晚上去玉林路吃串串，两个人吃到撑。\n第二天八点前进熊猫基地，晚一点就只能看人。',
    tags: ['成都', '两天一夜', 'citywalk'],
    images: [{ src: 'trips/img/hero_chengdu.jpg', name: 'demo-chengdu.jpg' }]
  },
  {
    author: 'demo-author-xiaoman',
    city: '成都',
    title: '人民公园喝茶实录｜一杯茶坐一下午',
    content: '鹤鸣茶社人不少，找个靠水的位置坐下。\n点一碗盖碗茶可以一直续水，坐一下午没人和你抢位置。\n旁边有掏耳朵的师傅，胆大可以试一次。',
    tags: ['成都', '茶馆', '慢生活'],
    images: [{ src: 'story/chengdu-teahouse.jpg', name: 'demo-teahouse.jpg' }]
  },
  {
    author: 'demo-author-alan',
    city: '杭州',
    title: '环西湖骑行｜顺时针走人少一半',
    content: '从断桥出发顺时针骑，上午人明显少。\n北山街到苏堤这一段树荫最多，骑起来最舒服。\n一圈十二公里左右，慢慢骑两个多小时。',
    tags: ['杭州', '骑行', '西湖'],
    images: [{ src: 'trips/img/thumb_huaxi.jpg', name: 'demo-xihu.jpg' }]
  },
  {
    author: 'demo-author-alan',
    city: '贵阳',
    title: '黔灵山半日徒步｜城市边上的森林',
    content: '门票五块，从正门进去一路都是树荫。\n上山四十分钟左右到弘福寺，路上能看到猴子。\n猴子会抢吃的，背包拉链记得拉好。',
    tags: ['徒步', '贵阳', '半日游'],
    images: [{ src: 'story/hero-river.jpg', name: 'demo-qianling.jpg' }]
  }
];

// 把源图复制到上传目录，返回可直接入库的 /uploads/items/xxx 路径
function ensureImage(image) {
  const src = path.join(IMG_ROOT, image.src);
  const dest = path.join(ITEM_DIR, image.name);
  try {
    if (!fs.existsSync(dest) && fs.existsSync(src)) {
      fs.mkdirSync(ITEM_DIR, { recursive: true });
      fs.copyFileSync(src, dest);
    }
    return fs.existsSync(dest) ? ITEM_PREFIX + image.name : '';
  } catch (err) {
    console.warn('[seed-posts] 复制图片失败:', image.src, err.message);
    return '';
  }
}

function ensureAuthor(db, author) {
  const found = db.prepare('SELECT id FROM users WHERE openid = ?').get(author.openid);
  if (found) return found.id;
  const r = db.prepare('INSERT INTO users (openid, nickname) VALUES (?, ?)')
    .run(author.openid, author.nickname);
  return Number(r.lastInsertRowid);
}

module.exports = function seedDemoPosts(db) {
  // 生产环境不塞演示内容；开发环境只在「一条笔记都没有」时补一次
  if (config.isProd) return;
  if (!db) return;
  const existing = db.prepare('SELECT COUNT(*) AS c FROM posts').get().c;
  if (existing > 0) return;

  const authorIds = {};
  DEMO_AUTHORS.forEach((a) => { authorIds[a.openid] = ensureAuthor(db, a); });

  let inserted = 0;
  const created = [];
  DEMO_POSTS.forEach((post, index) => {
    const images = (post.images || []).map(ensureImage).filter(Boolean);
    if (!images.length) return;
    // 越靠后的越新，列表按 id 倒序，最后一条会出现在最上面
    const offset = '-' + (DEMO_POSTS.length - index) * 6 + ' hours';
    const r = db.prepare(`INSERT INTO posts (user_id, title, content, city, images, tags, created_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))`).run(
      authorIds[post.author] || Object.values(authorIds)[0],
      post.title,
      post.content,
      post.city,
      JSON.stringify(images),
      JSON.stringify(post.tags || []),
      offset
    );
    created.push({ id: Number(r.lastInsertRowid), author: post.author });
    inserted += 1;
  });

  // 演示作者互相点几个赞，避免整个社区看起来全是 0 赞
  const authorOpenids = Object.keys(authorIds);
  created.forEach((post, index) => {
    const want = (index % authorOpenids.length) + 1;
    let added = 0;
    authorOpenids.forEach((openid) => {
      if (added >= want || openid === post.author) return;
      db.prepare('INSERT OR IGNORE INTO post_likes (post_id, user_id) VALUES (?, ?)')
        .run(post.id, authorIds[openid]);
      added += 1;
    });
  });

  if (inserted) console.log(`[db] 已写入 ${inserted} 条演示笔记（作者为演示账号，可在 posts 表删除）`);
};
