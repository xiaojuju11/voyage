// 登录态模块 —— Voyage 后端
// 真实流程：小程序 wx.login() 拿 code → 后端 code2session 换 openid → 签发 token
// 开发兜底：未配置 WX_APPSECRET 时用 code 作为 mock openid，无需微信凭证也能联调

const crypto = require('node:crypto');
const { db } = require('./db');

const APPID = process.env.WX_APPID || '';
const APPSECRET = process.env.WX_APPSECRET || '';
// 生产务必改成环境变量注入的随机密钥；开发默认固定值便于队友联调
const JWT_SECRET = process.env.JWT_SECRET || 'voyage-dev-secret-change-me';
const TOKEN_TTL = 7 * 24 * 60 * 60; // 7 天

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// 签发 token：payload.signature = HMAC(body)，格式 body.signature
function signToken(userId) {
  const body = b64url(JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL }));
  const sig = b64url(crypto.createHmac('sha256', JWT_SECRET).update(body).digest());
  return body + '.' + sig;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expect = b64url(crypto.createHmac('sha256', JWT_SECRET).update(body).digest());
  if (sig.length !== expect.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
  if (!payload.uid || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload.uid;
}

// code → openid。未配置 AppSecret 时直接用 code 作为 openid（开发态）
async function code2session(code) {
  if (!APPSECRET) {
    // 开发态：所有 code 都映射到同一个联调账号，四个队友看到同一份数据
    return { openid: 'mock-dev-user', mock: true };
  }
  const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(APPID)}` +
    `&secret=${encodeURIComponent(APPSECRET)}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.errcode) throw new Error('微信登录失败: ' + (data.errmsg || data.errcode));
  return { openid: data.openid, unionid: data.unionid, mock: false };
}

// 登录：查/建用户，签发 token
async function login(code) {
  if (!code) throw new Error('缺少 code');
  const { openid, unionid, mock } = await code2session(code);
  let user = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
  if (!user) {
    const r = db.prepare('INSERT INTO users (openid, nickname) VALUES (?, ?)').run(openid, '旅行者');
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
  }
  const token = signToken(user.id);
  return {
    token,
    user: { id: user.id, nickname: user.nickname, avatar: user.avatar },
    mock
  };
}

// 从请求头解析当前用户 id（鉴权中间件用）
function userFromRequest(req) {
  let token = req.headers.authorization || '';
  if (token.startsWith('Bearer ')) token = token.slice(7);
  // 兼容 query 传 token（图片等场景）
  if (!token && req.query && req.query.token) token = req.query.token;
  return verifyToken(token);
}

module.exports = { login, verifyToken, signToken, userFromRequest, isMockMode: !APPSECRET };
