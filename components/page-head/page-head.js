// 通用页头 —— 手账风：左插画 + 楷体标题（可带副标题）+ 右插画
// 用法：
//   <page-head title="我的行程" left="/images/story/ticket.png" right="/images/story/leaf.png" />
//   <page-head title="费用分摊" sub="{{tripTitle}}" left="..." right="..." />
//   <page-head title="记一笔" sub="记录每一笔开销" right-class="hand-head__ticket" ... />
// 说明：原来 13 个页面各写一遍 .hand-head 结构 + 各存一份样式，统一到本组件。
//      类名用 pgh 前缀避免与 history 遗留的 .hand-head / app.wxss 的 .page-head 撞名。
Component({
  options: {
    styleIsolation: 'apply-shared'
  },

  // 右侧插画尺寸因页而异（如 expense-edit 的票券是 108×80），交给页面自己的类控制
  externalClasses: ['right-class'],

  properties: {
    title: { type: String, value: '' },
    sub: { type: String, value: '' },
    left: { type: String, value: '' },
    right: { type: String, value: '' }
  }
});
