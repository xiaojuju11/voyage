// 轻量化页面导航防连点封装，避免快速连击推入重复页面引起卡顿或堆栈异常
let navBusy = false;
let navTimer = null;

function releaseNav() {
  navBusy = false;
  if (navTimer) {
    clearTimeout(navTimer);
    navTimer = null;
  }
}

function lockNav(delayMs = 450) {
  if (navBusy) return false;
  navBusy = true;
  if (navTimer) clearTimeout(navTimer);
  navTimer = setTimeout(releaseNav, delayMs);
  return true;
}

function runNav(fn, opts) {
  if (!lockNav()) return;
  const o = typeof opts === 'string' ? { url: opts } : Object.assign({}, opts);
  const userComplete = o.complete;
  o.complete = function (res) {
    setTimeout(releaseNav, 120);
    if (typeof userComplete === 'function') userComplete(res);
  };
  try {
    fn(o);
  } catch (err) {
    releaseNav();
    throw err;
  }
}

function navigateTo(opts) {
  runNav(wx.navigateTo, opts);
}

function redirectTo(opts) {
  runNav(wx.redirectTo, opts);
}

function switchTab(opts) {
  runNav(wx.switchTab, opts);
}

function navigateBack(opts) {
  runNav(wx.navigateBack, opts || { delta: 1 });
}

module.exports = {
  navigateTo,
  redirectTo,
  switchTab,
  navigateBack
};
