#!/usr/bin/env node
// 뱅기노자 Worker 보안 회귀 검사 (2026-12-02, 보안점검 후속)
//
// 로컬 D1·R2 로 `wrangler dev --local` 을 띄워 **실제 Worker 코드**에 HTTP 로 두드린다.
// 운영에는 아무것도 보내지 않는다. 배포(wrangler deploy) 전에 반드시 0 실패.
//
//   node tools/test-worker-security.mjs                # 전체
//   node tools/test-worker-security.mjs --only csrf    # 이름에 csrf 가 들어간 것만
//   node tools/test-worker-security.mjs --dump-schema  # 운영 sqlite_master → workers/migrations/local-schema.sql 재생성(읽기만)
//
// 전제: workers/ 에 npm ci (wrangler ^4.124). 로컬 상태(.wrangler/state)는 매번 지우고 다시 만든다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { matchingTotpStep } from '../workers/src/totp.js';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKERS = path.join(ROOT, 'workers');
const STATE = path.join(WORKERS, '.wrangler', 'state-security-test');
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = 'https://bgnj.net';
const SUPER_ADMIN = 'root@test.local';
const SCHEMA = path.join(WORKERS, 'migrations', 'local-schema.sql');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;

const wrangler = (wargs, opts = {}) => spawnSync('npx', ['wrangler', ...wargs], {
  cwd: WORKERS, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, ...opts,
});

if (args.includes('--dump-schema')) {
  const r = wrangler(['d1', 'execute', 'banginoja-db', '--remote', '--json', '--command',
    "SELECT name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY type DESC, name"]);
  if (r.status !== 0) { console.error(r.stderr || r.stdout); process.exit(1); }
  const rows = JSON.parse(r.stdout)[0].results;
  const out = [
    '-- 운영 D1(banginoja-db) sqlite_master 사본 — 데이터 없음. 로컬 테스트(tools/test-worker-security.mjs) 전용.',
    `-- 생성: ${new Date().toISOString().slice(0, 10)}, 객체 ${rows.length}개. 재생성: tools/test-worker-security.mjs --dump-schema`, '',
    ...rows.map((x) => x.sql.replace(/^CREATE (TABLE|INDEX|UNIQUE INDEX|TRIGGER|VIEW) /, 'CREATE $1 IF NOT EXISTS ') + ';'),
  ];
  fs.writeFileSync(SCHEMA, out.join('\n') + '\n');
  console.log(`local-schema.sql: ${rows.length} objects`);
  process.exit(0);
}

// ── 로컬 상태 초기화 ─────────────────────────────────────────────────────────
fs.rmSync(STATE, { recursive: true, force: true });
{
  const r = wrangler(['d1', 'execute', 'banginoja-db', '--local', '--persist-to', STATE, '--file', SCHEMA]);
  if (r.status !== 0) { console.error('local schema 적용 실패\n', (r.stderr || r.stdout).slice(-2000)); process.exit(1); }
}
const d1 = (sql) => {
  const r = wrangler(['d1', 'execute', 'banginoja-db', '--local', '--persist-to', STATE, '--json', '--command', sql]);
  if (r.status !== 0) throw new Error('d1 local: ' + (r.stderr || r.stdout).slice(-500));
  return JSON.parse(r.stdout)[0].results;
};

// ── wrangler dev 기동/종료 ───────────────────────────────────────────────────
const children = [];
const startDev = async (port, vars, persist = STATE) => {
  const vargs = Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]);
  const child = spawn('npx', ['wrangler', 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persist, '--show-interactive-dev-session=false', ...vargs],
    { cwd: WORKERS, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  children.push(child);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    try { await fetch(`http://127.0.0.1:${port}/api/categories`); return child; } catch {}
    if (child.exitCode !== null) break;
  }
  throw new Error(`wrangler dev :${port} 기동 실패\n${log.slice(-1500)}`);
};
const stopAll = () => {
  for (const c of children) { try { process.kill(-c.pid, 'SIGTERM'); } catch {} }
};
process.on('exit', stopAll);
process.on('SIGINT', () => { stopAll(); process.exit(130); });

// ── HTTP 헬퍼 (B2~D5 가 그대로 쓴다) ─────────────────────────────────────────
// api(method, path, {origin, type, body, cookie, headers, base}) → Response
const api = (method, p, { origin = ORIGIN, type = 'application/json', body, cookie, headers = {}, base = BASE } = {}) => {
  const h = { ...headers };
  if (origin) h.Origin = origin;
  if (body !== undefined && type) h['Content-Type'] = type;
  if (cookie) h.Cookie = `bgnj_session=${cookie}`;
  const payload = body === undefined ? undefined : (typeof body === 'string' || body instanceof FormData || body instanceof Blob) ? body : JSON.stringify(body);
  if (payload instanceof FormData) delete h['Content-Type'];
  return fetch(base + p, { method, headers: h, body: payload, redirect: 'manual' });
};
const cookieOf = (res) => {
  const sc = res.headers.getSetCookie?.() || [];
  const m = sc.map((s) => /bgnj_session=([^;]+)/.exec(s)).find(Boolean);
  return m ? m[1] : null;
};
let seq = 0;
// signup(email?) → { cookie, email, password, user }
const signup = async (email = `u${++seq}@test.local`, password = 'pw123456') => {
  const res = await api('POST', '/api/auth/signup', { body: { email, password, name: '테스트' } });
  if (res.status !== 200 && res.status !== 201) assert.fail(`signup ${email}: ${res.status} ${await res.text()}`);
  const j = await res.json();
  return { cookie: cookieOf(res) || j.token, email, password, user: j.user };
};
const login = async (email, password, extraHeaders = {}) =>
  api('POST', '/api/auth/login', { body: { email, password }, headers: extraHeaders });
const makeAdmin = (email) => d1(`UPDATE users SET is_admin = 1 WHERE email = '${email}'`);
// upload(cookie, {name, mime, bytes, folder}) → Response
const upload = (cookie, { name, mime = 'application/octet-stream', bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), folder = 'post-images' }) => {
  const fd = new FormData();
  fd.append('file', new File([bytes], name, { type: mime }));
  fd.append('folder', folder);
  return api('POST', '/api/media/upload', { body: fd, cookie });
};
const r2put = (key, bytes, contentType) => {
  const tmp = path.join(STATE, 'r2-tmp.bin'); fs.writeFileSync(tmp, bytes);
  const r = wrangler(['r2', 'object', 'put', `banginoja-media/${key}`, '--file', tmp, '--content-type', contentType, '--local', '--persist-to', STATE]);
  if (r.status !== 0) throw new Error('r2 local put: ' + (r.stderr || r.stdout).slice(-400));
};

// ── 테스트 목록 ──────────────────────────────────────────────────────────────
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// B1 — 현재 코드에서 반드시 실패해야 하는 세 가지(2026-12-02 로컬·운영 재현).
test('csrf_foreign_origin_post_403', async () => {
  const res = await api('POST', '/api/analytics/page-view', { origin: 'https://evil.example', type: 'text/plain', body: '{"route":"/"}' });
  assert.equal(res.status, 403);
});
test('csrf_missing_origin_post_403', async () => {
  const { cookie } = await signup();
  const res = await api('POST', '/api/posts', { origin: null, body: { title: 't', content: 'c' }, cookie });
  assert.equal(res.status, 403);
});
test('cors_localhost_denied_by_default', async () => {
  const res = await api('OPTIONS', '/api/posts', { origin: 'http://localhost:3000' });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

// B2 — Origin·Content-Type 검사. 호출자 조사(2026-12-02): 브라우저 외 POST 호출자 없음(tools/*.mjs 는 GET 만),
//   sendBeacon 은 application/json Blob(data.js), FormData 업로드만 multipart, 본문 없는 DELETE 는 Content-Type 없음.
test('csrf_allowed_origin_json_passes', async () => {
  const res = await api('POST', '/api/auth/signup', { body: { email: `ok${Date.now()}@test.local`, password: 'pw123456', name: 'ok' } });
  assert.ok(res.status === 200 || res.status === 201, `status ${res.status}`);
});
test('csrf_text_plain_json_endpoint_415', async () => {
  const { cookie } = await signup();
  const res = await api('POST', '/api/posts', { type: 'text/plain', body: '{"title":"t","content":"c"}', cookie });
  assert.equal(res.status, 415);
});
test('csrf_beacon_json_pageview_ok', async () => {
  const res = await api('POST', '/api/analytics/page-view', { type: 'application/json', body: '{"route":"/"}' });
  assert.equal(res.status, 200);
});
test('csrf_pageview_text_plain_415', async () => {
  const res = await api('POST', '/api/analytics/page-view', { type: 'text/plain', body: '{"route":"/"}' });
  assert.equal(res.status, 415);
});
test('csrf_upload_multipart_passes', async () => {
  const res = await upload(null, { name: 'a.jpg', mime: 'image/jpeg' });
  assert.equal(res.status, 401); // 미로그인 — 형식 검사(415)가 아니라 인증에서 멈춰야 한다
});
test('csrf_bodyless_delete_passes_origin_check', async () => {
  const { cookie } = await signup();
  const res = await api('DELETE', '/api/posts/nope', { body: undefined, cookie });
  assert.notEqual(res.status, 403); assert.notEqual(res.status, 415);
});
test('cors_localhost_allowed_with_flag', async () => {
  await startDev(8798, { ALLOWED_ORIGINS: ORIGIN, ALLOW_LOCAL_DEV: '1' }, STATE + '-flag');
  const res = await api('OPTIONS', '/api/posts', { origin: 'http://localhost:3000', base: 'http://127.0.0.1:8798' });
  assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:3000');
});

// B3 — 슈퍼관리자 로그인 제한(발견 2). 면제 대신 **IP 단위**로만 센다(원격 공격자가 이메일만으로 지미를 잠그지 못하게).
const failLogin = (email, ip) => login(email, 'wrong-password-x', { 'CF-Connecting-IP': ip });
test('superadmin_6th_fail_same_ip_429', async () => {
  await signup(SUPER_ADMIN, 'rootpw123456');
  for (let i = 0; i < 5; i++) assert.equal((await failLogin(SUPER_ADMIN, '203.0.113.7')).status, 401);
  assert.equal((await failLogin(SUPER_ADMIN, '203.0.113.7')).status, 429);
});
test('superadmin_other_ip_not_locked', async () => {
  assert.equal((await failLogin(SUPER_ADMIN, '10.9.9.9')).status, 401);
});
test('ipv6_bucket_64', async () => {
  // 이메일을 매번 바꿔 IP 조건만 남긴다 — 같은 /64 의 서로 다른 주소 5회 → 6회째 429 여야 /64 묶음이 증명된다.
  for (let i = 0; i < 5; i++) assert.equal((await failLogin(`v6-${i}@test.local`, `2001:db8:1:2:aaaa::${i + 1}`)).status, 401);
  assert.equal((await failLogin('v6-x@test.local', '2001:db8:1:2:bbbb::9')).status, 429);
});

// B4 — 업로드 Content-Type 은 확장자로 고정, 미디어 응답은 nosniff·비이미지 attachment, SVG 는 관리자 폴더만(발견 3).
const getMedia = async (key) => api('GET', `/api/media/${key}`, { origin: null });
test('upload_fake_mime_stored_as_ext_type', async () => {
  const { cookie } = await signup();
  const up = await upload(cookie, { name: 'a.jpg', mime: 'text/html', bytes: new TextEncoder().encode('<script>1</script>') });
  assert.equal(up.status, 200, await up.clone().text());
  const res = await getMedia((await up.json()).key);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});
test('upload_svg_user_folder_400', async () => {
  const { cookie } = await signup();
  const up = await upload(cookie, { name: 'a.svg', mime: 'image/svg+xml', folder: 'post-images' });
  assert.equal(up.status, 400);
});
test('upload_svg_admin_folder_ok', async () => {
  const { cookie, email } = await signup(); makeAdmin(email);
  const up = await upload(cookie, { name: 'logo.svg', mime: 'image/svg+xml', folder: 'site', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  assert.equal(up.status, 200, await up.clone().text());
  const res = await getMedia((await up.json()).key);
  assert.equal(res.headers.get('content-type'), 'image/svg+xml');
  assert.ok(res.headers.get('content-disposition')?.startsWith('attachment'), 'svg attachment');
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'");
});
test('media_get_nonimage_attachment', async () => {
  const { cookie } = await signup();
  const up = await upload(cookie, { name: 'doc.zip', mime: 'application/zip', folder: 'post-attachments', bytes: new Uint8Array([0x50, 0x4b, 3, 4]) });
  assert.equal(up.status, 200, await up.clone().text());
  const res = await getMedia((await up.json()).key);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.ok(res.headers.get('content-disposition')?.startsWith('attachment'), 'zip attachment');
});
test('media_get_image_inline', async () => {
  const { cookie } = await signup();
  const up = await upload(cookie, { name: 'p.png', mime: 'image/png' });
  const res = await getMedia((await up.json()).key);
  assert.equal(res.headers.get('content-disposition'), null);
});
test('media_get_headers_force_by_ext', async () => {
  r2put('post-images/legacy.png', new TextEncoder().encode('<html>x</html>'), 'text/html');
  const res = await getMedia('post-images/legacy.png');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
});

// B5 — 감사 기록 작성은 관리자만(발견 8). 회원 화면의 BGNJ_AUDIT.log 는 서버 auditWrite 가 이미 대신한다.
test('audit_create_member_403', async () => {
  const { cookie } = await signup();
  const res = await api('POST', '/api/admin/audit', { body: { action: 'fake', target: 'x' }, cookie });
  assert.equal(res.status, 403);
});
test('audit_create_admin_201', async () => {
  const { cookie, email } = await signup(); makeAdmin(email);
  const res = await api('POST', '/api/admin/audit', { body: { action: 'test', target: 'x' }, cookie });
  assert.equal(res.status, 201);
});

const meUser = async (cookie) => (await (await api('GET', '/api/auth/me', { cookie })).json()).user; // /api/auth/me 는 비로그인도 200 + user:null
// B6 — 비밀번호 변경은 현재 세션만 남기고 회수, 관리자 강등·정지는 전부 회수(발견 9 일부).
test('password_change_revokes_other_sessions', async () => {
  const { email, password } = await signup();
  const a = cookieOf(await login(email, password)) ;
  const bRes = await login(email, password); const b = cookieOf(bRes) || (await bRes.json()).token;
  const ch = await api('PATCH', '/api/me/password', { body: { currentPassword: password, newPassword: 'newpw123456' }, cookie: a });
  assert.equal(ch.status, 200, await ch.clone().text());
  assert.equal(await meUser(b), null);
  assert.ok(await meUser(a), 'current session kept');
});
test('admin_demote_revokes_all', async () => {
  const boss = await signup(); makeAdmin(boss.email);
  const target = await signup(); makeAdmin(target.email);
  assert.ok(await meUser(target.cookie));
  const res = await api('PATCH', `/api/admin/users/${target.user.id}`, { body: { isAdmin: false }, cookie: boss.cookie });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(await meUser(target.cookie), null);
});

// D1 — 세션 토큰은 SHA-256 으로 저장(발견 9). 옛 평문 행은 첫 사용 때 해시로 바꾼다(기존 로그인 유지).
const sha256 = (t) => createHash('sha256').update(t).digest('hex');
const sessionRows = (userId) => d1(`SELECT token FROM sessions WHERE user_id = '${userId}'`);
test('session_stored_hashed', async () => {
  const { cookie, user } = await signup();
  const rows = sessionRows(user.id);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].token, cookie);
  assert.equal(rows[0].token, sha256(cookie));
  assert.ok(await meUser(cookie), 'hashed session still authenticates');
});
test('legacy_plain_session_upgraded', async () => {
  const { user } = await signup();
  const plain = 'legacy-' + 'a'.repeat(58);
  d1(`INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES ('${plain}', '${user.id}', ${Date.now() + 86400000}, '2026-11-01T00:00:00.000Z')`); // 해시 전환(2026-12-02) 이전 행
  assert.ok(await meUser(plain), 'legacy plaintext token still works once');
  const tokens = sessionRows(user.id).map((r) => r.token);
  assert.ok(tokens.includes(sha256(plain)), 'row upgraded to digest');
  assert.ok(!tokens.includes(plain), 'plaintext gone');
  assert.ok(await meUser(plain), 'still works after upgrade');
});

// D2 — 쿠키 SameSite=Lax(사이트와 API 가 같은 사이트 bgnj.net), 응답 본문의 token·localStorage 폴백 제거(발견 6).
test('cookie_lax_set', async () => {
  const res = await api('POST', '/api/auth/signup', { body: { email: `lax${Date.now()}@test.local`, password: 'pw123456', name: 'lax' } });
  const sc = (res.headers.getSetCookie?.() || []).find((c) => c.startsWith('bgnj_session='));
  assert.ok(sc, 'set-cookie present');
  assert.match(sc, /^bgnj_session=[0-9a-f]{64};/, 'cookie carries the token');
  assert.match(sc, /SameSite=Lax/); assert.doesNotMatch(sc, /SameSite=None/);
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/);
});
test('login_response_has_no_token', async () => {
  const { email, password } = await signup();
  const j = await (await login(email, password)).json();
  assert.equal(j.token, undefined);
  assert.ok(j.user && j.user.email === email);
});

// D5 — 비밀번호 최소 8자(가입·변경만, 기존 사용자 영향 없음).
test('signup_password_7_chars_400', async () => {
  const res = await api('POST', '/api/auth/signup', { body: { email: `p7-${Date.now()}@test.local`, password: 'abcdefg', name: 'p7' } });
  assert.equal(res.status, 400);
});
test('password_change_7_chars_400', async () => {
  const { cookie, password } = await signup();
  const res = await api('PATCH', '/api/me/password', { body: { currentPassword: password, newPassword: 'abcdefg' }, cookie });
  assert.equal(res.status, 400);
});

// D3 — 옛 workers.dev 호스트: 본문 161건이 그 주소의 이미지를 가리키므로 끄지 않고, 미디어 GET 만 api.bgnj.net 으로 301, 나머지는 410.
//   wrangler dev 는 요청 host 를 wrangler.toml 의 route(api.bgnj.net)로 바꿔 보여 준다(실측). 그래서 세 번째 인스턴스(8797)에만
//   LEGACY_HOSTS=api.bgnj.net 을 줘 그 인스턴스의 모든 요청이 '옛 호스트' 경로를 타게 한다.
const LEGACY = 'http://127.0.0.1:8797';
test('legacy_host_media_redirects_301', async () => {
  await startDev(8797, { ALLOWED_ORIGINS: ORIGIN, LEGACY_HOSTS: 'api.bgnj.net' }, STATE + '-legacy');
  const res = await api('GET', '/api/media/post-images/x.jpg?w=1', { origin: null, base: LEGACY });
  assert.equal(res.status, 301);
  // wrangler dev 프록시가 Location 의 호스트를 로컬 주소로 되돌려 쓴다(실측) → 경로·쿼리만 본다. 운영 호스트는 배포 후 curl 로 확인.
  const loc = new URL(res.headers.get('location'));
  assert.equal(loc.pathname + loc.search, '/api/media/post-images/x.jpg?w=1');
});
test('legacy_host_api_410', async () => {
  const res = await api('GET', '/api/categories', { origin: null, base: LEGACY });
  assert.equal(res.status, 410);
  const post = await api('POST', '/api/auth/login', { body: { email: 'a@b.c', password: 'x' }, base: LEGACY });
  assert.equal(post.status, 410);
});

// D4 — 관리자 TOTP(선택 등록). 미등록 관리자는 지금처럼 로그인. 등록하면 비밀번호 뒤 6자리 코드가 필요하고 같은 스텝은 재사용 불가.
const totpCode = async (secret, offsetSec = 0) => {
  // 현재 스텝의 코드를 만든다 — 모듈의 hotp 는 비공개라 matchingTotpStep 로 역탐색 대신 직접 계산한다.
  const { createHmac } = await import('node:crypto');
  const b32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of secret) bits += b32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const step = Math.floor((Date.now() / 1000 + offsetSec) / 30);
  const buf = Buffer.alloc(8); buf.writeUInt32BE(Math.floor(step / 0x100000000), 0); buf.writeUInt32BE(step >>> 0, 4);
  const h = createHmac('sha1', key).update(buf).digest(); const o = h[19] & 0xf;
  const code = (((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000;
  return String(code).padStart(6, '0');
};
const enrollTotp = async (cookie, password) => {
  const setup = await api('POST', '/api/me/totp/setup', { body: { password }, cookie });
  assert.equal(setup.status, 200, await setup.clone().text());
  const { secret, otpauth } = await setup.json();
  assert.match(otpauth, /^otpauth:\/\/totp\/BGNJ:/);
  const confirm = await api('POST', '/api/me/totp/confirm', { body: { code: await totpCode(secret) }, cookie });
  assert.equal(confirm.status, 200, await confirm.clone().text());
  return secret;
};
test('totp_setup_requires_admin', async () => {
  const { cookie, password } = await signup();
  assert.equal((await api('POST', '/api/me/totp/setup', { body: { password }, cookie })).status, 403);
});
test('totp_unenrolled_admin_logs_in_directly', async () => {
  const { email, password } = await signup(); makeAdmin(email);
  const res = await login(email, password);
  assert.equal(res.status, 200); assert.ok(cookieOf(res)); assert.equal((await res.json()).totpRequired, undefined);
});
test('totp_login_requires_code_after_enroll', async () => {
  const { cookie, email, password } = await signup(); makeAdmin(email);
  const secret = await enrollTotp(cookie, password);
  const first = await login(email, password);
  assert.equal(first.status, 200); assert.equal(cookieOf(first), null, 'no session before code');
  const j = await first.json(); assert.equal(j.totpRequired, true); assert.ok(j.pending);
  const bad = await api('POST', '/api/auth/login/totp', { body: { pending: j.pending, code: '000000' } });
  assert.equal(bad.status, 401);
  // confirm 이 현재 스텝을 소비했으므로 다음 스텝(+30초, 허용 창 안) 코드를 쓴다.
  const ok = await api('POST', '/api/auth/login/totp', { body: { pending: j.pending, code: await totpCode(secret, 30) } });
  assert.equal(ok.status, 200, await ok.clone().text()); assert.ok(cookieOf(ok), 'session after code');
  assert.ok(await meUser(cookieOf(ok)));
});
test('totp_step_reuse_rejected', async () => {
  const { cookie, email, password } = await signup(); makeAdmin(email);
  const secret = await enrollTotp(cookie, password);
  const code = await totpCode(secret, 60); // 다음다음 스텝 코드 → 아직 안 쓴 스텝. 허용 창(±1) 안이 되게 +60 이 아니라 +30 을 쓴다.
  const c30 = await totpCode(secret, 30);
  const p1 = (await (await login(email, password)).json()).pending;
  assert.equal((await api('POST', '/api/auth/login/totp', { body: { pending: p1, code: c30 } })).status, 200);
  const p2 = (await (await login(email, password)).json()).pending;
  assert.equal((await api('POST', '/api/auth/login/totp', { body: { pending: p2, code: c30 } })).status, 401, 'same step twice');
  void code;
});
test('totp_disable_restores_direct_login', async () => {
  const { cookie, email, password } = await signup(); makeAdmin(email);
  const secret = await enrollTotp(cookie, password);
  const off = await api('DELETE', '/api/me/totp', { body: { password, code: await totpCode(secret) }, cookie });
  assert.equal(off.status, 200, await off.clone().text());
  const res = await login(email, password); assert.ok(cookieOf(res));
});

// 리뷰(2026-12-02) 반영 — 재검토에서 Important 로 올린 4건.
test('media_get_pdf_inline', async () => {
  // 책 '본문 미리보기'(BookCheckoutPage)·관리자 PDF iframe 이 쓴다 — attachment 면 다운로드로 바뀐다.
  const { cookie } = await signup();
  const up = await upload(cookie, { name: 'doc.pdf', mime: 'application/pdf', folder: 'post-attachments', bytes: new TextEncoder().encode('%PDF-1.4') });
  const res = await getMedia((await up.json()).key);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.headers.get('content-disposition'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});
test('digest_value_not_accepted_as_token', async () => {
  // D1 이 새면 sessions.token(다이제스트)이 보인다 — 그 값을 쿠키로 내도 로그인되면 해시 저장이 무의미하다.
  const { user } = await signup();
  const [{ token: digest }] = sessionRows(user.id);
  assert.equal(await meUser(digest), null);
  assert.equal(sessionRows(user.id).length, 1, 'row not rewritten');
});
test('totp_setup_blocked_when_enabled', async () => {
  const { cookie, email, password } = await signup(); makeAdmin(email);
  await enrollTotp(cookie, password);
  const again = await api('POST', '/api/me/totp/setup', { body: { password }, cookie });
  assert.equal(again.status, 400);
  const res = await login(email, password); assert.equal((await res.json()).totpRequired, true, 'still enabled');
});
test('totp_bruteforce_locked', async () => {
  const { cookie, email, password } = await signup(); makeAdmin(email);
  await enrollTotp(cookie, password);
  const pending = (await (await login(email, password)).json()).pending;
  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/auth/login/totp', { body: { pending, code: '000000' } })).status, 401);
  const after = await api('POST', '/api/auth/login/totp', { body: { pending, code: '000000' } });
  assert.equal(after.status, 401); assert.match((await after.json()).error, /다시 로그인/, 'pending discarded after 5 fails');
  assert.equal((await login(email, password)).status, 429, 'TOTP fails count toward the login limit');
});

// ── 실행 ─────────────────────────────────────────────────────────────────────
await startDev(PORT, { ALLOWED_ORIGINS: ORIGIN, SUPER_ADMIN_EMAILS: SUPER_ADMIN, ADMIN_BOOTSTRAP_EMAIL: 'admin@admin.admin' });
let failed = 0, ran = 0;
for (const t of tests) {
  if (only && !t.name.includes(only)) continue;
  ran += 1;
  try { await t.fn(); console.log(`✅ ${t.name}`); }
  catch (e) { failed += 1; console.log(`❌ ${t.name}\n   ${String(e.message || e).split('\n').join('\n   ')}`); }
}
stopAll();
console.log(failed === 0 ? `\n✅ Worker 보안 검사 ${ran}개 통과` : `\n❌ ${failed}/${ran} 실패`);
process.exit(failed === 0 ? 0 : 1);
