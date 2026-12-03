// 集中配置与启动校验 —— Owner: zxj
//
// 所有环境变量只在这里读取一次，其它模块统一 require('./config')。
// 好处：启动时就能快速失败并给出人话提示，而不是跑到一半才报 undefined。
//
// 环境变量清单见 server/.env.example（只有占位值，不含真实密钥）。

const path = require('node:path');

function num(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new Error(`环境变量 ${name} 必须是 ${min}~${max} 的数字，当前值：${raw}`);
  }
  return v;
}

function bool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].indexOf(String(raw).toLowerCase()) >= 0;
}

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';

// ---------- .env 文件加载（零依赖）----------
// server/.env 是每台机器的私有配置（真实密钥），已被 .gitignore 排除；
// 这里只补未设置的系统环境变量，已设置的（系统级）优先，避免 .env 悄悄覆盖系统配置。
// 文件不存在直接跳过——不配任何 key 也能跑，只是功能走降级路径。
const fs = require('node:fs');
const ENV_PATH = path.join(__dirname, '.env');
if (fs.existsSync(ENV_PATH)) {
  fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/).forEach(line => {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) return;
    const value = m[2].replace(/^["']|["']$/g, '');
    if (value !== '' && process.env[m[1]] === undefined) {
      process.env[m[1]] = value;
    }
  });
}

// JWT 密钥：生产环境必须显式提供足够长度的值，防止沿用开发默认值签发可伪造 token
const DEV_JWT_SECRET = 'voyage-dev-secret-change-me';
const JWT_SECRET = process.env.JWT_SECRET || DEV_JWT_SECRET;
if (isProd && (JWT_SECRET === DEV_JWT_SECRET || JWT_SECRET.length < 32)) {
  throw new Error('生产环境必须设置 JWT_SECRET（至少 32 位随机字符串），拒绝使用开发默认值启动');
}

// CORS：小程序不走浏览器 CORS，开发环境保留 '*' 方便联调；
// 生产环境必须显式列出来源，多个用逗号分隔。
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean);
if (isProd && CORS_ORIGINS.includes('*')) {
  throw new Error('生产环境禁止 CORS_ORIGINS=*，请显式配置允许的来源');
}

const config = {
  NODE_ENV,
  isProd,
  PORT: num('PORT', 3000, 1, 65535),

  // 登录
  WX_APPID: process.env.WX_APPID || '',
  WX_APPSECRET: process.env.WX_APPSECRET || '',
  JWT_SECRET,
  TOKEN_TTL: num('TOKEN_TTL', 7 * 24 * 60 * 60, 60, 30 * 24 * 60 * 60),

  // 高德（key 只在服务端）
  AMAP_KEY: process.env.AMAP_KEY || '',

  // 分享海报二维码里编码的地址前缀（可选）。
  // 配了 `https://your-domain.com`，码内容就是 `https://your-domain.com/s/<分享码>`，扫码可直接打开；
  // 没配则退化为纯分享码文本，海报上同时印大号分享码供手动输入。
  SHARE_BASE_URL: (process.env.SHARE_BASE_URL || '').replace(/\/+$/, ''),

  // 大模型（可选）
  LLM_API_KEY: process.env.LLM_API_KEY || '',
  LLM_BASE_URL: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
  LLM_MODEL: process.env.LLM_MODEL || 'gpt-4o-mini',
  LLM_TIMEOUT: num('LLM_TIMEOUT', 12000, 1000, 120000),

  // 日志与 CORS
  LOG_REQUESTS: bool('LOG_REQUESTS', true),
  CORS_ORIGINS,

  // 数据库路径固定，允许通过 DB_PATH 覆盖（便于测试隔离）
  DB_PATH: process.env.DB_PATH || path.join(__dirname, 'data', 'voyage.db')
};

// 启动摘要：只打印「是否配置」，绝不打印密钥本身
function summary() {
  return {
    env: config.NODE_ENV,
    port: config.PORT,
    mockLogin: !config.WX_APPSECRET,
    amap: !!config.AMAP_KEY,
    llm: !!config.LLM_API_KEY,
    shareBase: config.SHARE_BASE_URL || '（未配，二维码内容为分享码）',
    cors: config.CORS_ORIGINS.includes('*') ? '*' : config.CORS_ORIGINS.length + ' 个来源'
  };
}

module.exports = config;
module.exports.summary = summary;
module.exports.isProd = isProd;
