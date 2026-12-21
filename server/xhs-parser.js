'use strict';
// 小红书公开分享链接提取与解析器（无反爬绕过、仅允许白名单域名）
//
// 职责：
//   1. 从粘贴文本 / 分享口令中识别小红书链接（xhslink.com / xiaohongshu.com）
//   2. 严格白名单校验每一跳重定向目标，防止 SSRF
//   3. 正常请求公开页面 HTML，从 __INITIAL_STATE__ 或 OpenGraph meta 中提取标题与正文
//   4. 遇到登录墙、验证码、风控或网络失败时，如实返回可读错误，引导用户粘贴正文，绝不绕过验证

const { AppError } = require('./errors');

const ALLOWED_EXACT_HOSTS = new Set([
  'xhslink.com',
  'xiaohongshu.com',
  'www.xiaohongshu.com',
  'm.xiaohongshu.com'
]);
const ALLOWED_XHS_SUB_RE = /^[a-z0-9-]+\.xhslink\.com$/i;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 8000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

function isAllowedXhsUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch (e) {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '80' && u.port !== '443') return null;
  const host = u.hostname.toLowerCase();
  if (!ALLOWED_EXACT_HOSTS.has(host) && !ALLOWED_XHS_SUB_RE.test(host)) return null;
  return u;
}

function extractXhsUrl(rawText) {
  const s = String(rawText || '');
  const matches = s.match(/https?:\/\/[^\s\u4e00-\u9fa5，。！？；：、“”‘’（）【】《》<>"]+/gi) || [];
  for (const m of matches) {
    const cleaned = m.replace(/[,.;:!?"')\]}]+$/, '');
    const valid = isAllowedXhsUrl(cleaned);
    if (valid) return valid.href;
  }
  return '';
}

function stripXhsBoilerplate(rawText) {
  return String(rawText || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/复制本条信息[，,、\s]*打开【小红书】[^！!\n]*[！!]?/g, ' ')
    .replace(/复制后打开【小红书】[^！!\n]*[！!]?/g, ' ')
    .replace(/[😆🤣🔥✨👉👇💡📌❤️🧡💛💚💙💜⭐🌟🎉]+/gu, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function cleanMetaValue(str) {
  return decodeHtmlEntities(String(str || '').replace(/<[^>]+>/g, ''))
    .replace(/\s*[-–|]\s*小红书\s*$/i, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

function extractMeta(html, attrName, attrValue) {
  const esc = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(`<meta[^>]+${attrName}=["']${esc}["'][^>]+content=["']([\\s\\S]*?)["'][^>]*>`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([\\s\\S]*?)["'][^>]+${attrName}=["']${esc}["'][^>]*>`, 'i');
  const m = html.match(re1) || html.match(re2);
  return m ? cleanMetaValue(m[1]) : '';
}

function extractTitleTag(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? cleanMetaValue(m[1]) : '';
}

// 从 HTML 中安全截取 `window.__INITIAL_STATE__ = {...}` 的 JSON 对象（不使用 eval）
function extractBalancedObject(text, startIdx) {
  let depth = 0;
  let inStr = false;
  let strChar = '';
  let escaped = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === strChar) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      strChar = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return '';
}

// 仅在双引号字符串外部把裸 undefined 替换成 null，以便 JSON.parse 解析
function sanitizeStateJson(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < raw.length) {
        if (raw[j] === '\\') { j += 2; continue; }
        if (raw[j] === '"') { j += 1; break; }
        j += 1;
      }
      out += raw.slice(i, j);
      i = j;
      continue;
    }
    if (raw.startsWith('undefined', i)) {
      const prev = i > 0 ? raw[i - 1] : '';
      const next = raw[i + 9] || '';
      const prevOk = !/[a-zA-Z0-9_$]/.test(prev);
      const nextOk = !/[a-zA-Z0-9_$]/.test(next);
      if (prevOk && nextOk) {
        out += 'null';
        i += 9;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

function parseInitialState(html) {
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*/);
  if (!m) return null;
  const braceStart = html.indexOf('{', m.index + m[0].length);
  if (braceStart < 0) return null;
  const rawObj = extractBalancedObject(html, braceStart);
  if (!rawObj) return null;
  try {
    const state = JSON.parse(sanitizeStateJson(rawObj));
    const detailMap = state && state.note && state.note.noteDetailMap;
    let note = null;
    if (detailMap && typeof detailMap === 'object') {
      const firstId = state.note.firstNoteId;
      const entry = (firstId && detailMap[firstId]) || Object.values(detailMap).find(v => v && v.note);
      if (entry && entry.note) note = entry.note;
    }
    if (!note && state && state.noteData && state.noteData.data && state.noteData.data.noteData) {
      note = state.noteData.data.noteData;
    }
    if (!note) return null;
    const title = String(note.title || '').trim();
    const desc = String(note.desc || '').trim();
    const author = String((note.user && (note.user.nickname || note.user.nickName)) || '').trim();
    const tags = Array.isArray(note.tagList)
      ? note.tagList.map(t => (t && t.name ? String(t.name).trim() : '')).filter(Boolean).slice(0, 10)
      : [];
    if (!title && !desc) return null;
    return { title, desc, author, tags };
  } catch (e) {
    return null;
  }
}

function isBlockedUrl(urlObj) {
  if (!urlObj) return false;
  const path = urlObj.pathname.toLowerCase();
  return /\/(?:login|captcha|verify|website-login|sec-verify)/.test(path);
}

function isBlockedHtml(html) {
  return /(?:安全验证|拖动滑块|请完成验证|登录后查看|访问异常|网站验证|sec-captcha|captcha-container)/i.test(html);
}

function extractNoteFromHtml(html) {
  const s = String(html || '');
  const stateNote = parseInitialState(s);
  if (stateNote && (stateNote.desc || stateNote.title)) {
    return { ...stateNote, blocked: false };
  }

  const title = extractMeta(s, 'property', 'og:title')
    || extractMeta(s, 'name', 'twitter:title')
    || extractTitleTag(s);
  const desc = extractMeta(s, 'property', 'og:description')
    || extractMeta(s, 'name', 'description')
    || extractMeta(s, 'name', 'twitter:description');
  const keywords = extractMeta(s, 'name', 'keywords');
  const author = extractMeta(s, 'name', 'author');
  const tags = keywords
    ? keywords.split(/[,，\s]+/).map(t => t.trim()).filter(t => t && t !== '小红书').slice(0, 10)
    : [];

  const isGenericOrBlockedTitle = !title
    || /^(?:小红书|你的生活指南|安全验证|登录|验证)$/i.test(title)
    || /(?:安全验证|请完成验证|登录后查看|访问异常|网站验证)/.test(title);
  const meaningfulTitle = isGenericOrBlockedTitle ? '' : title;
  const meaningfulDesc = desc && desc.length >= 6 && !/^(?:小红书|你的生活指南|3\s*亿人的生活经验)/.test(desc) ? desc : '';

  if (!meaningfulTitle && !meaningfulDesc) {
    return { title: '', desc: '', author: '', tags: [], blocked: isBlockedHtml(s) || /(?:安全验证|登录|访问异常)/.test(title) };
  }
  return { title: meaningfulTitle, desc: meaningfulDesc, author, tags, blocked: false };
}

async function readResponseTextLimited(res) {
  const contentLength = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : 0);
  if (contentLength && contentLength > MAX_BODY_BYTES) {
    throw new AppError('该链接页面过大，暂不支持直接解析', 422);
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength || value.length || 0;
      if (total > MAX_BODY_BYTES) {
        try { await reader.cancel(); } catch (e) {}
        throw new AppError('该链接页面过大，暂不支持直接解析', 422);
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new AppError('该链接页面过大，暂不支持直接解析', 422);
  }
  return text;
}

async function fetchXhsNote(rawUrl, opts = {}) {
  const fetchImpl = opts.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new AppError('当前服务端环境不支持读取外部链接，请直接粘贴攻略正文', 502);
  }

  let current = isAllowedXhsUrl(rawUrl);
  if (!current) {
    throw AppError.badRequest('仅支持小红书链接（xhslink.com / xiaohongshu.com）');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || FETCH_TIMEOUT_MS);

  try {
    let res = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (isBlockedUrl(current)) {
        throw new AppError('小红书对该链接启用了登录或安全验证，无法自动抓取。请复制笔记正文粘贴到上方输入框后重新解析。', 422);
      }
      res = await fetchImpl(current.href, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9'
        },
        signal: controller.signal
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : '';
        if (!loc) break;
        const nextUrl = new URL(loc, current.href);
        if (isBlockedUrl(nextUrl)) {
          throw new AppError('小红书对该链接启用了登录或安全验证，无法自动抓取。请复制笔记正文粘贴到上方输入框后重新解析。', 422);
        }
        const allowed = isAllowedXhsUrl(nextUrl.href);
        if (!allowed) {
          throw new AppError('链接跳转到了非小红书域名，已出于安全原因停止读取', 422);
        }
        current = allowed;
        continue;
      }
      break;
    }

    if (!res) throw new AppError('小红书链接读取失败，请稍后重试', 502);
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      throw new AppError('小红书限制了直接访问（需登录或触发频控），请复制笔记正文粘贴后再解析。', 422);
    }
    if (res.status >= 400) {
      throw new AppError('小红书链接暂时无法打开（HTTP ' + res.status + '），请检查链接是否有效或改为粘贴正文。', 502);
    }

    const html = await readResponseTextLimited(res);
    const note = extractNoteFromHtml(html);
    if (note.blocked) {
      throw new AppError('小红书对该链接启用了登录或安全验证，无法自动抓取。请复制笔记正文粘贴到上方输入框后重新解析。', 422);
    }
    if (!note.title && !note.desc) {
      throw new AppError('未能从该链接读取到公开笔记正文，可能仅限 App 内查看。请复制笔记文字内容粘贴后再解析。', 422);
    }

    const combined = [
      note.title,
      note.desc,
      note.tags && note.tags.length ? note.tags.map(t => '#' + t).join(' ') : ''
    ].filter(Boolean).join('\n').slice(0, 4000);

    return {
      url: rawUrl,
      finalUrl: current.href,
      title: note.title,
      desc: note.desc,
      author: note.author,
      tags: note.tags || [],
      text: combined,
      fetched: true
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err && err.name === 'AbortError') {
      throw new AppError('读取小红书链接超时，请稍后重试或直接粘贴笔记正文', 502);
    }
    throw new AppError('小红书链接连接失败，请检查网络或直接粘贴笔记正文', 502);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  isAllowedXhsUrl,
  extractXhsUrl,
  stripXhsBoilerplate,
  decodeHtmlEntities,
  parseInitialState,
  extractNoteFromHtml,
  fetchXhsNote
};
