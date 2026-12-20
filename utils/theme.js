// Voyage 全局主题色板单一数据源（Editorial Field Guide，与 app.wxss 严格同步）
// 供 wx.showModal、地图标点/路线、Canvas 海报绘制等 JS 侧统一引用，禁止业务页硬编码 hex。
module.exports = {
  BG_CANVAS: '#FAFAF8',
  BG_SURFACE: '#FFFFFF',
  BG_SUBTLE: '#F2F1EC',
  BG_ACCENT_SOFT: '#EDF2EF',

  BRAND: '#1C3D33',
  BRAND_PRESSED: '#142D25',
  BRAND_MUTED: '#4E6B60',

  INK_PRIMARY: '#1B1E1C',
  INK_SECONDARY: '#555956',
  INK_TERTIARY: '#747873',

  BORDER_HAIRLINE: '#E6E5E0',
  BORDER_STRONG: '#CFCDC6',
  BORDER_BRAND: '#B8C9C0',

  SUCCESS: '#2B6240',
  SUCCESS_BG: '#ECF3EE',
  WARNING: '#8C5A1E',
  WARNING_BG: '#F7F1E7',
  ACCENT_WARM: '#C47A34',
  DANGER: '#A63A2E',
  DANGER_BG: '#F9EEEB',
  MASK: 'rgba(20, 24, 21, 0.42)'
};
