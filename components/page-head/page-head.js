// 轻量上下文页头 —— Editorial Field Guide
// 原生导航栏负责简洁页面名，本组件用于承载上下文元信息（行程名/日期/统计）与右侧操作位，
// 避免与原生导航栏形成笨重双标题。保留旧 variant/left/right 属性以兼容过渡期页面。
Component({
  options: {
    styleIsolation: 'apply-shared',
    multipleSlots: true
  },

  properties: {
    title: { type: String, value: '' },
    sub: { type: String, value: '' },
    eyebrow: { type: String, value: '' },
    // 紧凑上下文条模式（仅展示 eyebrow/sub 或小号标题 + 右侧操作槽）
    compact: { type: Boolean, value: false },
    // 兼容旧版属性（left/right 图片已废弃，不渲染）
    left: { type: String, value: '' },
    right: { type: String, value: '' },
    variant: { type: String, value: 'wide' },
    pad: { type: String, value: '' },
    rightWidth: { type: String, value: '' },
    rightHeight: { type: String, value: '' }
  },

  data: {
    rootStyle: ''
  },

  observers: {
    pad: function (v) {
      this.setData({ rootStyle: v ? `padding:${v}` : '' });
    }
  }
});
