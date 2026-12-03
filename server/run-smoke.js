// 一键冒烟测试：临时在独立端口起一个服务，跑完 smoke-test 自动关闭。
// 用法：node server/run-smoke.js
// 目的：不用手动开服务、也不会占用你正在调试的 3000 端口。
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = Number(process.env.SMOKE_PORT || 3311);
const BASE = 'http://localhost:' + PORT;
const cwd = __dirname;

const server = spawn(process.execPath, ['--no-warnings', 'server.js'], {
  cwd,
  env: Object.assign({}, process.env, { PORT: String(PORT), LOG_REQUESTS: '0' }),
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverErr = '';
server.stderr.on('data', d => { serverErr += d.toString(); });

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitReady(times) {
  for (let i = 0; i < times; i += 1) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return true;
    } catch (e) { /* 还没起来 */ }
    await sleep(200);
  }
  return false;
}

function stop(code) {
  try { server.kill(); } catch (e) { /* ignore */ }
  setTimeout(() => process.exit(code), 100);
}

(async () => {
  const ready = await waitReady(40);
  if (!ready) {
    console.error('[run-smoke] 服务启动失败，端口 ' + PORT + (serverErr ? '\n' + serverErr : ''));
    return stop(1);
  }

  const test = spawn(process.execPath, [path.join('server', 'smoke-test.js')], {
    cwd: path.join(__dirname, '..'),
    env: Object.assign({}, process.env, { TEST_BASE: BASE }),
    stdio: 'inherit'
  });

  test.on('exit', code => stop(code || 0));
})();
