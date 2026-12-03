// 通用页头 —— 手账风：左插画 + 楷体标题（可带副标题）+ 右插画
// 用法：
//   <page-head title="我的行程" left="/images/story/ticket.png" right="/images/story/leaf.png" />
//   <page-head title="费用分摊" sub="{{tripTitle}}" left="..." right="..." />
//   <page-head title="记一笔" sub="记录每一笔开销" right-width="108rpx" right-height="80rpx" ... />
// 说明：原来 13 个页面各写一遍 .hand-head 结构 + 各存一份样式，已统一到本组件。
//      类名用 pgh 前缀，避免与应用级样式撞名。
//
// variant 是各组页面原本的尺寸皮肤，取值与原实现一一对应，保证 1:1 还原：
//   wide  默认  padding 16 20 12 / 插画 92 / 标题 48 / gap 12   （route spot-detail trip-detail）
//   tight        padding 12  8 20 / 插画 92 / 标题 48 / gap 12   （ai-plan expense-edit settlement）
//   hand         padding 20 28 12 / 插画 88 / 标题 44 / gap 16   （assistant budget calendar checklist notes trip-edit）
//   tab          padding 24 32  8 / 插画 96 / 标题 46 / min-height 120（favorites trips，Tab 页）
// 个别页面左右留白与所在组不同时，用 pad 覆盖，如 about 页 pad="20rpx 8rpx 12rpx"。
Component({
  options: {
    styleIsolation: 'apply-shared'
  },

  properties: {
    title: { type: String, value: '' },
    sub: { type: String, value: '' },
    left: { type: String, value: '' },
    right: { type: String, value: '' },
    // 尺寸皮肤，见文件头注释
    variant: { type: String, value: 'wide' },
    // 覆盖内边距，传完整 padding 值，如 "20rpx 8rpx 12rpx"
    pad: { type: String, value: '' },
    // 右侧插画尺寸因页而异（如 expense-edit 的票券是 108×80），用 inline style 保证生效
    rightWidth: { type: String, value: '' },
    rightHeight: { type: String, value: '' }
  },

  data: {
    rightStyle: '',
    rootStyle: ''
  },

  observers: {
    'rightWidth, rightHeight': function (w, h) {
      const style = [w ? `width:${w}` : '', h ? `height:${h}` : ''].filter(Boolean).join(';');
      this.setData({ rightStyle: style });
    },
    pad: function (v) {
      this.setData({ rootStyle: v ? `padding:${v}` : '' });
    }
  }
});
