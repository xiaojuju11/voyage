// Voyage 全局主题色板单一数据源（Editorial Field Guide，与 app.wxss 严格同步）
// 供 wx.showModal、地图标点/路线、Canvas 海报绘制等 JS 侧统一引用，禁止业务页硬编码 hex。
module.exports = {
  // Editorial Field Guide 新令牌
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
  MASK: 'rgba(20, 24, 21, 0.42)',

  // legacy alias - remove in Phase 3（保持过渡期兼容）
  PAPER: '#FAFAF8',
  PAPER_2: '#F2F1EC',
  CARD: '#FFFFFF',
  CARD_GREEN: '#EDF2EF',
  INK_GREEN: '#1C3D33',
  OLIVE: '#4E6B60',
  OLIVE_SOFT: '#EDF2EF',
  OLIVE_LINE: '#B8C9C0',
  TEXT: '#1B1E1C',
  SUB: '#555956',
  MUTED: '#747873',
  LINE: '#E6E5E0',
  LINE_HAND: '#CFCDC6',
  LINE_SOFT: '#E6E5E0',
  TAPE: 'transparent'
};
