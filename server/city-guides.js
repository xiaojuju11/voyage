// 内置热门城市攻略库 —— 快速规划的保底数据源（Owner: zxj）
//
// 背景：AI 排程原本依赖两条数据链——大模型（要 LLM_API_KEY）和高德 POI（要 AMAP_KEY），
// 都没配时只能排「老城区/博物馆」这种占位地点，不是用户要的「小红书式攻略」。
// 本文件手工整理 10 个热门城市的经典日路线：每城 3 条「片区线」，每线 4~5 个条目，
// 带时间、真实地点、分类、一句话推荐理由和建议时长。
//
// 使用方式：
//   1. 没配 LLM key 时，quick 接口直接按天数取片区拼路线（source='guide'）；
//   2. 配了 key 时，把本库地点作为候选喂给大模型，降低幻觉，模型失败仍回退到这里；
//   3. 行程模式的 AI 排程在城市地点库为空时，也借用本库候选。
//
// 内容约定（city-guides.test.js 有结构校验）：
//   time 升序 HH:MM；category 只能是 景点/餐饮/交通/住宿/购物；
//   name ≤ 20 字；note ≤ 40 字；每天 4~5 个条目且至少含一个餐饮或交通。
//   超过 3 天的行程按片区循环复用，标题加「深度游」标记。

const GUIDES = {
  北京: {
    days: [
      {
        area: '中轴线经典线',
        items: [
          { time: '08:30', name: '天安门广场', category: '景点', note: '想看升旗要赶早，安检排队久', duration: '1.5h' },
          { time: '10:30', name: '故宫博物院', category: '景点', note: '提前七天网上预约，中轴线走到底', duration: '3h' },
          { time: '13:30', name: '四合院炸酱面', category: '餐饮', note: '故宫东门附近老字号，顺路', duration: '1h' },
          { time: '15:00', name: '景山公园', category: '景点', note: '万春亭俯瞰紫禁城全景，日落最美', duration: '1.5h' },
          { time: '17:30', name: '王府井大街', category: '餐饮', note: '晚餐加逛街一条龙，烤鸭别错过', duration: '2h' }
        ]
      },
      {
        area: '胡同京味线',
        items: [
          { time: '09:00', name: '什刹海', category: '景点', note: '环湖溜达，胡同三轮车可体验', duration: '2h' },
          { time: '11:30', name: '南锣鼓巷', category: '餐饮', note: '小吃主街人多，胡同里更有味道', duration: '1.5h' },
          { time: '13:30', name: '雍和宫', category: '景点', note: '香火旺，进门赠香，注意着装', duration: '1.5h' },
          { time: '15:30', name: '五道营胡同', category: '购物', note: '小店咖啡馆集中，适合慢慢逛', duration: '1.5h' },
          { time: '18:00', name: '簋街', category: '餐饮', note: '小龙虾一条街，夜里才热闹', duration: '2h' }
        ]
      },
      {
        area: '皇家园林线',
        items: [
          { time: '08:30', name: '颐和园', category: '景点', note: '东宫门进，长廊到石舫再爬万寿山', duration: '3h' },
          { time: '12:00', name: '颐和园附近餐馆', category: '餐饮', note: '苏帮菜或简单面食垫肚子', duration: '1h' },
          { time: '13:30', name: '圆明园遗址', category: '景点', note: '重点看西洋楼遗址，园区很大', duration: '2h' },
          { time: '16:00', name: '清华或北大校园', category: '景点', note: '外围打卡即可，入校需预约', duration: '1.5h' }
        ]
      }
    ]
  },
  上海: {
    days: [
      {
        area: '外滩经典线',
        items: [
          { time: '09:30', name: '南京路步行街', category: '购物', note: '从人民广场一路逛到外滩', duration: '2h' },
          { time: '11:30', name: '沈大成或老字号本帮菜', category: '餐饮', note: '条头糕青团顺路带一份', duration: '1h' },
          { time: '13:00', name: '豫园', category: '景点', note: '江南园林，出园就是城隍庙商圈', duration: '2h' },
          { time: '16:00', name: '外滩', category: '景点', note: '万国建筑群，日落到亮灯最美', duration: '2h' },
          { time: '18:30', name: '外滩江景餐厅', category: '餐饮', note: '提前订位看夜景，预算高些', duration: '2h' }
        ]
      },
      {
        area: '浦东天际线',
        items: [
          { time: '10:00', name: '陆家嘴三件套', category: '景点', note: '上海中心朵云书院在 52 层', duration: '2.5h' },
          { time: '12:30', name: '正大广场', category: '餐饮', note: '选择多，人均可控', duration: '1h' },
          { time: '14:00', name: '滨江大道', category: '景点', note: '江边散步，对岸外滩视角绝佳', duration: '1.5h' },
          { time: '16:00', name: '船厂 1862 或艺仓美术馆', category: '景点', note: '老厂房改造，文艺感足', duration: '1.5h' },
          { time: '18:30', name: '浦江游览轮渡', category: '交通', note: '两块钱轮渡看两岸夜景，性价比高', duration: '1h' }
        ]
      },
      {
        area: '梧桐区文艺线',
        items: [
          { time: '10:00', name: '武康路', category: '景点', note: '武康大楼打卡，梧桐树老洋房', duration: '2h' },
          { time: '12:00', name: '安福路小馆', category: '餐饮', note: '多国料理聚集，随便挑不踩雷', duration: '1.5h' },
          { time: '14:00', name: '静安寺', category: '景点', note: '闹市金顶寺庙，拍出来很出片', duration: '1h' },
          { time: '15:30', name: '张园', category: '购物', note: '石库门改造街区，品牌店与展览', duration: '1.5h' },
          { time: '18:00', name: '巨鹿路 158 坊', category: '餐饮', note: '晚餐加小酒，年轻人聚集地', duration: '2h' }
        ]
      }
    ]
  },
  成都: {
    days: [
      {
        area: '老城休闲线',
        items: [
          { time: '09:00', name: '宽窄巷子', category: '景点', note: '早去人少，掏耳朵体验可试', duration: '2h' },
          { time: '11:00', name: '人民公园鹤鸣茶社', category: '景点', note: '盖碗茶配竹椅，成都慢生活的核心', duration: '1.5h' },
          { time: '13:00', name: '钟水饺或龙抄手', category: '餐饮', note: '老字号小吃套餐，红味甜甜辣辣', duration: '1h' },
          { time: '14:30', name: '武侯祠', category: '景点', note: '三国迷必来，红墙竹影出片', duration: '2h' },
          { time: '17:00', name: '锦里', category: '餐饮', note: '夜景亮灯后逛，小吃边走边吃', duration: '2h' }
        ]
      },
      {
        area: '熊猫市井线',
        items: [
          { time: '08:00', name: '大熊猫繁育研究基地', category: '景点', note: '一定早去，上午熊猫最活跃', duration: '3h' },
          { time: '12:00', name: '建设路小吃街', category: '餐饮', note: '锅盔冰粉蛋烘糕，本地学生食堂', duration: '1.5h' },
          { time: '14:30', name: '文殊院', category: '景点', note: '免费开放，院内素斋值得一试', duration: '1.5h' },
          { time: '16:30', name: '春熙路太古里', category: '购物', note: '裸眼 3D 大屏，潮流打卡地', duration: '2h' },
          { time: '18:30', name: '老码头火锅', category: '餐饮', note: '牛油锅底，怕辣点鸳鸯锅', duration: '2h' }
        ]
      },
      {
        area: '都江堰山水线',
        items: [
          { time: '08:00', name: '城际铁路前往都江堰', category: '交通', note: '犀浦站出发约半小时，提前买票', duration: '1h' },
          { time: '09:30', name: '都江堰景区', category: '景点', note: '鱼嘴分水堤看古人治水智慧', duration: '3h' },
          { time: '12:30', name: '南桥河边餐馆', category: '餐饮', note: '尤兔头和白果炖鸡是特色', duration: '1h' },
          { time: '14:00', name: '青城山前山', category: '景点', note: '「青城天下幽」，体力好可登顶', duration: '3h' },
          { time: '17:30', name: '返程回成都', category: '交通', note: '赶晚饭回市区吃串串', duration: '1h' }
        ]
      }
    ]
  },
  重庆: {
    days: [
      {
        area: '渝中半岛线',
        items: [
          { time: '09:30', name: '解放碑', category: '景点', note: '重庆地标，周边商场密集', duration: '1.5h' },
          { time: '11:00', name: '八一好吃街', category: '餐饮', note: '酸辣粉山城小汤圆，先垫肚子', duration: '1h' },
          { time: '13:00', name: '长江索道', category: '交通', note: '跨江缆车，往返票提前线上买', duration: '1.5h' },
          { time: '15:00', name: '山城步道', category: '景点', note: '第三步道看老重庆吊脚楼', duration: '2h' },
          { time: '18:30', name: '洪崖洞', category: '餐饮', note: '亮灯后才是千与千寻，先吃后逛', duration: '2.5h' }
        ]
      },
      {
        area: '文艺山城线',
        items: [
          { time: '09:30', name: '鹅岭二厂', category: '景点', note: '文创园区，《从你的全世界路过》取景', duration: '2h' },
          { time: '12:00', name: '交通茶馆', category: '餐饮', note: '老茶馆一碗沱茶，体验市井重庆', duration: '1h' },
          { time: '14:00', name: '李子坝轻轨站', category: '交通', note: '观景平台看轻轨穿楼，随时到都有人拍', duration: '1h' },
          { time: '15:30', name: '磁器口古镇', category: '景点', note: '主街商业化，拐进小胡同更有味道', duration: '2.5h' },
          { time: '18:30', name: '磁器口江湖菜', category: '餐饮', note: '辣子鸡毛血旺，江湖菜发源地', duration: '1.5h' }
        ]
      },
      {
        area: '南岸观景线',
        items: [
          { time: '10:00', name: '弹子石老街', category: '景点', note: '两江交汇视角，人比渝中少', duration: '2h' },
          { time: '12:30', name: '南滨路餐馆', category: '餐饮', note: '江景位看对岸渝中半岛', duration: '1.5h' },
          { time: '14:30', name: '龙门浩老街', category: '景点', note: '开埠建筑群，坡坡坎坎很重庆', duration: '1.5h' },
          { time: '16:30', name: '南山一棵树观景台', category: '景点', note: '日落前上山，等夜景亮灯', duration: '2h' },
          { time: '19:00', name: '南山泉水鸡', category: '餐饮', note: '山上特产，一鸡三吃', duration: '1.5h' }
        ]
      }
    ]
  },
  西安: {
    days: [
      {
        area: '博物馆与古城线',
        items: [
          { time: '08:30', name: '陕西历史博物馆', category: '景点', note: '免费但必须提前预约，珍宝馆值得加钱', duration: '3h' },
          { time: '12:00', name: '回民街', category: '餐饮', note: '泡馍肉夹馍灌汤包，主街选老字号', duration: '1.5h' },
          { time: '14:00', name: '钟鼓楼广场', category: '景点', note: '夜景更好，傍晚来可一并看', duration: '1.5h' },
          { time: '16:00', name: '西安城墙', category: '景点', note: '南门上墙租自行车，环骑一圈 14 公里', duration: '2.5h' },
          { time: '19:00', name: '大唐不夜城', category: '餐饮', note: '灯光秀和不倒翁小姐姐，晚上最热闹', duration: '2h' }
        ]
      },
      {
        area: '兵马俑临潼线',
        items: [
          { time: '08:00', name: '前往临潼的游 5 公交', category: '交通', note: '火车站东广场发车，别上黑车', duration: '1.5h' },
          { time: '09:30', name: '秦始皇帝陵博物院', category: '景点', note: '先看一号坑，请讲解或租导览器', duration: '3.5h' },
          { time: '13:30', name: '临潼本地餐馆', category: '餐饮', note: '火晶柿子饼和石榴汁别错过', duration: '1h' },
          { time: '15:00', name: '华清宫', category: '景点', note: '贵妃池遗址，《长恨歌》演出需另购票', duration: '2h' },
          { time: '18:00', name: '返程回市区', category: '交通', note: '末班游 5 别错过', duration: '1.5h' }
        ]
      },
      {
        area: '大雁塔休闲线',
        items: [
          { time: '09:30', name: '大雁塔北广场', category: '景点', note: '音乐喷泉整点有场次，先查时间', duration: '1.5h' },
          { time: '11:00', name: '大慈恩寺', category: '景点', note: '玄奘译经处，登塔另收费', duration: '1.5h' },
          { time: '12:30', name: '大悦城', category: '餐饮', note: '露台正对大雁塔，拍照吃饭两不误', duration: '1.5h' },
          { time: '14:30', name: '陕西民俗大观园或曲江池遗址', category: '景点', note: '曲江池适合骑车环湖', duration: '2h' },
          { time: '17:30', name: '永兴坊', category: '餐饮', note: '摔碗酒网红地，陕西各县美食集合', duration: '2h' }
        ]
      }
    ]
  },
  杭州: {
    days: [
      {
        area: '西湖经典环线',
        items: [
          { time: '09:00', name: '断桥与白堤', category: '景点', note: '早上去人少，一路走到孤山', duration: '2h' },
          { time: '11:30', name: '楼外楼', category: '餐饮', note: '西湖醋鱼东坡肉，老字号要排队', duration: '1.5h' },
          { time: '13:30', name: '苏堤', category: '景点', note: '六桥烟柳，骑车比步行省力', duration: '1.5h' },
          { time: '15:30', name: '雷峰塔', category: '景点', note: '登塔看西湖全景，日落时分最佳', duration: '1.5h' },
          { time: '18:00', name: '河坊街', category: '餐饮', note: '定胜糕龙须糖，南宋御街一并逛', duration: '2h' }
        ]
      },
      {
        area: '灵隐禅意线',
        items: [
          { time: '08:30', name: '灵隐寺与飞来峰', category: '景点', note: '先买飞来峰门票再进寺，早去清净', duration: '2.5h' },
          { time: '11:30', name: '灵隐寺十方苑素面', category: '餐饮', note: '一碗素面就是招牌', duration: '1h' },
          { time: '13:30', name: '龙井村', category: '景点', note: '茶山步道免费，茶农家里喝新茶', duration: '2h' },
          { time: '16:00', name: '九溪烟树', category: '景点', note: '溪水古道，秋天颜色最好看', duration: '1.5h' },
          { time: '18:30', name: '知味观', category: '餐饮', note: '猫耳朵和小笼，收尾吃得舒服', duration: '1.5h' }
        ]
      },
      {
        area: '运河都市线',
        items: [
          { time: '09:30', name: '拱宸桥与桥西历史街区', category: '景点', note: '博物馆扎堆，刀剪伞扇馆都免费', duration: '2h' },
          { time: '12:00', name: '运河边餐馆', category: '餐饮', note: '游步道旁选一家，吃完沿河走', duration: '1h' },
          { time: '13:30', name: '水上巴士七号线', category: '交通', note: '三块钱坐运河公交船，换个视角看杭州', duration: '1h' },
          { time: '15:00', name: '武林门或湖滨银泰', category: '购物', note: '市中心商圈，补货买手信', duration: '2h' },
          { time: '18:00', name: '新白鹿或外婆家', category: '餐饮', note: '杭帮菜平价连锁，人均不高', duration: '1.5h' }
        ]
      }
    ]
  },
  长沙: {
    days: [
      {
        area: '岳麓橘洲线',
        items: [
          { time: '09:00', name: '岳麓山', category: '景点', note: '南门索道上东门下，爱晚亭必看', duration: '2.5h' },
          { time: '12:00', name: '麓山南路', category: '餐饮', note: '大学城小吃一条街，便宜量大', duration: '1.5h' },
          { time: '14:30', name: '橘子洲头', category: '景点', note: '小火车代步，青年毛泽东雕像打卡', duration: '2h' },
          { time: '17:30', name: '文和友海信广场店', category: '餐饮', note: '复古社区场景，先取号再逛街', duration: '2h' },
          { time: '20:00', name: '坡子街', category: '餐饮', note: '黑色经典臭豆腐和糖油粑粑收尾', duration: '1h' }
        ]
      },
      {
        area: '博物馆与老街线',
        items: [
          { time: '09:00', name: '湖南博物院', category: '景点', note: '马王堆汉墓陈列必看，提前预约', duration: '3h' },
          { time: '12:30', name: '公交新村粉店', category: '餐饮', note: '雪里蕻肉丝粉，长沙人的早午餐', duration: '1h' },
          { time: '14:00', name: '太平老街', category: '景点', note: '贾谊故居顺路，麻石老街烟火气', duration: '1.5h' },
          { time: '16:00', name: '天心阁', category: '景点', note: '古城墙遗址，登阁看老城', duration: '1.5h' },
          { time: '18:00', name: '解放西路', category: '餐饮', note: '夜宵一条街，夜生活才刚开始', duration: '2h' }
        ]
      },
      {
        area: '城市地标线',
        items: [
          { time: '09:30', name: 'IFS 国金中心', category: '购物', note: '七楼雕塑打卡，商场里避暑避雨', duration: '2h' },
          { time: '11:30', name: '费大厨', category: '餐饮', note: '辣椒炒肉招牌，饭点要排队', duration: '1.5h' },
          { time: '13:30', name: '都正街', category: '景点', note: '冷门老街，比太平街安静得多', duration: '1.5h' },
          { time: '15:30', name: '杜甫江阁', category: '景点', note: '湘江边歇脚，周末晚有焰火观看点', duration: '1h' },
          { time: '17:30', name: '渔人码头或四方坪夜市', category: '餐饮', note: '本地夜市氛围，小龙虾烧烤', duration: '2h' }
        ]
      }
    ]
  },
  广州: {
    days: [
      {
        area: '老西关线',
        items: [
          { time: '08:30', name: '陶陶居早茶', category: '餐饮', note: '虾饺凤爪配普洱，一盅两件开场', duration: '1.5h' },
          { time: '10:30', name: '陈家祠', category: '景点', note: '岭南建筑雕刻巅峰，砖雕灰塑看细节', duration: '1.5h' },
          { time: '12:30', name: '上下九步行街', category: '餐饮', note: '银记肠粉南信双皮奶，边逛边吃', duration: '2h' },
          { time: '15:00', name: '永庆坊', category: '景点', note: '骑楼改造街区，粤剧艺术博物馆在旁边', duration: '1.5h' },
          { time: '17:30', name: '珠江夜游', category: '交通', note: '天字码头上船，看两岸亮灯', duration: '1.5h' }
        ]
      },
      {
        area: '新中轴线',
        items: [
          { time: '09:30', name: '广东省博物馆', category: '景点', note: '免费预约，「海上丝绸之路」展厅出色', duration: '2.5h' },
          { time: '12:30', name: '花城广场', category: '餐饮', note: '地下空间美食城选择多', duration: '1.5h' },
          { time: '14:30', name: '海心沙亚运公园', category: '景点', note: '小蛮腰最佳合影机位在这一带', duration: '1.5h' },
          { time: '16:30', name: '广州塔', category: '景点', note: '登塔观景或玩摩天轮，提前购票', duration: '2h' },
          { time: '19:00', name: '珠江新城粤菜馆', category: '餐饮', note: '烧鹅和白切鸡收尾，市区交通方便', duration: '1.5h' }
        ]
      },
      {
        area: '沙面与北京路线',
        items: [
          { time: '09:00', name: '沙面岛', category: '景点', note: '欧式老建筑群，晨光拍照人最少', duration: '2h' },
          { time: '11:30', name: '石室圣心大教堂', category: '景点', note: '远东巴黎圣母院，注意开放时间', duration: '1h' },
          { time: '12:30', name: '北京路', category: '餐饮', note: '千年古道遗址在步行街地面玻璃下', duration: '2h' },
          { time: '15:00', name: '东山口', category: '购物', note: '红砖洋楼小店，咖啡与买手店', duration: '2h' },
          { time: '17:30', name: '炳胜品味', category: '餐饮', note: '脆皮叉烧和鱼生，粤菜名店', duration: '1.5h' }
        ]
      }
    ]
  },
  厦门: {
    days: [
      {
        area: '鼓浪屿一日线',
        items: [
          { time: '08:30', name: '轮渡前往鼓浪屿', category: '交通', note: '游客走东渡邮轮中心码头，提前买票', duration: '1h' },
          { time: '09:30', name: '日光岩', category: '景点', note: '全岛制高点，早爬凉快人少', duration: '1.5h' },
          { time: '11:30', name: '龙头路', category: '餐饮', note: '鱼丸沙茶面馅饼，海鲜加工店比价再进', duration: '1.5h' },
          { time: '13:30', name: '菽庄花园', category: '景点', note: '钢琴博物馆在里面，四十四桥看海', duration: '1.5h' },
          { time: '16:00', name: '万国建筑漫步与返程', category: '景点', note: '老别墅巷子随便钻，赶末班轮渡回', duration: '2h' }
        ]
      },
      {
        area: '厦大环岛线',
        items: [
          { time: '09:00', name: '南普陀寺', category: '景点', note: '免费领香，素饼出了名的好吃', duration: '1.5h' },
          { time: '11:00', name: '厦门大学', category: '景点', note: '游客需提前在公众号预约入园', duration: '2h' },
          { time: '13:00', name: '厦大附近沙茶面', category: '餐饮', note: '大学路小店，加料看自己喜好', duration: '1h' },
          { time: '15:00', name: '环岛路骑行', category: '交通', note: '白城沙滩租车，沿海骑行看海', duration: '2h' },
          { time: '18:00', name: '曾厝垵', category: '餐饮', note: '文创渔村夜市，小吃管饱', duration: '2h' }
        ]
      },
      {
        area: '老城山海线',
        items: [
          { time: '09:30', name: '铁路文化公园', category: '景点', note: '老铁路改的步道，走一段就够', duration: '1h' },
          { time: '10:30', name: '万石植物园', category: '景点', note: '雨林区和多肉区出片，喷雾有时段', duration: '2.5h' },
          { time: '13:30', name: '八市', category: '餐饮', note: '第八市场，海鲜加工和古早味集中', duration: '1.5h' },
          { time: '15:30', name: '中山路步行街', category: '购物', note: '骑楼老街，黄则始花生汤顺路', duration: '2h' },
          { time: '18:00', name: '鹭江道海景晚餐', category: '餐饮', note: '对岸就是鼓浪屿夜景', duration: '1.5h' }
        ]
      }
    ]
  },
  昆明: {
    days: [
      {
        area: '滇池西山线',
        items: [
          { time: '09:00', name: '海埂大坝', category: '景点', note: '冬天红嘴鸥成群，喂鸥面包现场买', duration: '1.5h' },
          { time: '11:00', name: '云南民族村', category: '景点', note: '时间紧可跳过，村寨表演有场次', duration: '2.5h' },
          { time: '13:30', name: '滇池边菌子火锅', category: '餐饮', note: '雨季吃野生菌，注意煮熟煮透', duration: '1.5h' },
          { time: '15:30', name: '西山龙门', category: '景点', note: '索道上山，石窟栈道悬在崖壁上', duration: '2.5h' },
          { time: '18:30', name: '篆新农贸市场', category: '餐饮', note: '本地人买菜的菜市场，小吃摊很惊喜', duration: '1.5h' }
        ]
      },
      {
        area: '翠湖老城线',
        items: [
          { time: '09:00', name: '翠湖公园', category: '景点', note: '冬天也有海鸥，晨练氛围浓', duration: '1.5h' },
          { time: '10:30', name: '云南大学', category: '景点', note: '会泽院银杏道，老校区很出片', duration: '1h' },
          { time: '12:00', name: '文林街', category: '餐饮', note: '小锅米线和破酥包，学生食堂价', duration: '1.5h' },
          { time: '14:00', name: '陆军讲武堂', category: '景点', note: '黄色外墙拍照点，免费参观', duration: '1.5h' },
          { time: '16:00', name: '昆明老街与光华街', category: '购物', note: '老宅子里淘手信，鲜花饼现烤', duration: '2h' }
        ]
      },
      {
        area: '石林一日线',
        items: [
          { time: '08:00', name: '动车或专线前往石林', category: '交通', note: '昆明南站出发约二十分钟，提前购票', duration: '1.5h' },
          { time: '09:30', name: '石林风景区', category: '景点', note: '大小石林核心区两三小时，剑峰池必看', duration: '3h' },
          { time: '13:00', name: '彝族风味餐厅', category: '餐饮', note: '乳饼和彝家土八碗，景区门口选干净店', duration: '1h' },
          { time: '14:30', name: '返程昆明', category: '交通', note: '回程顺路可去斗南花市', duration: '1.5h' },
          { time: '16:30', name: '斗南花市', category: '购物', note: '亚洲最大鲜花市场，晚上拍卖更热闹', duration: '1.5h' }
        ]
      }
    ]
  }
};

// 兜底早餐与住宿推荐（R1）：
// 片区线本身只写了正餐，没有早饭和第二天的落脚点。这里按城市补一份，
// guidePlan 拼路线时自动挂到每天最前面（早餐）和最后面（住宿）。
// 约定：只给「区域 + 人均参考」，不写实时房价/房态，避免误导预订。
const CITY_EXTRAS = {
  北京: {
    breakfasts: [
      { name: '姚记炒肝鼓楼店', note: '炒肝配包子，早上七点就排队' },
      { name: '护国寺小吃街', note: '豆汁焦圈豌豆黄，老北京早点一网打尽' },
      { name: '老磁器口豆汁店', note: '天坛北门老铺，豆汁配焦圈' },
      { name: '锦芳小吃（磁器口）', note: '面茶配糖耳朵，老北京甜口早点' },
    ],
    extras: [
      { name: '天坛公园', note: '祈年殿回音壁，早上看大爷遛鸟' },
      { name: '国子监与孔庙', note: '国子监街安静，古树和牌楼好看' },
      { name: '798 艺术区', note: '旧厂房改的画廊区，慢慢逛半天' }
    ],
    stays: [
      { name: '前门大栅栏片区', note: '地铁2/7号线，步行到天安门20分钟，人均约300元' },
      { name: '三里屯工体片区', note: '夜生活商圈，地铁10号线直达，人均约400元' },
      { name: '西单金融街片区', note: '地铁1/4号线，逛西单方便，人均约350元' },
      { name: '国贸 CBD 片区', note: '地铁 1/10 号线，商务出行方便，人均约 420 元' }
    ]
  },
  上海: {
    breakfasts: [
      { name: '大壶春生煎', note: '老字号生煎，配一碗咖喱牛肉汤' },
      { name: '小杨生煎（吴江路）', note: '皮薄汁多，趁热吃最香' },
      { name: '老盛昌汤包', note: '汤包配小馄饨，本地人的早饭' },
      { name: '沈大成（南京东路）', note: '糕团配小馄饨，上海早点老味道' },
    ],
    extras: [
      { name: '田子坊', note: '弄堂小店密集，买手信方便' },
      { name: '外滩源', note: '外滩背面安静一段，傍晚看陆家嘴' },
      { name: '上海博物馆', note: '青铜与书画馆藏强，需提前预约' }
    ],
    stays: [
      { name: '人民广场南京东路', note: '地铁1/2/8号线换乘核心，人均约400元' },
      { name: '静安寺片区', note: '商圈安静，去外滩豫园都近，人均约450元' },
      { name: '新天地淮海路', note: '石库门街区，地铁1/10/13号线，人均约480元' },
      { name: '徐家汇片区', note: '地铁 1/9/11 号线，逛街吃饭都方便，人均约 400 元' }
    ]
  },
  成都: {
    breakfasts: [
      { name: '赖汤圆总店', note: '甜水面配汤圆，成都人的早饭' },
      { name: '龙抄手春熙路总店', note: '红油抄手配锅盔，一碗就饱' },
      { name: '甘记肥肠粉', note: '肥肠粉加冒节子，重口但过瘾' },
      { name: '钟水饺（武侯祠）', note: '红油水饺配甜水面，早上也开门' },
    ],
    extras: [
      { name: '杜甫草堂', note: '竹林红墙，慢慢逛两小时' },
      { name: '望江楼公园', note: '薛涛井与竹海，江边散步清静' },
      { name: '九眼桥', note: '夜里江边灯火，适合收尾喝一杯' }
    ],
    stays: [
      { name: '春熙路太古里', note: '地铁2/3号线，逛吃都在步行圈，人均约250元' },
      { name: '宽窄巷子周边', note: '老城院落民宿多，出门就是巷子，人均约200元' },
      { name: '玉林路片区', note: '小酒馆与串串店密集，夜生活方便，人均约220元' },
      { name: '天府广场骡马市', note: '地铁1号线，市中心交通便利，人均约260元' }
    ]
  },
  重庆: {
    breakfasts: [
      { name: '花市豌杂面', note: '豌杂面二两，重庆人的早晨' },
      { name: '胖妹面庄（较场口）', note: '牛肉面辣得实在，早上就排队' },
      { name: '老麻抄手', note: '抄手配凉糕，麻得刚好' },
      { name: '吴抄手', note: '清汤抄手配锅魁，不辣也能吃' },
    ],
    extras: [
      { name: '李子坝轻轨穿楼', note: '观景平台看轻轨进楼，拍照必到' },
      { name: '重庆中国三峡博物馆', note: '免费，看三峡文物与城市史' },
      { name: '朝天门码头', note: '两江交汇处，傍晚看船来船往' }
    ],
    stays: [
      { name: '解放碑洪崖洞', note: '夜景中心，地铁1/2号线，人均约250元' },
      { name: '南滨路', note: '江景房看对岸灯火，人均约300元' },
      { name: '观音桥', note: '商圈大，地铁3/9号线，吃住都方便，人均约230元' },
      { name: '解放碑', note: '老城中心，步行可到洪崖洞，人均约 280 元' }
    ]
  },
  西安: {
    breakfasts: [
      { name: '老孙家肉丸糊辣汤', note: '糊辣汤配馍，西安的早市味道' },
      { name: '子午路张记肉夹馍', note: '腊汁肉夹馍配粉丝汤，早上就开门' },
      { name: '贾三灌汤包子', note: '回民街灌汤包，配八宝稀饭' },
      { name: '老碗会（钟楼）', note: 'biangbiang 面与甑糕，早饭管饱' },
    ],
    extras: [
      { name: '碑林博物馆', note: '石刻书法精华，一小时看重点' },
      { name: '大唐芙蓉园', note: '晚上灯光与演出，先查场次时间' },
      { name: '小雁塔与西安博物院', note: '人少清静，看唐代小雁塔' }
    ],
    stays: [
      { name: '钟楼回民街', note: '地铁2号线，去哪儿都方便，人均约220元' },
      { name: '大雁塔曲江', note: '新区酒店新，晚上可看喷泉，人均约280元' },
      { name: '小寨长安路', note: '地铁2号线，高校商圈吃饭便宜，人均约200元' },
      { name: '北大街钟楼', note: '地铁 2 号线，去城墙与回民街都近，人均约 240 元' }
    ]
  },
  杭州: {
    breakfasts: [
      { name: '游埠豆浆', note: '咸豆浆配油条烧饼，本地早点' },
      { name: '新丰小吃（延安路）', note: '虾肉小笼配牛肉粉丝，实惠管饱' },
      { name: '奎元馆片儿川', note: '老字号面馆，一碗片儿川开场' },
      { name: '知味观（湖滨）', note: '小笼配猫耳朵，老字号早点' },
    ],
    extras: [
      { name: '西溪湿地', note: '坐摇橹船进芦苇荡，半天刚好' },
      { name: '南宋官窑博物馆', note: '小众安静，看青瓷与龙窑' },
      { name: '小河直街', note: '运河边老街区，咖啡小店多' }
    ],
    stays: [
      { name: '西湖湖滨', note: '步行到断桥十分钟，人均约400元' },
      { name: '武林门凤起路', note: '地铁1号线，商圈吃饭方便，人均约320元' },
      { name: '河坊街南宋御街', note: '老城步行街，晚上逛吃方便，人均约300元' },
      { name: '黄龙体育中心', note: '去西湖西线近，环境安静，人均约 300 元' }
    ]
  },
  长沙: {
    breakfasts: [
      { name: '公交新村粉店', note: '雪里蕻肉丝粉，长沙人的早午餐' },
      { name: '刘聋子米粉', note: '牛肉粉加码，辣得地道' },
      { name: '双燕楼馄饨', note: '绉纱馄饨配葱油饼，老长沙味' },
      { name: '杨裕兴面馆', note: '鸡蛋面配卤蛋，长沙老面馆' },
    ],
    extras: [
      { name: '谢子龙影像艺术馆', note: '建筑出片，靠江边可顺路散步' },
      { name: '梅溪湖国际文化艺术中心', note: '曲面建筑，湖边夜景好看' },
      { name: '长沙简牍博物馆', note: '免费，看走马楼吴简' }
    ],
    stays: [
      { name: '五一广场', note: '地铁1/2号线换乘，夜宵街在楼下，人均约230元' },
      { name: '岳麓山大学城', note: '安静便宜，去岳麓山步行可达，人均约160元' },
      { name: '北辰三角洲', note: '湘江边新区，江景房视野好，人均约280元' },
      { name: '大学城后湖', note: '艺术园与后湖边上，人少清静，人均约180元' }
    ]
  },
  广州: {
    breakfasts: [
      { name: '银记肠粉', note: '布拉肠配艇仔粥，老广早餐' },
      { name: '陶陶居（早茶）', note: '一盅两件，虾饺烧卖必点' },
      { name: '点都德（早茶）', note: '全天早茶，凤爪肠粉都稳' },
      { name: '伍湛记及第粥', note: '及第粥配油条，广州人早饭' },
    ],
    extras: [
      { name: '白云山', note: '爬一段云台花园，俯瞰城市' },
      { name: '黄埔古港', note: '古村与糖水铺，江边慢走' },
      { name: '越秀公园五羊石像', note: '老城地标，顺路看中山纪念堂' }
    ],
    stays: [
      { name: '北京路上下九', note: '老城中心，早茶店密集，人均约250元' },
      { name: '珠江新城', note: '新区高楼，地铁3/5号线，人均约380元' },
      { name: '天河体育中心', note: '地铁1/3号线换乘，商圈密集，人均约320元' },
      { name: '北京路步行街', note: '老城逛街方便，早茶店多，人均约 300 元' }
    ]
  },
  厦门: {
    breakfasts: [
      { name: '浮屿面线糊', note: '面线糊配油条，闽南人的早饭' },
      { name: '1980 烧肉粽', note: '肉粽配花生汤，一甜一咸刚好' },
      { name: '月华沙茶面', note: '沙茶面加豆干，汤头浓' },
      { name: '黄则和花生汤', note: '花生汤配糯米糕，甜口早饭' },
    ],
    extras: [
      { name: '沙坡尾', note: '老渔港文创区，傍晚看船与日落' },
      { name: '集美学村', note: '嘉庚建筑，龙舟池边走走' },
      { name: '五缘湾湿地公园', note: '看海与候鸟，骑行很舒服' }
    ],
    stays: [
      { name: '中山路轮渡', note: '去鼓浪屿码头步行可达，人均约300元' },
      { name: '曾厝垵', note: '海边民宿聚集，出门就是环岛路，人均约220元' },
      { name: '厦大南普陀', note: '思明南路口，逛厦大与南普陀步行可达，人均约260元' },
      { name: '会展中心软件园', note: '新区酒店新，去环岛路方便，人均约 240 元' }
    ]
  },
  昆明: {
    breakfasts: [
      { name: '建新园过桥米线', note: '老字号米线，汤头清爽' },
      { name: '文山早点', note: '荷包蛋米线配烤肉，本地人吃法' },
      { name: '端仕小锅卤饵丝', note: '小锅现煮，饵丝软糯' },
      { name: '福照楼（早点）', note: '烧饵块配豆浆，昆明街头早饭' },
    ],
    extras: [
      { name: '官渡古镇', note: '老街上吃官渡粑粑，看金刚塔' },
      { name: '黑龙潭公园', note: '唐梅宋柏，清幽好走' },
      { name: '云南铁路博物馆', note: '窄轨火车与老站房，小众但有趣' }
    ],
    stays: [
      { name: '翠湖文林街', note: '老城文化区，步行逛云大，人均约220元' },
      { name: '南屏街', note: '交通方便，逛街吃饭都近，人均约200元' },
      { name: '滇池路海埂', note: '靠滇池，早上可去看海鸥，人均约260元' },
      { name: '翠湖片区', note: '老城中心，走路逛翠湖与讲武堂，人均约 230 元' }
    ]
  }
};

function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

// 归一化城市名：去掉行政区划后缀再比对，「成都市」「北京市」都能命中
function normalizeCity(city) {
  return String(city || '').trim().replace(/(特别行政区|自治区|自治州|地区|盟|市)$/, '');
}

function findGuide(city) {
  const key = normalizeCity(city);
  if (!key) return null;
  if (GUIDES[key]) return { name: key, days: GUIDES[key].days };
  const lower = key.toLowerCase();
  for (const [name, g] of Object.entries(GUIDES)) {
    if (name.toLowerCase() === lower) return { name, days: g.days };
  }
  return null;
}

function cityNames() {
  return Object.keys(GUIDES);
}

// 库内全部去重地点名（交通条目除外），给大模型当候选
function guideSpots(guide) {
  const seen = new Set();
  (guide ? guide.days : []).forEach(d => {
    (d.items || []).forEach(it => {
      if (it && it.name && it.category !== '交通') seen.add(it.name);
    });
  });
  return Array.from(seen);
}

// 按给定日期序列拼路线：超过片片区数时循环复用，area 加「深度游」标记
// R1：每天自动补一条早餐（当天 10 点前没有餐饮时）和一条住宿推荐，再按时间排序。
function guidePlan(city, dates) {
  const guide = findGuide(city);
  if (!guide) return null;
  const extras = CITY_EXTRAS[guide.name] || {};
  const stays = extras.stays || [];
  const breakfasts = extras.breakfasts || (extras.breakfast ? [extras.breakfast] : []);
  const spare = (extras.extras || []).map(it => Object.assign({}, it));
  const usedSpots = new Set();

  const days = dates.map((date, i) => {
    const src = guide.days[i % guide.days.length];
    const reused = i >= guide.days.length;
    const items = src.items.map(it => Object.assign({}, it));

    // 超过片区线数时会复用前面的线路：把已经出现过的景点换成该城市还没用过的备选景点，
    // 避免「第 4 天和第 1 天一模一样」。
    items.forEach(it => {
      if (it.category !== '景点') return;
      if (!usedSpots.has(it.name)) {
        usedSpots.add(it.name);
        return;
      }
      if (!reused) return;
      const idx = spare.findIndex(s => s.name && !usedSpots.has(s.name));
      if (idx < 0) return;
      const pick = spare.splice(idx, 1)[0];
      it.name = pick.name;
      if (pick.note) it.note = pick.note;
      usedSpots.add(pick.name);
    });

    const hasMorningMeal = items.some(it => it.category === '餐饮' && minutesOf(it.time) < 10 * 60);
    if (!hasMorningMeal && breakfasts.length) {
      // 早餐按天轮换，卡在当天第一件事之前 45 分钟，最早不早于 07:00、最晚 08:00
      // 每城备了 4 家，四天行程正好错开不重样
      const bIdx = i % breakfasts.length;
      const bf = breakfasts[bIdx];
      const firstMin = items.reduce((min, it) => Math.min(min, minutesOf(it.time)), 9 * 60);
      const bMin = Math.max(7 * 60, Math.min(8 * 60, firstMin - 45));
      const bTime = String(Math.floor(bMin / 60)).padStart(2, '0') + ':' + String(bMin % 60).padStart(2, '0');
      items.push({
        time: bTime, name: bf.name, category: '餐饮',
        note: bf.note, duration: '40 分钟'
      });
    }
    const stay = stays.length ? stays[i % stays.length] : null;
    if (stay) {
      items.push({ time: '21:00', name: stay.name, category: '住宿', note: stay.note, duration: '过夜' });
    }
    items.sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
    return {
      date,
      area: i < guide.days.length ? src.area : src.area + '（深度游）',
      items
    };
  });
  return { title: guide.name + ' · 经典路线', days, source: 'guide' };
}

// 供大模型/兜底规划复用：某城市的住宿与早餐推荐（无该城市时返回空）
function guideStays(city) {
  const key = normalizeCity(city);
  const extra = CITY_EXTRAS[key];
  return extra ? (extra.stays || []).map(s => Object.assign({}, s)) : [];
}

function guideBreakfasts(city) {
  const key = normalizeCity(city);
  const extra = CITY_EXTRAS[key];
  if (!extra) return [];
  const list = extra.breakfasts || (extra.breakfast ? [extra.breakfast] : []);
  return list.map(b => Object.assign({}, b));
}

// index 可选：按天轮换早点，默认第一家常吃店
function guideBreakfast(city, index) {
  const list = guideBreakfasts(city);
  if (!list.length) return null;
  const i = Number(index) || 0;
  return list[i % list.length];
}

// 该城市还没写进片区线的备选景点（用于超长行程换花样）
function guideExtras(city) {
  const key = normalizeCity(city);
  const extra = CITY_EXTRAS[key];
  return extra && extra.extras ? extra.extras.map(s => Object.assign({}, s)) : [];
}

module.exports = {
  GUIDES, CITY_EXTRAS, findGuide, cityNames, guideSpots, guidePlan,
  guideStays, guideBreakfast, guideBreakfasts, guideExtras, normalizeCity
};
