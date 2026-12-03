// 通用空态卡 —— 手账风：插画 / 图标 + 标题 + 说明 + 可选操作按钮
// 用法：
//   <empty image="/images/story/notebook.png" title="这里还没有事项" desc="点下面新建一条" />
//   <empty icon="star" title="还没有收藏的地点" desc="在地点详情点亮星标" />
//   <empty compact title="暂无记账记录" />            <!-- 单行紧凑版，放进卡片内部 -->
//   <empty title="加载失败" action-text="重试" action-primary bind:action="reload" />
// 类名统一用 emp 前缀（styleIsolation 为 apply-shared，避免与宿主页面 .empty 系列撞名）
// icon 内置 star / pin / book / search / money / calendar 六个，样式在本组件 wxss 里，
// 不依赖宿主页面是否引了 icons.wxss；传其它名字时回退到宿主的 .icon-xxx。

// 与 empty.wxss 里的 .emp__ic--xxx 保持一致
const BUILTIN_ICONS = ['star', 'pin', 'book', 'search', 'money', 'calendar'];

Component({
  options: {
    styleIsolation: 'apply-shared',
    // 允许页面用 <view slot="actions"> 追加自定义按钮（如「重试 + 返回」双按钮错误态）
    multipleSlots: true
  },

  properties: {
    // 插画路径（本地图片或网络图）；与 icon 二选一，插画优先
    image: { type: String, value: '' },
    imageMode: { type: String, value: 'aspectFit' },
    // 图标名，取值见 BUILTIN_ICONS；其余名字按宿主 icons.wxss 的 .icon-xxx 处理
    icon: { type: String, value: '' },
    title: { type: String, value: '' },
    desc: { type: String, value: '' },
    actionText: { type: String, value: '' },
    // 按钮是否用实心主色（默认描边文字按钮）
    actionPrimary: { type: Boolean, value: false },
    // 去掉虚线框与纸底，用于嵌在已有卡片内部
    plain: { type: Boolean, value: false },
    // 单行紧凑版
    compact: { type: Boolean, value: false },
    // 小插画版：插画缩到 120rpx，用于卡片内部的轻量空态
    small: { type: Boolean, value: false }
  },

  data: {
    builtinIcon: false
  },

  lifetimes: {
    attached() {
      this.syncIcon();
    }
  },

  observers: {
    icon() {
      this.syncIcon();
    }
  },

  methods: {
    syncIcon() {
      const hit = BUILTIN_ICONS.indexOf(this.data.icon || '') >= 0;
      if (hit !== this.data.builtinIcon) this.setData({ builtinIcon: hit });
    },

    onAction() {
      this.triggerEvent('action');
    }
  }
});
