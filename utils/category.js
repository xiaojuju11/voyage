'use strict';

const THEME = require('./theme.js');

function catKey(category) {
  const c = String(category || '').trim();
  if (/餐饮|美食|饭|小吃|茶|咖啡|吃/.test(c)) return 'food';
  if (/交通|高铁|飞机|机场|火车|地铁|打车|自驾/.test(c)) return 'transit';
  if (/住宿|酒店|民宿|客栈/.test(c)) return 'stay';
  if (/购物|特产|伴手礼|逛街/.test(c)) return 'shop';
  if (/景点|玩|公园|古镇|人文|打卡|博物/.test(c)) return 'spot';
  return 'other';
}

function catColor(category) {
  const k = catKey(category);
  const map = {
    spot: { fg: THEME.CAT_SPOT, bg: THEME.CAT_SPOT_BG },
    food: { fg: THEME.CAT_FOOD, bg: THEME.CAT_FOOD_BG },
    transit: { fg: THEME.CAT_TRANSIT, bg: THEME.CAT_TRANSIT_BG },
    stay: { fg: THEME.CAT_STAY, bg: THEME.CAT_STAY_BG },
    shop: { fg: THEME.CAT_SHOP, bg: THEME.CAT_SHOP_BG },
    other: { fg: THEME.INK_SECONDARY, bg: THEME.BG_SUBTLE }
  };
  return map[k] || map.other;
}

module.exports = { catKey, catColor };
