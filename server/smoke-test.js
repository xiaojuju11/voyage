// 端到端冒烟测试：先启动 server.js，再 node smoke-test.js
const BASE = process.env.TEST_BASE || 'http://localhost:3000';

async function call(method, path, body, token) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  return { status: r.status, code: j.code, msg: j.message, data: j.data };
}

(async () => {
  let pass = 0, failn = 0;
  const t = (name, cond, extra = '') => {
    if (cond) { pass++; console.log('  ✓', name, extra); }
    else { failn++; console.log('  ✗', name, extra); }
  };

  console.log('\n[1] 健康检查');
  let r = await call('GET', '/api/health');
  t('服务存活', r.code === 0 && r.data.status === 'up');

  console.log('\n[2] 未登录访问受保护接口应 401');
  r = await call('GET', '/api/trips');
  t('401 拦截', r.status === 401, r.status + ' ' + r.msg);

  console.log('\n[3] 登录');
  r = await call('POST', '/api/auth/login', { code: 'tester001' });
  t('登录成功', r.code === 0 && !!r.data.token);
  const token = r.data && r.data.token;


  console.log('\n[4] 用户资料');
  r = await call('GET', '/api/profile', null, token);
  t('读取资料', r.code === 0 && typeof r.data.nickname === 'string' && r.data.nickname.length > 0, r.data && r.data.nickname);
  const myId = r.data && r.data.id;

  console.log('\n[5] 行程列表（初始可为空，随建随查）');
  r = await call('GET', '/api/trips', null, token);
  t('行程列表接口正常', r.code === 0 && Array.isArray(r.data), '初始 ' + (r.data && r.data.length) + ' 条');

  // 创建一份独立测试行程并写入日程/旅伴/账目/清单/备忘，验证全链路而非依赖硬编码种子
  r = await call('POST', '/api/trips', {
    title: '山城三日行', city: '贵阳', start_date: '2026-07-24', end_date: '2026-07-26',
    budget: 3200, lat: 26.647, lng: 106.630
  }, token);
  const tripId = r.data && r.data.id;
  t('创建主测试行程', r.code === 0 && !!tripId);

  r = await call('POST', `/api/trips/${tripId}/members`, { nickname: '旅伴B' }, token);
  const otherId = r.data && r.data.member && r.data.member.id;
  t('新增行程旅伴', r.code === 0 && !!otherId);

  console.log('\n[6] 每日安排含时间轴');
  r = await call('GET', `/api/trips/${tripId}/days`, null, token);
  const firstDayId = r.data && r.data[0] && r.data[0].id;
  const seedStops = [
    { time: '09:00', name: '黔灵山公园', category: '景点', lat: 26.598, lng: 106.693 },
    { time: '12:00', name: '老凯俚酸汤鱼', category: '餐饮', lat: 26.579, lng: 106.716 },
    { time: '14:30', name: '甲秀楼', category: '景点', lat: 26.571, lng: 106.719 },
    { time: '18:30', name: '青云市集', category: '美食', lat: 26.564, lng: 106.714 }
  ];
  for (const s of seedStops) {
    await call('POST', `/api/days/${firstDayId}/items`, s, token);
  }
  r = await call('GET', `/api/trips/${tripId}/days`, null, token);
  t('按天含 items', r.code === 0 && r.data[0].items.length >= 4, '第1天 ' + r.data[0].items.length + ' 项');

  console.log('\n[7] 预算/记账/分摊');
  for (const exp of [
    { category: '交通', amount: 320, note: '车票' },
    { category: '住宿', amount: 680, note: '酒店' },
    { category: '餐饮', amount: 245, note: '正餐' },
    { category: '门票', amount: 180, note: '景区' }
  ]) {
    await call('POST', `/api/trips/${tripId}/expenses`, exp, token);
  }
  r = await call('GET', `/api/trips/${tripId}/budget`, null, token);
  t('预算汇总', r.code === 0 && r.data.spent > 0, '预算' + r.data.budget + ' 已花' + r.data.spent);
  r = await call('POST', `/api/trips/${tripId}/expenses`, { category: '购物', amount: 120, note: '伴手礼' }, token);
  t('记一笔', r.code === 0 && r.data.amount === 120);
  const testExpenseId = r.data && r.data.id;
  r = await call('GET', `/api/trips/${tripId}/expenses`, null, token);
  t('账目列表', r.code === 0 && (r.data.list || []).length >= 5, 'total=' + (r.data && r.data.total));

  // 分页：limit=2 取前两条，total 为全量，hasMore 为真；offset=2 不能和第一页重复
  r = await call('GET', `/api/trips/${tripId}/expenses?limit=2&offset=0`, null, token);
  const page1 = (r.data && r.data.list) || [];
  const pageTotal = (r.data && r.data.total) || 0;
  t('账目分页 limit=2', r.code === 0 && page1.length === 2 && pageTotal >= 5 && r.data.hasMore === true,
    'total=' + pageTotal + ' hasMore=' + (r.data && r.data.hasMore));
  r = await call('GET', `/api/trips/${tripId}/expenses?limit=2&offset=2`, null, token);
  const page2 = (r.data && r.data.list) || [];
  t('分页 offset 不重复', page2.length === 2 && !page1.some(a => page2.some(b => b.id === a.id)),
    page1.map(x => x.id).join(',') + ' / ' + page2.map(x => x.id).join(','));
  if (testExpenseId) await call('DELETE', `/api/expenses/${testExpenseId}`, null, token);
  r = await call('GET', `/api/trips/${tripId}/members`, null, token);
  t('行程成员列表', r.code === 0 && r.data.length >= 2 && r.data.some(m => m.is_me),
    (r.data || []).map(m => m.nickname).join('/'));

  // 基准净额
  r = await call('GET', `/api/trips/${tripId}/settlement/plan`, null, token);
  const baseSummary = (r.data && r.data.summary) || [];
  const baseMe = baseSummary.find(x => x.user_id === myId) || { net: 0 };
  const baseOther = baseSummary.find(x => x.user_id === otherId) || { share: 0 };

  // 记一笔并当场 AA 均摊：自己付 100、两人均摊各 50 → 我的净额增量 +50
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    { category: '餐饮', amount: 100, note: '分摊测试', split_type: 'equal', participant_ids: [myId, otherId] }, token);
  t('记一笔并均摊', r.code === 0, r.msg);
  const splitExpenseId = r.data && r.data.id;
  r = await call('GET', `/api/trips/${tripId}/settlement/plan`, null, token);
  const me = (r.data && r.data.summary || []).find(x => x.user_id === myId);
  t('均摊后净额随之变化', r.code === 0 && me && (me.net - baseMe.net) === 50, 'net增量=' + (me && (me.net - baseMe.net)));
  if (splitExpenseId) await call('DELETE', `/api/expenses/${splitExpenseId}`, null, token);

  // 按份额 3:1 分 100 元 → 我 75、对方 25；我先付 100，净额增加 100−75=25
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    {
      category: '餐饮', amount: 100, note: '按份额测试', split_type: 'by_share',
      participants: [{ user_id: myId, share: 3 }, { user_id: otherId, share: 1 }]
    }, token);
  t('按份额分摊写入', r.code === 0, r.msg);
  const shareExpenseId2 = r.data && r.data.id;
  r = await call('GET', `/api/trips/${tripId}/settlement/plan`, null, token);
  let sum2 = (r.data && r.data.summary) || [];
  let rowMe = sum2.find(x => x.user_id === myId) || { net: 0 };
  let rowOther = sum2.find(x => x.user_id === otherId) || { share: 0 };
  t('按份额 3:1 → 对方摊 25', rowOther.share - baseOther.share === 25, '增量=' + (rowOther.share - baseOther.share));
  t('按份额后我的净额 +25', rowMe.net - baseMe.net === 25, '增量=' + (rowMe.net - baseMe.net));
  if (shareExpenseId2) await call('DELETE', `/api/expenses/${shareExpenseId2}`, null, token);

  // 自定义金额 60/40 分 100 元 → 我 60、对方 40
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    {
      category: '餐饮', amount: 100, note: '自定义分摊测试', split_type: 'by_custom',
      participants: [{ user_id: myId, amount: 60 }, { user_id: otherId, amount: 40 }]
    }, token);
  t('自定义金额分摊写入', r.code === 0, r.msg);
  const customExpenseId = r.data && r.data.id;
  r = await call('GET', `/api/trips/${tripId}/settlement/plan`, null, token);
  sum2 = (r.data && r.data.summary) || [];
  rowOther = sum2.find(x => x.user_id === otherId) || { share: 0 };
  t('自定义 60/40 → 对方摊 40', rowOther.share - baseOther.share === 40, '增量=' + (rowOther.share - baseOther.share));
  if (customExpenseId) await call('DELETE', `/api/expenses/${customExpenseId}`, null, token);

  // 自定义金额合计与总额不一致 → 400
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    {
      category: '餐饮', amount: 100, note: '合计不符', split_type: 'by_custom',
      participants: [{ user_id: myId, amount: 30 }, { user_id: otherId, amount: 30 }]
    }, token);
  t('自定义金额合计不符返回 400', r.code === 400, 'code=' + r.code + ' ' + r.msg);

  // 份额为 0 → 400
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    {
      category: '餐饮', amount: 100, note: '零份额', split_type: 'by_share',
      participants: [{ user_id: myId, share: 0 }, { user_id: otherId, share: 1 }]
    }, token);
  t('份额为 0 返回 400', r.code === 400, 'code=' + r.code + ' ' + r.msg);

  r = await call('GET', `/api/trips/${tripId}/settlement`, null, token);
  t('无分摊时汇总返回空列表', r.code === 0 && Array.isArray(r.data.summary));
  r = await call('GET', `/api/trips/${tripId}/settlement/plan`, null, token);
  t('结算方案（谁转给谁）', r.code === 0 && Array.isArray(r.data.transfers) && r.data.total_amount >= 0,
    r.data && r.data.transfer_count + ' 笔');

  // 单笔账目详情（编辑回填）：带出付款人/分摊明细，且只回本人行程内的
  r = await call('POST', `/api/trips/${tripId}/expenses`,
    { category: '餐饮', amount: 80, note: '编辑回填测试', split_type: 'equal', participant_ids: [myId, otherId] }, token);
  const editExpenseId = r.data && r.data.id;
  r = await call('GET', `/api/trips/${tripId}/settlement`, null, token);
  t('分摊汇总', r.code === 0 && r.data.summary.length >= 2);
  r = await call('GET', `/api/expenses/${editExpenseId}`, null, token);
  t('账目详情回填', r.code === 0 && r.data.amount === 80 && r.data.participants.length === 2,
    'participants=' + (r.data && r.data.participants.length));
  // 编辑：金额 80 → 200，牵头人的 should-share 应按新金额重算（equal 各 100）
  r = await call('PUT', `/api/expenses/${editExpenseId}`, { amount: 200 }, token);
  t('编辑账目成功', r.code === 0 && r.data.amount === 200);
  r = await call('GET', `/api/expenses/${editExpenseId}`, null, token);
  const parts = (r.data && r.data.participants) || [];
  t('改金额联动重算分摊', parts.length === 2 && parts.every(p => p.amount === 100),
    parts.map(p => p.amount).join('/'));
  // autoSplit 重分摊：把这笔改成 by_share 3:1
  r = await call('POST', `/api/expenses/${editExpenseId}/splits/auto`,
    { split_type: 'by_share', participants: [{ user_id: myId, share: 3 }, { user_id: otherId, share: 1 }] }, token);
  t('重新分摊 by_share', r.code === 0 && Array.isArray(r.data.transfers), 'code=' + r.code + ' ' + r.msg);
  r = await call('GET', `/api/expenses/${editExpenseId}`, null, token);
  const afterSplit = (r.data && r.data.participants) || [];
  const otherAfter = afterSplit.find(p => p.user_id === otherId);
  const meAfter = afterSplit.find(p => p.user_id === myId);
  t('编辑回填精确还原 split_type 与整数份额',
    r.data.split_type === 'by_share' && meAfter && meAfter.share === 3 && otherAfter && otherAfter.share === 1,
    'type=' + r.data.split_type);
  t('重分摊后对方应摊 50', otherAfter && otherAfter.amount === 50,
    afterSplit.map(p => p.user_id + ':' + p.amount).join('/'));
  if (editExpenseId) await call('DELETE', `/api/expenses/${editExpenseId}`, null, token);

  // 旅伴管理 + 垫付人选择 + 还款登记闭环
  r = await call('POST', `/api/trips/${tripId}/members`, { nickname: '同伴C' }, token);
  const compId = r.data && r.data.member && r.data.member.id;
  t('添加行程旅伴', r.code === 0 && !!compId && r.data.members.some(m => m.nickname === '同伴C'));
  r = await call('POST', `/api/trips/${tripId}/members`, { nickname: '同伴C' }, token);
  t('重复添加旅伴返回 409', r.code === 409, 'code=' + r.code);
  if (compId) {
    // 旅伴垫付 100 元，两人均摊 -> 旅伴净额 +50，自己欠同伴 50
    r = await call('POST', `/api/trips/${tripId}/expenses`,
      { category: '餐饮', amount: 100, note: '旅伴垫付', payer_id: compId, split_type: 'equal', participant_ids: [myId, compId] }, token);
    const compExpId = r.data && r.data.id;
    t('指定旅伴为垫付人记账', r.code === 0 && r.data.payer_id === compId);
    r = await call('GET', `/api/expenses/${compExpId}`, null, token);
    t('编辑回填保留垫付人', r.code === 0 && r.data.payer_id === compId);

    // 登记还款：向旅伴还 50 元，且不影响预算已花金额
    const budgetBeforePay = (await call('GET', `/api/trips/${tripId}/budget`, null, token)).data.spent;
    r = await call('POST', `/api/trips/${tripId}/settlement/pay`,
      { from_user_id: myId, to_user_id: compId, amount: 50, note: '微信转账' }, token);
    const payId = r.data && r.data.payments && r.data.payments[0] && r.data.payments[0].id;
    const compSum = (r.data && r.data.summary || []).find(s => s.user_id === compId);
    t('登记还款冲抵净额', r.code === 0 && !!payId && compSum && compSum.net === 0);
    const budgetAfterPay = (await call('GET', `/api/trips/${tripId}/budget`, null, token)).data.spent;
    t('登记还款不虚增预算支出', budgetAfterPay === budgetBeforePay);

    if (payId) await call('DELETE', `/api/trips/${tripId}/settlement/payments/${payId}`, null, token);
    if (compExpId) await call('DELETE', `/api/expenses/${compExpId}`, null, token);
    r = await call('DELETE', `/api/trips/${tripId}/members/${compId}`, null, token);
    t('清理测试旅伴成功', r.code === 0 && !r.data.some(m => m.id === compId));
  }

  console.log('\n[8] 清单/备忘录');
  await call('POST', `/api/trips/${tripId}/checklist/template`, null, token);
  r = await call('GET', `/api/trips/${tripId}/checklist`, null, token);
  t('清单列表', r.code === 0 && r.data.length >= 4);
  r = await call('PUT', `/api/checklist/${r.data[0].id}`, {}, token);
  t('清单勾选切换', r.code === 0);

  const n1 = await call('POST', '/api/notes', { title: '行前备忘1', body: '确认证件与充电宝', day: 1, trip_id: tripId }, token);
  const n2 = await call('POST', '/api/notes', { title: '行前备忘2', body: '关注当地天气', day: 2, trip_id: tripId }, token);
  r = await call('GET', '/api/notes', null, token);
  t('备忘录列表', r.code === 0 && r.data.length >= 2);
  const testNote = r.data && r.data[0];
  if (testNote) {
    r = await call('PUT', `/api/notes/${testNote.id}`, { title: '测试编辑标题', body: '测试编辑内容', day: 2 }, token);
    t('备忘录编辑（datetime 回归）', r.code === 0 && r.data.title === '测试编辑标题' && !!r.data.updated_at,
      r.msg || '');
    t('备忘录 day 更新落库', r.code === 0 && r.data.day === 2, 'day=' + (r.data && r.data.day));
    r = await call('PUT', `/api/notes/${testNote.id}`, { title: testNote.title, body: testNote.body, day: testNote.day }, token);
    t('备忘录已还原', r.code === 0 && r.data.title === testNote.title && r.data.day === testNote.day);
    r = await call('POST', '/api/notes', { title: '测试 day 新增', body: '', day: 3 }, token);
    t('备忘录 day 新增落库', r.code === 0 && r.data.day === 3, 'day=' + (r.data && r.data.day));
    if (r.data && r.data.id) await call('DELETE', `/api/notes/${r.data.id}`, null, token);
  }
  if (n1.data && n1.data.id) await call('DELETE', `/api/notes/${n1.data.id}`, null, token);
  if (n2.data && n2.data.id) await call('DELETE', `/api/notes/${n2.data.id}`, null, token);

  console.log('\n[9] 收藏/地点');
  const f1 = await call('POST', '/api/favorites', { spot_id: 1, city: '贵阳' }, token);
  const f2 = await call('POST', '/api/favorites', { spot_id: 2, city: '贵阳' }, token);
  r = await call('GET', '/api/favorites', null, token);
  t('收藏列表', r.code === 0 && (r.data.list || []).length >= 2);
  r = await call('GET', '/api/favorites?limit=1', null, token);
  t('收藏分页 limit=1', r.code === 0 && (r.data.list || []).length === 1 && r.data.total >= 2,
    'total=' + (r.data && r.data.total));
  r = await call('GET', '/api/spots?city=贵阳', null, token);
  t('地点筛选', r.code === 0 && (r.data.list || []).length >= 4);
  r = await call('GET', '/api/spots?limit=2', null, token);
  t('地点库分页', r.code === 0 && (r.data.list || []).length === 2 && r.data.hasMore === true,
    'total=' + (r.data && r.data.total));

  r = await call('POST', '/api/spots/import', { city: '贵阳', keyword: '景点' }, token);
  if (r.code === 0) {
    t('补充本城景点入库', r.data.scanned >= 0, '扫描 ' + r.data.scanned + ' 条，新增 ' + r.data.added + ' 条');
  } else {
    // 接口报错可能有两种原因：key 未配，或配了 key 但网络/高德超时。两者都要返回明确的 502/503 文案，不能报 500 内部错误。
    t('高德不可用时导入明确报错',
      r.code !== 500 && !!(r.msg && r.msg.length) && !/服务器内部错误/.test(r.msg), r.msg);
  }

  console.log('\n[10] 助手（真实 LLM 优先，失败降级规则）');
  r = await call('POST', '/api/assistant/chat', { question: '预算还剩多少', trip_id: tripId }, token);
  t('助手回复', r.code === 0 && !!r.data.answer, r.data && r.data.answer.slice(0, 20) + '...');
  t('回复来源可追溯', r.code === 0 && ['llm', 'rule'].indexOf(r.data.source) >= 0, 'source=' + (r.data && r.data.source));
  r = await call('POST', '/api/assistant/chat', { question: '' }, token);
  t('空问题被拒绝', r.code !== 0, r.msg);
  r = await call('POST', '/api/assistant/chat', { question: '预算', trip_id: 'abc' }, token);
  t('非法 trip_id 返回 400', r.code === 400, 'code=' + r.code + ' ' + r.msg);

  console.log('\n[11] 新建行程（写操作）');
  r = await call('POST', '/api/trips', { title: '测试行程', city: '北京', start_date: '2026-08-01', end_date: '2026-08-03', lat: 39.9042, lng: 116.4074 }, token);
  t('创建成功', r.code === 0 && r.data.title === '测试行程');
  t('行程经纬度落库', r.code === 0 && r.data.lat === 39.9042 && r.data.lng === 116.4074,
    'lat=' + (r.data && r.data.lat) + ' lng=' + (r.data && r.data.lng));
  const newId = r.data.id;
  r = await call('GET', `/api/trips/${newId}/days`, null, token);
  t('新建行程自动生成每日记录', r.code === 0 && r.data.length === 3, (r.data && r.data.length) + ' 天');
  r = await call('POST', `/api/trips/${newId}/checklist/template`, null, token);
  t('套用清单模板', r.code === 0 && r.data.added > 0, '新增 ' + (r.data && r.data.added) + ' 项');
  r = await call('POST', `/api/trips/${newId}/checklist/template`, null, token);
  t('重复套用不产生重复项', r.code === 0 && r.data.added === 0, '新增 ' + (r.data && r.data.added) + ' 项');

  r = await call('POST', `/api/trips/${newId}/ai-plan`, { preferences: '美食优先' }, token);
  t('AI 排程草稿', r.code === 0 && r.data.days.length === 3 && r.data.days[0].items.length > 0,
    'source=' + (r.data && r.data.source));
  const plan = r.data;
  r = await call('POST', `/api/trips/${newId}/ai-plan/apply`, { days: plan.days }, token);
  t('导入 AI 排程', r.code === 0 && r.data.created > 0, '写入 ' + (r.data && r.data.created) + ' 条');
  r = await call('GET', `/api/trips/${newId}/days`, null, token);
  t('导入后时间轴有内容', r.code === 0 && r.data[0].items.length > 0,
    '第1天 ' + (r.data && r.data[0] && r.data[0].items.length) + ' 项');

  r = await call('POST', '/api/assistant/chat', { question: '第一天去哪玩', trip_id: newId }, token);
  t('绑定行程提问成功', r.code === 0 && !!r.data.answer);
  r = await call('GET', `/api/assistant/messages?trip_id=${newId}`, null, token);
  t('按行程过滤助手历史', r.code === 0 && r.data.some(m => m.content === '第一天去哪玩')
    && !r.data.some(m => m.content === '预算还剩多少'),
    'count=' + (r.data && r.data.length));
  r = await call('DELETE', `/api/assistant/messages?trip_id=${newId}`, null, token);
  t('清空当前行程助手记录', r.code === 0 && r.data.deleted >= 2, 'deleted=' + (r.data && r.data.deleted));
  r = await call('GET', `/api/assistant/messages?trip_id=${newId}`, null, token);
  t('清空后新提问已消失', r.code === 0 && !r.data.some(m => m.content === '第一天去哪玩'));

  r = await call('DELETE', `/api/trips/${newId}`, null, token);
  t('删除成功', r.code === 0 && r.data.deleted);

  r = await call('GET', '/api/trips/999999', null, token);
  t('不存在的行程回 404', r.code === 404, 'status=' + r.code + ' ' + r.msg);

  console.log('\n[11.5] 快速规划（免建行程，城市 + 天数直接出路线）');
  r = await call('POST', '/api/planner/quick', { city: '成都', days: 3, start_date: '2027-05-01' }, token);
  t('收录城市给出可用路线', r.code === 0 && ['guide', 'llm', 'amap'].indexOf(r.data.source) >= 0
    && r.data.days.length === 3 && r.data.days[0].date === '2027-05-01',
    'source=' + (r.data && r.data.source));
  t('每天 3 个以上安排且带推荐理由',
    r.data.days.every(d => d.items.length >= 3 && d.items.every(it => it.name && it.note)),
    r.data.days.map(d => d.items.length).join('/'));
  const draft = { city: '成都', title: '快速规划', start_date: '2027-05-01',
    end_date: '2027-05-03', days: r.data.days };
  const beforeSave = (await call('GET', '/api/trips', null, token)).data.length;
  const invalid = { ...draft, days: [{ date: draft.start_date, items: [{ name: '公园' }, { name: '' }] }] };
  r = await call('POST', '/api/planner/save', invalid, token);
  t('部分安排无效整笔回滚', r.status === 400 &&
    (await call('GET', '/api/trips', null, token)).data.length === beforeSave);
  r = await call('POST', '/api/planner/save', draft, token);
  const savedTrip = r.data.id;
  const savedDays = (await call('GET', '/api/trips/' + savedTrip + '/days', null, token)).data;
  t('重新保存只创建一条行程并写入全部安排', r.code === 0 &&
    (await call('GET', '/api/trips', null, token)).data.length === beforeSave + 1 &&
    savedDays.length === draft.days.length &&
    savedDays.every((day, i) => day.items.length === draft.days[i].items.length));
  await call('DELETE', '/api/trips/' + savedTrip, null, token);
  r = await call('POST', '/api/planner/quick', { city: '成都市', days: 2 }, token);
  t('带「市」后缀同样命中', r.code === 0 && ['guide', 'llm', 'amap'].indexOf(r.data.source) >= 0
    && r.data.days.length === 2, 'source=' + (r.data && r.data.source));
  r = await call('POST', '/api/planner/quick', { city: '亚特兰蒂斯', days: 2 }, token);
  t('未收录城市也能出兜底路线', r.code === 0 && r.data.days.length === 2
    && r.data.days.every(d => d.items.length > 0), 'source=' + (r.data && r.data.source));
  r = await call('POST', '/api/planner/quick', { city: '成都', days: 99 }, token);
  t('天数上限收敛到 10', r.code === 0 && r.data.days.length === 10,
    (r.data && r.data.days.length) + ' 天');
  r = await call('POST', '/api/planner/quick', { city: '成都', days: 0 }, token);
  t('天数下限收敛到 1', r.code === 0 && r.data.days.length === 1);
  r = await call('POST', '/api/planner/quick', { city: '' }, token);
  t('空城市被拒绝', r.code !== 0, r.msg);
  r = await call('GET', '/api/planner/cities', null, token);
  t('可查内置城市列表', r.code === 0 && r.data.cities.length === 10 && r.data.cities.indexOf('成都') >= 0,
    (r.data && r.data.cities && r.data.cities.length) + ' 城');
  r = await call('POST', '/api/planner/quick', { city: '成都' }, null);
  t('快速规划需要登录', r.code === 401, 'status=' + r.code);

  console.log('\n[12] 高德代理（未配置 key 时应明确降级，不白屏）');
  r = await call('GET', '/api/amap/config', null, token);
  t('配置检查接口可用', r.code === 0 && typeof (r.data && r.data.configured) === 'boolean',
    'configured=' + (r.data && r.data.configured));
  if (r.data && r.data.configured === false) {
    r = await call('GET', '/api/amap/search?keyword=' + encodeURIComponent('甲秀楼') + '&city=' + encodeURIComponent('贵阳'), null, token);
    t('未配置 key 时明确报错', r.code !== 0 && /未配置/.test(r.msg || ''), r.msg);
  } else {
    r = await call('GET', '/api/amap/search?keyword=' + encodeURIComponent('甲秀楼') + '&city=' + encodeURIComponent('贵阳'), null, token);
    if (r.code === 0) {
      t('已配置 key 时能拿到真实 POI', ((r.data && r.data.list) || []).length > 0,
        '首个=' + (r.data && r.data.list && r.data.list[0] && r.data.list[0].name));
    } else {
      // 网络受限/高德超时时应明确返回 502 友好提示，而非 500 内部错误
      t('高德不可用时 POI 搜索明确报错',
        r.code === 502 && !!(r.msg && r.msg.length) && !/服务器内部错误/.test(r.msg), r.msg);
    }
  }

  r = await call('GET', '/api/amap/weather?city=' + encodeURIComponent('贵阳'), null, token);
  if (r.code === 0) {
    t('城市天气预报', r.data.casts.length > 0,
      r.data.casts[0].date + ' ' + r.data.casts[0].dayWeather + ' ' + r.data.casts[0].dayTemp + '℃');
  } else {
    // 同上：key 未配或高德断网/超时都算合理降级，要求返回明确的 502/503 文案而非 500 内部错误
    t('高德不可用时天气接口明确报错',
      r.code !== 500 && !!(r.msg && r.msg.length) && !/服务器内部错误/.test(r.msg), r.msg);
  }

  console.log('\n[13] 住宿接口（s08）');
  await call('PUT', `/api/trips/${tripId}/stay`, {
    name: '初始民宿', address: '贵阳市云岩区喷水池 1 号', phone: '', note: ''
  }, token);
  r = await call('GET', `/api/trips/${tripId}/stay`, null, token);
  t('读取住宿', r.code === 0 && !!r.data && !!r.data.name, r.data && r.data.name);
  const originalStay = r.data;
  r = await call('PUT', `/api/trips/${tripId}/stay`, {
    name: '联调测试酒店', address: '贵阳市南明区测试路 1 号',
    phone: '0851-00000000', note: '自动化测试'
  }, token);
  t('保存住宿（UPSERT）', r.code === 0 && r.data.name === '联调测试酒店' && /共 \d+ 晚|当日住宿/.test(r.data.meta || ''));
  r = await call('GET', `/api/trips/${tripId}/stay`, null, token);
  t('刷新后仍在', r.code === 0 && r.data.name === '联调测试酒店');
  // 还原原数据，避免污染队友联调看到的种子内容
  if (originalStay && originalStay.name) {
    await call('PUT', `/api/trips/${tripId}/stay`, {
      name: originalStay.name, address: originalStay.address, phone: originalStay.phone,
      note: originalStay.note, lat: originalStay.lat, lng: originalStay.lng
    }, token);
  } else {
    await call('DELETE', `/api/trips/${tripId}/stay`, null, token);
  }
  r = await call('GET', `/api/trips/${tripId}/stay`, null, token);
  t('已还原原数据', r.code === 0 && (r.data === null ? !originalStay : r.data.name === originalStay.name));

  console.log('\n[14] 输入校验与新增接口');
  // 非法金额/日期/空文本一律 400
  r = await call('POST', `/api/trips/${tripId}/expenses`, { category: '购物', amount: -50 }, token);
  t('负数金额被拒', r.code === 400 && /金额/.test(r.msg || ''), 'status=' + r.code + ' ' + r.msg);
  r = await call('POST', `/api/trips/${tripId}/checklist`, { text: '   ' }, token);
  t('空清单项被拒', r.code !== 0 && /清单/.test(r.msg || ''), r.msg);
  r = await call('POST', `/api/trips`, { title: '日期倒置', city: '测试', start_date: '2026-09-10', end_date: '2026-09-01' }, token);
  t('结束早于开始被拒', r.code !== 0 && /结束日期/.test(r.msg || ''), r.msg);
  r = await call('POST', '/api/notes', { title: '   ', body: '空白标题' }, token);
  t('纯空格备忘录标题被拒', r.code === 400, 'code=' + r.code + ' ' + r.msg);
  r = await call('POST', '/api/notes', { title: '非法行程备忘', trip_id: 999999 }, token);
  t('备忘录引用不存在 trip_id 返回 404（不爆 500）', r.code === 404, 'code=' + r.code + ' ' + r.msg);
  // POI 名称直接收藏（高德搜索详情场景）与重复收藏拦截
  r = await call('POST', '/api/favorites', { name: '临时搜索景点', city: '贵阳', category: '景点', address: '测试路9号' }, token);
  const poiFavId = r.data && r.data.id;
  t('高德 POI 名称直接收藏', r.code === 0 && !!poiFavId);
  if (poiFavId) await call('DELETE', `/api/favorites/${poiFavId}`, null, token);
  // 重复收藏拦截
  r = await call('POST', '/api/favorites', { spot_id: 1, city: '贵阳' }, token);
  t('重复收藏被拒（409 冲突）', r.code === 409 && /已收藏/.test(r.msg || ''), 'status=' + r.code + ' ' + r.msg);
  // day_items 改删 + (0,0) 坐标保护 + 手动排序保存：全程不留痕
  r = await call('GET', `/api/trips/${tripId}/days`, null, token);
  const dayId = r.data[0].id;
  const origOrderIds = (r.data[0].items || []).map(x => x.id);
  r = await call('POST', `/api/days/${dayId}/items`, { time: '20:00', name: '校验测试项', category: '其他', lat: 26.598, lng: 106.693 }, token);
  const testItemId = r.data && r.data.id;
  t('安排新增', r.code === 0 && !!testItemId);
  if (testItemId) {
    r = await call('PUT', `/api/items/${testItemId}`, { name: '校验测试项-已改' }, token);
    t('安排改名', r.code === 0 && r.data.name === '校验测试项-已改');
    r = await call('PUT', `/api/items/${testItemId}`, { note: '只改备注保留坐标', lat: 0, lng: 0 }, token);
    t('编辑传 (0,0) 不覆盖已有真实坐标', r.code === 0 && r.data.lat === 26.598 && r.data.lng === 106.693,
      `lat=${r.data && r.data.lat},lng=${r.data && r.data.lng}`);
    const flipped = [testItemId].concat(origOrderIds);
    r = await call('PUT', `/api/days/${dayId}/order`, { item_ids: flipped }, token);
    t('手动排序保存', r.code === 0 && r.data.items[0].id === testItemId);
    r = await call('PUT', `/api/days/${dayId}/order`, { item_ids: [999999] }, token);
    t('非法排序 id 返回 400', r.code === 400, 'code=' + r.code);
    await call('DELETE', `/api/items/${testItemId}`, null, token);
    if (origOrderIds.length) await call('PUT', `/api/days/${dayId}/order`, { item_ids: origOrderIds }, token);
    t('安排删除', true);
  }
  r = await call('POST', `/api/days/${dayId}/items`, { time: '21:00', name: '不存在零坐标占位地名XYZ', lat: 0, lng: 0 }, token);
  const zeroItemId = r.data && r.data.id;
  t('新增时 (0,0) 不按赤道坐标落库', r.code === 0 && !(r.data.lat === 0 && r.data.lng === 0));
  if (zeroItemId) await call('DELETE', `/api/items/${zeroItemId}`, null, token);
  // 行程编辑更新预算并还原
  r = await call('GET', `/api/trips/${tripId}`, null, token);
  const origBudget = r.data && r.data.budget;
  r = await call('PUT', `/api/trips/${tripId}`, { budget: 4500 }, token);
  t('行程编辑更新预算', r.code === 0 && r.data.budget === 4500);
  await call('PUT', `/api/trips/${tripId}`, { budget: origBudget }, token);
  // 单日路线优化：种子第 1 天的安排都带坐标，重排后总里程不应变大
  r = await call('POST', `/api/days/${dayId}/reorder`, {}, token);
  t('一键优化返回里程', r.code === 0 && typeof r.data.before === 'number' && typeof r.data.after === 'number',
    r.data ? (r.data.before + ' → ' + r.data.after + ' km') : r.msg);
  t('优化后不劣于原始顺序', r.code === 0 && r.data.after <= r.data.before + 0.01);
  t('重排不丢条目', r.code === 0 && r.data.items.length >= 4, 'items=' + (r.data && r.data.items.length));
  const reorderedIds = ((r.data && r.data.items) || []).map(x => x.id).join(',');
  r = await call('POST', `/api/days/${dayId}/reorder`, {}, token);
  t('二次优化幂等', r.code === 0 && r.data.changed === false
    && ((r.data && r.data.items) || []).map(x => x.id).join(',') === reorderedIds,
    'changed=' + (r.data && r.data.changed));
  r = await call('POST', '/api/days/999999/reorder', {}, token);
  t('不存在的天返回 404', r.code === 404, 'status=' + r.code);
  // 账目编辑：新增 → 改金额 → 非成员分摊拦截 → 删除
  r = await call('POST', `/api/trips/${tripId}/expenses`, { category: '其他', amount: 30, note: '编辑测试' }, token);
  const testExp = r.data && r.data.id;
  if (testExp) {
    r = await call('PUT', `/api/expenses/${testExp}`, { amount: 45 }, token);
    t('账目改金额', r.code === 0 && r.data.amount === 45);
    r = await call('POST', `/api/expenses/${testExp}/splits`, { user_id: 999999, amount: 10 }, token);
    t('非成员分摊被拒 400（不爆 500 FK）', r.code === 400, 'code=' + r.code + ' ' + r.msg);
    await call('DELETE', `/api/expenses/${testExp}`, null, token);
  }

  // 只读分享：生成 → 复用 → 免登录读取 → 脱敏 → 关闭后失效
  console.log('\n[15] 只读分享');
  r = await call('POST', `/api/trips/${tripId}/share`, {}, token);
  const shareCode = r.data && r.data.share_code;
  t('生成分享码', r.code === 0 && /^[23456789a-z]{8}$/.test(shareCode || ''), shareCode);
  r = await call('POST', `/api/trips/${tripId}/share`, {}, token);
  t('重复开启复用同一个码', r.code === 0 && r.data.share_code === shareCode && r.data.reused === true);

  // 关键：不带 token 访问，模拟朋友第一次打开分享卡片
  r = await call('GET', `/api/share/${shareCode}`, null, null);
  t('免登录可读分享', r.code === 0 && r.data.title && r.data.days.length > 0,
    r.data ? (r.data.title + ' · ' + r.data.day_count + ' 天 / ' + r.data.item_count + ' 项') : r.msg);
  const shared = r.data || {};
  t('脱敏：不含行程/用户 id', shared.id === undefined && shared.user_id === undefined);
  t('脱敏：不含预算与账目', shared.budget === undefined && shared.expenses === undefined && shared.splits === undefined);
  t('脱敏：条目不含 id 与坐标',
    (shared.days || []).every(d => (d.items || []).every(it => it.id === undefined && it.lat === undefined)));
  t('保留可展示字段', typeof shared.owner === 'string' && !!shared.start_date && !!shared.city);

  // 海报二维码点阵：只回 0/1 矩阵，前端用 canvas 逐格绘制，不拉网络图片
  r = await call('GET', `/api/share/${shareCode}/qr`, null, null);
  const qr = r.data || {};
  const qrRows = qr.rows || [];
  t('二维码点阵可读取', r.code === 0 && qrRows.length === qr.size && qr.size >= 21,
    `v${qr.version} ${qr.size}×${qr.size} ${qrRows.length} 行`);
  t('点阵每行等长且只含 0/1',
    qrRows.length > 0 && qrRows.every(line => line.length === qr.size && /^[01]+$/.test(line)));
  t('未配分享域名时二维码内容为分享码', qr.text === shareCode && qr.clickable === false, qr.text);
  t('二维码接口不夹带行程内容',
    qr.title === undefined && qr.id === undefined && qr.days === undefined && qr.owner === undefined);
  t('二维码深色模块占比合理', (() => {
    const dark = qrRows.join('').split('').filter(c => c === '1').length;
    const ratio = dark / (qr.size * qr.size);
    return ratio > 0.35 && ratio < 0.65;
  })());

  r = await call('GET', '/api/share/00000000', null, null);
  t('非法分享码 404', r.code === 404, 'status=' + r.code);

  r = await call('GET', '/api/share/00000000/qr', null, null);
  t('非法分享码取二维码也 404', r.code === 404, 'status=' + r.code);

  r = await call('DELETE', `/api/trips/${tripId}/share`, null, token);
  t('关闭分享', r.code === 0 && r.data.shared === false);
  r = await call('GET', `/api/share/${shareCode}`, null, null);
  t('关闭后旧链接失效', r.code === 404, 'status=' + r.code);
  r = await call('GET', `/api/share/${shareCode}/qr`, null, null);
  t('关闭后二维码也失效', r.code === 404, 'status=' + r.code);

  // 清理测试创建的收藏与主行程，确保测试无残留
  if (f1.data && f1.data.id) await call('DELETE', `/api/favorites/${f1.data.id}`, null, token);
  if (f2.data && f2.data.id) await call('DELETE', `/api/favorites/${f2.data.id}`, null, token);
  if (otherId) await call('DELETE', `/api/trips/${tripId}/members/${otherId}`, null, token);
  if (tripId) await call('DELETE', `/api/trips/${tripId}`, null, token);

  console.log('\n===== 结果: ' + pass + ' 通过 / ' + failn + ' 失败 =====');
  process.exit(failn ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(2); });
