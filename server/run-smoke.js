// 一键冒烟测试：临时在独立端口与独立临时库起一个服务，跑完 smoke-test 自动关闭并清理。
// 用法：node server/run-smoke.js
// 目的：不用手动开服务、也不会占用或污染你正在调试的 3000 端口与主库。
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const PORT = Number(process.env.SMOKE_PORT || 3311);
const BASE = 'http://localhost:' + PORT;
const cwd = __dirname;
const TEST_DB = path.join(__dirname, 'data', '.smoke-test.db');

function cleanupDb() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch (e) { /* ignore */ }
  }
}
cleanupDb();

const server = spawn(process.execPath, ['--no-warnings', 'server.js'], {
  cwd,
  env: Object.assign({}, process.env, { PORT: String(PORT), DB_PATH: TEST_DB, LOG_REQUESTS: '0' }),
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverErr = '';
let serverOut = '';
server.stdout.on('data', d => { serverOut += d.toString(); });
server.stderr.on('data', d => { serverErr += d.toString(); });

let exitedEarly = false;
server.on('exit', code => {
  exitedEarly = true;
  if (serverErr) console.error('[run-smoke] server stderr:\n' + serverErr);
});

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function waitReady(times) {
  for (let i = 0; i < times; i += 1) {
    if (exitedEarly) return false;
    if (serverOut.includes('已启动')) {
      try {
        const r = await fetch(BASE + '/api/health');
        if (r.ok) return true;
      } catch (e) { /* 还没起来 */ }
    }
    await sleep(200);
  }
  return false;
}

function stop(code) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (code && serverErr) console.error('[run-smoke] server stderr:\n' + serverErr);
    cleanupDb();
    process.exit(code);
  };
  server.once('exit', finish);
  try { server.kill(); } catch (e) { finish(); }
  setTimeout(finish, 800);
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
