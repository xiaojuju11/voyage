// 通用空状态组件 —— Editorial Field Guide（透明通透排版 + 单色线性图标 + 圆角矩形按钮）
// 用法：
//   <empty icon="star" title="还没有收藏的地点" desc="在地点详情点亮星标即可收藏" />
//   <empty compact title="暂无记账记录" />
//   <empty title="加载失败" action-text="重试" action-primary bind:action="reload" />
Component({
  options: {
    styleIsolation: 'apply-shared',
    multipleSlots: true
  },

  properties: {
    // 可选插画路径（与 icon 二选一，Editorial 风格优先使用单色 icon）
    image: { type: String, value: '' },
    imageMode: { type: String, value: 'aspectFill' },
    // 图标名，直接透传给 <app-icon name="{{icon}}" />
    icon: { type: String, value: '' },
    title: { type: String, value: '' },
    desc: { type: String, value: '' },
    actionText: { type: String, value: '' },
    actionPrimary: { type: Boolean, value: false },
    plain: { type: Boolean, value: false },
    compact: { type: Boolean, value: false },
    small: { type: Boolean, value: false }
  },

  methods: {
    onAction() {
      this.triggerEvent('action');
    }
  }
});
