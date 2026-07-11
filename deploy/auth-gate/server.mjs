import http from 'node:http';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URLSearchParams } from 'node:url';

const HOST = '127.0.0.1';
const PORT = Number(process.env.AUTH_GATE_PORT || 13003);
const HTPASSWD_PATH = process.env.AUTH_GATE_HTPASSWD || '/etc/nginx/.htpasswd-jd';
const CONFIG_PATH = process.env.AUTH_GATE_CONFIG || '/opt/ai-relay/baiyuxi-agent-studio/auth-gate/config.json';
const COOKIE_NAME = 'jd_gate';
const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
const ttlSeconds = Number(config.sessionTtlSeconds || 604800);
const failed = new Map();

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function getClientIp(req) {
  return String(req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown');
}

function getCredential() {
  const line = readFileSync(HTPASSWD_PATH, 'utf8').trim().split(/\r?\n/).filter(Boolean)[0] || '';
  const idx = line.indexOf(':');
  if (idx < 1) throw new Error('invalid htpasswd file');
  return { username: line.slice(0, idx), hash: line.slice(idx + 1) };
}

function safeEqual(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function verifyPassword(password, storedHash) {
  if (storedHash.startsWith('{SHA}')) {
    const digest = `{SHA}${crypto.createHash('sha1').update(password).digest('base64')}`;
    return safeEqual(digest, storedHash);
  }
  return false;
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function sign(payload) {
  return crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');
}

function createToken(username) {
  const payload = base64url(JSON.stringify({ u: username, exp: nowSeconds() + ttlSeconds }));
  return `${payload}.${sign(payload)}`;
}

function parseCookies(header) {
  const cookies = new Map();
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) cookies.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  return cookies;
}

function validateToken(token) {
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.', 2);
  if (!safeEqual(sig || '', sign(payload))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    const { username } = getCredential();
    return data.u === username && Number(data.exp) > nowSeconds();
  } catch {
    return false;
  }
}

function isAuthed(req) {
  return validateToken(parseCookies(req.headers.cookie).get(COOKIE_NAME));
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(body);
}

function safeRedirect(raw) {
  const value = String(raw || '/');
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  if (value.startsWith('/login') || value.startsWith('/_login')) return '/';
  return value;
}

function loginPage(req) {
  const url = new URL(req.url, 'https://jd.luccc.uk');
  const rd = safeRedirect(url.searchParams.get('rd'));
  const hasError = url.searchParams.get('error') === '1';
  const locked = url.searchParams.get('locked') === '1';
  const notice = locked
    ? '<p class="notice error">尝试次数过多，请稍等几分钟再试。</p>'
    : hasError
      ? '<p class="notice error">账号或密码不正确。</p>'
      : '<p class="notice">请输入访问凭据。</p>';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>登录 | Baiyuxi Agent Studio</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #eef2f7;
      --ink: #0f172a;
      --muted: #64748b;
      --line: #cbd5e1;
      --panel: #ffffff;
      --panel-2: #f8fafc;
      --accent: #2563eb;
      --accent-2: #0f766e;
      --accent-3: #7c3aed;
      --danger: #b42318;
      --shadow: 0 24px 70px rgba(15, 23, 42, 0.14);
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: stretch;
      background:
        linear-gradient(rgba(37, 99, 235, 0.08) 1px, transparent 1px),
        linear-gradient(90deg, rgba(37, 99, 235, 0.08) 1px, transparent 1px),
        radial-gradient(circle at 20% 18%, rgba(15, 118, 110, 0.14), transparent 34%),
        linear-gradient(135deg, #f8fafc 0%, #e2e8f0 58%, #dbeafe 100%);
      background-size: 32px 32px, 32px 32px, auto, auto;
      color: var(--ink);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    main {
      width: min(1120px, calc(100vw - 32px));
      min-height: 100vh;
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1.05fr) minmax(360px, 420px);
      align-items: center;
      gap: 34px;
      padding: 36px 0;
    }

    .studio-copy {
      min-width: 0;
      padding: 10px 0;
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 28px;
      color: #334155;
      font-size: 14px;
      font-weight: 750;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }

    .mark {
      width: 38px;
      height: 38px;
      display: grid;
      place-items: center;
      border-radius: 8px;
      background: #0f172a;
      color: #e0f2fe;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.2);
      font-weight: 850;
      letter-spacing: 0;
    }

    h1 {
      max-width: 760px;
      margin: 0;
      font-size: clamp(42px, 7vw, 82px);
      line-height: 0.92;
      letter-spacing: 0;
    }

    .lead {
      max-width: 590px;
      margin: 22px 0 0;
      color: var(--muted);
      font-size: 17px;
      line-height: 1.7;
    }

    .role-strip {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      max-width: 720px;
      margin-top: 32px;
    }

    .role {
      min-height: 88px;
      border: 1px solid rgba(148, 163, 184, 0.6);
      border-left: 4px solid var(--tone);
      border-radius: 8px;
      padding: 12px;
      background: rgba(255, 255, 255, 0.62);
      backdrop-filter: blur(10px);
    }

    .role strong {
      display: block;
      color: #0f172a;
      font-size: 15px;
      line-height: 1.25;
    }

    .role span {
      display: block;
      margin-top: 6px;
      color: var(--muted);
      font-size: 12px;
      line-height: 1.45;
    }

    .panel {
      width: 100%;
      border: 1px solid rgba(148, 163, 184, 0.7);
      border-radius: 8px;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.9);
      box-shadow: var(--shadow);
      backdrop-filter: blur(16px);
    }

    .panel-head {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      padding: 18px 20px;
      border-bottom: 1px solid var(--line);
      background: linear-gradient(135deg, #0f172a, #1e293b);
      color: #e2e8f0;
    }

    .panel-head strong {
      display: block;
      font-size: 15px;
      letter-spacing: 0.02em;
    }

    .panel-head span {
      display: block;
      margin-top: 4px;
      color: #94a3b8;
      font-size: 12px;
    }

    .status {
      align-self: start;
      border: 1px solid rgba(45, 212, 191, 0.42);
      border-radius: 999px;
      padding: 5px 9px;
      color: #99f6e4;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .panel-body {
      padding: 24px;
      background:
        linear-gradient(rgba(15, 23, 42, 0.035) 1px, transparent 1px),
        var(--panel);
      background-size: 100% 48px, auto;
    }

    h2 {
      margin: 0 0 7px;
      font-size: 28px;
      line-height: 1.1;
      letter-spacing: 0;
    }

    .sub {
      margin: 0 0 20px;
      color: var(--muted);
      line-height: 1.55;
    }

    .notice {
      margin: 0 0 14px;
      padding: 11px 12px;
      border: 1px solid #bfdbfe;
      border-radius: 7px;
      background: #eff6ff;
      color: #1e3a8a;
      font-size: 14px;
      line-height: 1.45;
    }

    .notice.error {
      border-color: #fecaca;
      background: #fff1f2;
      color: var(--danger);
    }

    label {
      display: block;
      margin: 15px 0 7px;
      color: #334155;
      font-size: 13px;
      font-weight: 760;
    }

    input {
      width: 100%;
      height: 46px;
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 0 12px;
      background: var(--panel-2);
      color: var(--ink);
      font-size: 16px;
      outline: none;
    }

    input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.14);
      background: #ffffff;
    }

    button {
      width: 100%;
      height: 46px;
      margin-top: 22px;
      border: 0;
      border-radius: 7px;
      background: linear-gradient(135deg, var(--accent), #1d4ed8);
      color: #ffffff;
      font-size: 15px;
      font-weight: 830;
      cursor: pointer;
      box-shadow: 0 14px 28px rgba(37, 99, 235, 0.24);
    }

    button:hover { filter: brightness(0.98); }

    .foot {
      margin: 14px 2px 0;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.5;
    }

    @media (max-width: 860px) {
      main {
        grid-template-columns: 1fr;
        align-content: start;
        gap: 24px;
        padding: 28px 0;
      }

      h1 { font-size: clamp(38px, 12vw, 58px); }
      .lead { font-size: 15px; }
      .role-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    @media (max-width: 520px) {
      main { width: min(100vw - 24px, 1120px); }
      .role-strip { grid-template-columns: 1fr; }
      .panel-body { padding: 20px; }
      .panel-head { padding: 16px; }
    }
  </style>
</head>
<body>
  <main>
    <section class="studio-copy" aria-label="Baiyuxi Agent Studio">
      <div class="brand"><span class="mark" aria-hidden="true">BX</span><span>Baiyuxi Agent Studio</span></div>
      <h1>Agent Capability Console</h1>
      <p class="lead">个人 Agent 工作台入口，面向任务主控与实现、验证与审查、界面与视觉、研究与上下文四个能力通道协同。</p>
      <div class="role-strip" aria-label="Agent 能力通道">
        <div class="role" style="--tone: #2563eb"><strong>Ethan</strong><span>任务主控与实现</span></div>
        <div class="role" style="--tone: #0f766e"><strong>Owen</strong><span>验证与审查</span></div>
        <div class="role" style="--tone: #0ea5a8"><strong>Andy</strong><span>界面与视觉</span></div>
        <div class="role" style="--tone: #7c3aed"><strong>Nora</strong><span>研究与上下文</span></div>
      </div>
    </section>

    <section class="panel" aria-label="登录">
      <div class="panel-head">
        <div>
          <strong>Protected Production</strong>
          <span>jd.luccc.uk</span>
        </div>
        <span class="status">Access Gate</span>
      </div>
      <div class="panel-body">
        <h2>登录</h2>
        <p class="sub">访问正式环境。</p>
        ${notice}
        <form method="post" action="/_login">
          <input type="hidden" name="rd" value="${escapeHtml(rd)}" />
          <label for="username">用户名</label>
          <input id="username" name="username" autocomplete="username" required autofocus />
          <label for="password">密码</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required />
          <button type="submit">进入工作台</button>
        </form>
      </div>
    </section>
  </main>
</body>
</html>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
}

function noteFailure(ip) {
  const now = Date.now();
  const entry = failed.get(ip) || { count: 0, resetAt: now + 10 * 60 * 1000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 10 * 60 * 1000;
  }
  entry.count += 1;
  failed.set(ip, entry);
  return entry.count;
}

function isLocked(ip) {
  const entry = failed.get(ip);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    failed.delete(ip);
    return false;
  }
  return entry.count >= 10;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.url?.startsWith('/health')) return send(res, 200, 'ok', { 'content-type': 'text/plain; charset=utf-8' });
    if (req.url?.startsWith('/_auth')) {
      res.writeHead(isAuthed(req) ? 204 : 401, { 'cache-control': 'no-store' });
      return res.end();
    }
    if (req.method === 'GET' && req.url?.startsWith('/login')) {
      if (isAuthed(req)) {
        const url = new URL(req.url, 'https://jd.luccc.uk');
        res.writeHead(302, { location: safeRedirect(url.searchParams.get('rd')) });
        return res.end();
      }
      return send(res, 200, loginPage(req));
    }
    if (req.method === 'POST' && req.url?.startsWith('/_login')) {
      const body = new URLSearchParams(await readBody(req));
      const rd = safeRedirect(body.get('rd'));
      const ip = getClientIp(req);
      if (isLocked(ip)) {
        res.writeHead(302, { location: `/login?locked=1&rd=${encodeURIComponent(rd)}` });
        return res.end();
      }
      const { username, hash } = getCredential();
      const ok = body.get('username') === username && verifyPassword(body.get('password') || '', hash);
      if (!ok) {
        noteFailure(ip);
        res.writeHead(302, { location: `/login?error=1&rd=${encodeURIComponent(rd)}` });
        return res.end();
      }
      failed.delete(ip);
      const token = createToken(username);
      res.writeHead(302, {
        location: rd,
        'set-cookie': `${COOKIE_NAME}=${token}; Max-Age=${ttlSeconds}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        'cache-control': 'no-store',
      });
      return res.end();
    }
    if (req.url?.startsWith('/logout')) {
      res.writeHead(302, {
        location: '/login',
        'set-cookie': `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`,
        'cache-control': 'no-store',
      });
      return res.end();
    }
    return send(res, 404, 'not found', { 'content-type': 'text/plain; charset=utf-8' });
  } catch (err) {
    console.error(err);
    return send(res, 500, 'internal error', { 'content-type': 'text/plain; charset=utf-8' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`auth gate listening on http://${HOST}:${PORT}`);
});
