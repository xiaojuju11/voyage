// 自定义 TabBar 统一控制工具（Editorial Field Guide）
// 所有 Tab 页弹层（Modal / Bottom Sheet）统一调用 setTabBarHidden(this, true/false)，
// 替代散落的 joinOpen 字段与 tabBar.animate hack。

function setTabBarHidden(page, hidden) {
  const bar = page && typeof page.getTabBar === 'function' && page.getTabBar();
  if (!bar) return;
  if (typeof bar.setHidden === 'function') {
    bar.setHidden(!!hidden);
  } else if (typeof bar.setData === 'function') {
    bar.setData({ hidden: !!hidden, joinOpen: !!hidden });
  }
}

function syncTabBar(page, selected, hidden = false) {
  const bar = page && typeof page.getTabBar === 'function' && page.getTabBar();
  if (!bar || typeof bar.setData !== 'function') return;
  bar.setData({
    selected,
    hidden: !!hidden,
    joinOpen: !!hidden
  });
}

module.exports = { setTabBarHidden, syncTabBar };
