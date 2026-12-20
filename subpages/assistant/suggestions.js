// 按当前真实行程动态生成快捷提问建议
function buildSuggestions(trip) {
  if (trip && trip.city) {
    const city = trip.city;
    const title = trip.title || city;
    return [
      { id: 1, icon: 'weather', text: city + '近期天气和避雨建议' },
      { id: 2, icon: 'clock', text: '帮我评估「' + title + '」的日程节奏' },
      { id: 3, icon: 'dining', text: city + '有哪些值得去的地道美食' },
      { id: 4, icon: 'wallet', text: '「' + title + '」当前预算和花费怎么样' }
    ];
  }
  return [
    { id: 1, icon: 'compass', text: '帮我推荐一个适合 3 天游玩的城市' },
    { id: 2, icon: 'clock', text: '自由行每天安排几个地点比较合适' },
    { id: 3, icon: 'backpack', text: '出行前需要准备哪些常用物品' },
    { id: 4, icon: 'wallet', text: '结伴旅行怎么规划预算和分摊' }
  ];
}

module.exports = { buildSuggestions };
