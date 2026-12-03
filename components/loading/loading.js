// 通用加载态 —— 手账风：纸卡内骨架条 + 「正在…」提示
// 用法：
//   <loading text="正在加载收藏…" />                 骨架 3 行
//   <loading text="正在读取…" rows="{{2}}" />        骨架行数
//   <loading text="正在生成…" skeleton="{{false}}" inline />  仅一行转圈文字，用于按钮旁/行内
// 类名统一用 ldg 前缀（styleIsolation 为 apply-shared），避免与宿主页面撞名
Component({
  options: {
    styleIsolation: 'apply-shared'
  },

  properties: {
    text: { type: String, value: '正在加载…' },
    // 骨架条行数；0 表示不显示骨架
    rows: { type: Number, value: 3 },
    skeleton: { type: Boolean, value: true },
    // 行内版：去掉纸卡与上下留白，只留文字 + 呼吸圆点
    inline: { type: Boolean, value: false }
  }
});
