// 通用页头 —— 手账风：左插画 + 楷体标题（可带副标题）+ 右插画
// 用法：
//   <page-head title="我的行程" left="/images/story/ticket.png" right="/images/story/leaf.png" />
//   <page-head title="费用分摊" sub="{{tripTitle}}" left="..." right="..." />
//   <page-head title="记一笔" sub="记录每一笔开销" right-width="108rpx" right-height="80rpx" ... />
// 说明：原来 13 个页面各写一遍 .hand-head 结构 + 各存一份样式，已统一到本组件。
//      类名用 pgh 前缀，避免与应用级样式撞名。
Component({
  options: {
    styleIsolation: 'apply-shared'
  },

  properties: {
    title: { type: String, value: '' },
    sub: { type: String, value: '' },
    left: { type: String, value: '' },
    right: { type: String, value: '' },
    // 右侧插画尺寸因页而异（如 expense-edit 的票券是 108×80），用 inline style 保证生效
    rightWidth: { type: String, value: '' },
    rightHeight: { type: String, value: '' }
  },

  data: {
    rightStyle: ''
  },

  observers: {
    'rightWidth, rightHeight': function (w, h) {
      const style = [w ? `width:${w}` : '', h ? `height:${h}` : ''].filter(Boolean).join(';');
      this.setData({ rightStyle: style });
    }
  }
});
