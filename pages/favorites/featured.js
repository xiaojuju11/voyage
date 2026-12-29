// 好去处「编辑推荐」冷启动内容 —— Owner: py
// 设计约束：
// 1) 纯本地静态数据，不发请求、不写 posts 表，不冒充用户发布的内容；
// 2) 只在「好去处」还没有任何笔记 / 路线攻略时展示，避免整页空白；
// 3) 点卡片不会打开一篇假笔记，而是切到「找景点」按城市检索本地地点库，
//    所以这里的城市、门票、开放时间都取自真实的种子地点数据；
// 4) 封面全部复用仓库里已有的本地图片，不引外链，避免图片失效。

module.exports = [
  {
    key: 'feat-jiaxiu',
    city: '贵阳',
    title: '甲秀楼与南明河，傍晚最好看',
    desc: '免费 · 全天开放',
    tag: '城市地标',
    cover: '/images/trips/img/thumb_jiaxiu.jpg'
  },
  {
    key: 'feat-qingyan',
    city: '贵阳',
    title: '青岩古镇：半日走完的石板老街',
    desc: '门票 10 元 · 08:00-18:00',
    tag: '古镇',
    cover: '/images/trips/img/thumb_qingyan.jpg'
  },
  {
    key: 'feat-kuanzhai',
    city: '成都',
    title: '宽窄巷子的老屋顶与盖碗茶',
    desc: '免费 · 全天开放',
    tag: '老街',
    cover: '/images/trips/img/hero_chengdu.jpg'
  },
  {
    key: 'feat-teahouse',
    city: '成都',
    title: '人民公园喝一碗茶，坐一下午',
    desc: '茶馆 · 人均几十元',
    tag: '慢生活',
    cover: '/images/story/chengdu-teahouse.jpg'
  },
  {
    key: 'feat-xihu',
    city: '杭州',
    title: '环西湖一圈，从断桥走到苏堤',
    desc: '免费 · 全天开放',
    tag: '湖景',
    cover: '/images/trips/img/thumb_huaxi.jpg'
  }
];
