import { matchingTotpStep, newTotpSecret, otpauthUri } from "./totp.js";
// 뱅기노자 백엔드 Worker — Cloudflare Workers + D1 + R2.
// 모든 공개 엔드포인트는 /api/* 아래.
//
// 구조:
//   GET  /api/health
//   POST /api/auth/signup
//   POST /api/auth/login
//   POST /api/auth/logout
//   GET  /api/auth/me
//   GET  /api/posts?category=...&q=...
//   POST /api/posts                       (auth)
//   GET  /api/posts/:id
//   PATCH /api/posts/:id                  (auth: author or admin)
//   DELETE /api/posts/:id                 (auth: author or admin)
//   GET  /api/posts/:id/comments
//   POST /api/posts/:id/comments          (auth)
//   POST /api/comments/:id/like           (auth) — 공감 토글
//   GET  /api/books
//   GET  /api/books/:id
//   POST /api/books                       (admin)
//   PATCH /api/books/:id                  (admin)
//   DELETE /api/books/:id                 (admin)
//   POST /api/media/upload                (admin) — multipart, 단일 파일을 R2에 저장
//   GET  /api/media/:key                  — R2 객체 프록시(공개)
//
// 인증: bgnj_session 쿠키(httpOnly, SameSite=Lax) + Authorization: Bearer <token>
// 비밀번호: PBKDF2-SHA256, 100k iter, salt 16바이트.

// ──────── 유틸 ─────────────────────────────────────────────

const json = (body, init = {}, env = null) => {
  const headers = new Headers(init.headers || {});
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { ...init, headers });
};

// v00.198 — public read endpoint 에 CDN edge cache 헤더 부착.
// 사용자 우선순위 '속도감 ↑ + 기능 회귀 0'.
// 안전 가드:
//   1) URL query 에 admin-only 분기 (includeAll/includeHidden) 가 있으면 cache 안 함.
//   2) 요청에 bgnj_session 쿠키가 있으면 cache 안 함 (admin 가능성 — public response 가 admin 데이터 노출 방지).
//   3) write method (POST/PATCH/PUT/DELETE) 는 자연스럽게 호출자가 wrapper 안 거침.
// 결과: 익명 방문자의 GET 만 CDN edge 캐시 → 비로그인 첫 트래픽이 압도적인 list endpoint 에 효과.
const _publicCacheable = (req) => {
  try {
    const url = new URL(req.url);
    if (url.searchParams.get('includeAll') === '1') return false;
    if (url.searchParams.get('includeHidden') === '1') return false;
    const cookie = req.headers.get('cookie') || '';
    if (cookie.includes('bgnj_session=')) return false;
    return true;
  } catch { return false; }
};
const _withPublicCache = (resp, seconds) => {
  // 200 이외 응답은 캐시하지 않음 (json() 은 init.status 를 따름 → 기본 200).
  if (resp.status !== 200) return resp;
  resp.headers.set('Cache-Control', `public, s-maxage=${seconds}, stale-while-revalidate=${seconds * 2}`);
  return resp;
};

const isLocalDevOrigin = (origin, env) => {
  // 로컬 개발 환경(127.0.0.1 / localhost) 의 임의 포트 허용 — **ALLOW_LOCAL_DEV=1 일 때만**.
  //   wrangler dev 는 workers/.dev.vars 에서 읽는다(.dev.vars.example 참고). 운영에는 이 변수가 없다.
  //   2026-12-02 보안점검: 운영이 localhost origin 에 credentials 를 허용하고 있었다(발견 11).
  if (String(env?.ALLOW_LOCAL_DEV || "") !== "1") return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || "");
};

const isAllowedOrigin = (origin, env) => {
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return !!origin && (allowed.includes(origin) || allowed.includes("*") || isLocalDevOrigin(origin, env));
};

// 2026-12-02 보안점검 발견 1 — CSRF. 세션 쿠키가 SameSite=None 이라 외부 사이트의 단순 POST(text/plain·multipart)
//   가 preflight 없이 쿠키와 함께 들어왔다. CORS 는 응답을 읽지 못하게 할 뿐 **요청 실행을 막지 않는다.**
//   그래서 상태를 바꾸는 모든 요청은 ① Origin 이 허용 목록에 있어야 하고 ② 본문이 있으면 그 경로가 받는
//   Content-Type 이어야 한다(브라우저는 Origin 을 위조하지 못하고, JSON 본문은 단순 요청이 될 수 없다).
const WRITE_CONTENT_TYPES = {
  "/api/media/upload": ["multipart/form-data"],
};
const assertWriteAllowed = (req, env, pathname) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
  if (!isAllowedOrigin(req.headers.get("Origin") || "", env)) {
    throw new HttpError(403, "허용되지 않은 출처의 요청입니다.");
  }
  const ct = (req.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!ct) return; // 본문 없는 DELETE/POST — Origin 검사로 충분
  const accepted = WRITE_CONTENT_TYPES[pathname] || ["application/json"];
  if (!accepted.includes(ct)) throw new HttpError(415, "지원하지 않는 요청 형식입니다.");
};

const corsHeaders = (origin, env) => {
  const ok = isAllowedOrigin(origin, env);
  const h = new Headers();
  if (ok && origin) h.set("Access-Control-Allow-Origin", origin);
  h.set("Vary", "Origin");
  h.set("Access-Control-Allow-Credentials", "true");
  h.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  h.set("Access-Control-Max-Age", "86400");
  return h;
};

const withCors = (resp, origin, env) => {
  const h = new Headers(resp.headers);
  const cors = corsHeaders(origin, env);
  cors.forEach((v, k) => h.set(k, v));
  return new Response(resp.body, { status: resp.status, headers: h });
};

const randomId = (prefix = "") => {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  const hex = Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
  return prefix ? `${prefix}-${hex}` : hex;
};

const nowIso = () => new Date().toISOString();

// v00.312 — D1 의 *_json 컬럼을 읽을 때는 반드시 이걸 거친다.
//   왜: JSON.parse 를 맨몸으로 쓰면 **행 하나가 깨졌을 때 엔드포인트 전체가 500** 이 된다.
//   목록 SELECT 는 수백 행을 한 번에 매핑하므로, 한 사람의 profile_json 이 깨지면
//   회원 목록 전체가 안 나온다. 그 한 행만 버리고 나머지는 살린다.
//   ⚠ 값을 못 읽은 것을 조용히 넘기면 원인을 못 찾는다 — 반드시 로그를 남긴다.
const safeJson = (raw, fallback, ctx = "") => {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw !== "string") return raw;
  try {
    const v = JSON.parse(raw);
    // 파싱은 됐지만 값이 null 인 경우도 기본값으로 — 호출부는 배열/객체를 기대한다.
    return v == null ? fallback : v;
  } catch (e) {
    try { console.warn("[bgnj:safeJson]", ctx, "깨진 JSON — 기본값으로 넘어간다:", String(raw).slice(0, 120)); }
    catch (_e) { /* 로그조차 못 남기는 환경 */ }
    return fallback;
  }
};

const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromBase64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

const hashPassword = async (password, saltB64) => {
  const salt = saltB64 ? fromBase64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    keyMat,
    256,
  );
  return { hash: toBase64(bits), salt: toBase64(salt) };
};

const verifyPassword = async (password, hashB64, saltB64) => {
  const { hash } = await hashPassword(password, saltB64);
  return hash === hashB64;
};

const isEmail = (s) => typeof s === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// ──────── 세션 ─────────────────────────────────────────────

const SESSION_COOKIE = "bgnj_session";

const newSessionToken = () => {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
};

// 2026-12-02 발견 9 — sessions.token 에 쿠키 값이 평문으로 있었다(D1 유출 = 모든 세션 탈취).
//   저장은 SHA-256 다이제스트만. 쿠키는 그대로 평문 토큰. 옛 평문 행은 처음 쓰일 때 다이제스트로 바꾼다
//   (조회는 `token IN (digest, plain)` 한 번이라 추가 비용 없음). 평문 조회 경로는 2027-01-02 이후 제거 예정.
// 해시 저장으로 바뀐 배포 시각(Worker a279e5ff). 이 시각 뒤에 만들어진 행은 전부 다이제스트이므로 평문 일치를 허용하면
// D1 에서 읽은 다이제스트 값을 그대로 쿠키로 내도 로그인이 된다(2026-12-02 리뷰). 그래서 평문 일치는 그 이전 행에만 적용한다.
const SESSION_PLAIN_CUTOFF = "2026-12-02T13:56:24.388Z";
const sessionDigest = async (token) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(token)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

// 세션 쿠키 — v00.295.004 부터 API 가 api.bgnj.net 이라 사이트(bgnj.net)와 **같은 사이트**다.
// 그래서 SameSite=Lax 로 충분하고(2026-12-02 발견 6), 외부 사이트에서 시작된 요청에는 쿠키가 붙지 않는다.
// (옛 workers.dev 시절엔 cross-site 라 SameSite=None 이 필요했다 — 그 주소는 D3 에서 끈다.)
const setSessionCookie = (resp, token, ttl) => {
  const h = new Headers(resp.headers);
  h.append("Set-Cookie", `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${ttl}; HttpOnly; Secure; SameSite=Lax`);
  return new Response(resp.body, { status: resp.status, headers: h });
};

const clearSessionCookie = (resp) => {
  const h = new Headers(resp.headers);
  h.append("Set-Cookie", `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
  return new Response(resp.body, { status: resp.status, headers: h });
};

const readSessionToken = (req) => {
  const auth = req.headers.get("Authorization");
  if (auth && auth.startsWith("Bearer ")) return auth.slice(7).trim();
  const cookie = req.headers.get("Cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return m ? m[1] : null;
};

// 슈퍼 관리자 — 로그인/세션 조회 시 항상 is_admin=1 / grade_id='admin' 강제.
// 환경 변수 SUPER_ADMIN_EMAILS 에 콤마로 여러 개 지정 가능.
const isSuperAdminEmail = (email, env) => {
  const list = String(env.SUPER_ADMIN_EMAILS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes(String(email || "").trim().toLowerCase());
};

const ensureSuperAdmin = async (env, userId, email) => {
  if (!isSuperAdminEmail(email, env)) return false;
  await env.DB.prepare(
    "UPDATE users SET is_admin = 1, grade_id = 'admin' WHERE id = ? AND (is_admin <> 1 OR grade_id <> 'admin')"
  ).bind(userId).run();
  return true;
};

// v00.262.006 — 모듈 스코프 플래그. schema-v10 미적용 D1 에서 매 요청 catch 진입 +
// console.warn 폭주 + UPDATE 시도 실패 누적 방지. 1번 실패 후엔 폴백 SELECT 만 사용.
let __lastLoginColMissing = false;
const getCurrentUser = async (req, env) => {
  const token = readSessionToken(req);
  if (!token) return null;
  const digest = await sessionDigest(token);
  // v00.262 핫픽스 — last_login_at 은 schema-v10 신규 컬럼. 마이그레이션 전 D1 에서
  // 이 컬럼을 참조하면 SELECT 자체가 실패해 모든 인증 요청이 500 → 전체 outage.
  // try/catch 폴백 + 모듈 스코프 캐시로 1회 실패 후 fast-path 사용.
  let row;
  const SQL_WITH    = `SELECT u.id, u.email, u.name, u.is_admin, u.grade_id, u.profile_json, u.consents_json, u.created_at, u.last_login_at, s.expires_at, s.token AS session_key
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?1 OR (s.token = ?2 AND s.created_at < ?3)`;
  const SQL_WITHOUT = `SELECT u.id, u.email, u.name, u.is_admin, u.grade_id, u.profile_json, u.consents_json, u.created_at, s.expires_at, s.token AS session_key
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?1 OR (s.token = ?2 AND s.created_at < ?3)`;
  if (__lastLoginColMissing) {
    row = await env.DB.prepare(SQL_WITHOUT).bind(digest, token, SESSION_PLAIN_CUTOFF).first();
  } else {
    try {
      row = await env.DB.prepare(SQL_WITH).bind(digest, token, SESSION_PLAIN_CUTOFF).first();
    } catch (e) {
      __lastLoginColMissing = true;
      try { console.warn('[getCurrentUser] last_login_at column missing — falling back permanently this worker', e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
      row = await env.DB.prepare(SQL_WITHOUT).bind(digest, token, SESSION_PLAIN_CUTOFF).first();
    }
  }
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token = ?1 OR (token = ?2 AND created_at < ?3)").bind(digest, token, SESSION_PLAIN_CUTOFF).run();
    return null;
  }
  if (row.session_key === token) {
    // 옛 평문 세션 → 다이제스트로 승격(한 번만 일어난다).
    await env.DB.prepare("UPDATE sessions SET token = ? WHERE token = ?").bind(digest, token).run();
  }
  // 슈퍼 관리자 강제 동기화 — 매 세션 조회 시점에 권한 확정.
  let isAdmin = !!row.is_admin;
  let gradeId = row.grade_id;
  if (isSuperAdminEmail(row.email, env)) {
    if (!isAdmin || gradeId !== 'admin') {
      await ensureSuperAdmin(env, row.id, row.email);
      isAdmin = true;
      gradeId = 'admin';
    }
  }
  // v00.262.006 — 성능 회귀 패치. 이전 throttle 로직은 row.last_login_at === null 인
  // 기존 사용자에게 매 요청마다 UPDATE 발화 (페이지 로드 시 동시 5~10 API → UPDATE 폭주
  // → hot path 2x latency). last_login_at 은 handleAuthLogin 에서 갱신되므로 getCurrentUser
  // 의 추가 UPDATE 는 30일 세션 사용자의 stale 방지용일 뿐. fire-and-forget 으로 전환해
  // 메인 응답 latency 에 영향 0. 컬럼 부재 환경은 skip.
  if (!__lastLoginColMissing) {
    try {
      const cutoffMs = 24 * 60 * 60 * 1000;
      const lastMs = row.last_login_at ? Date.parse(row.last_login_at) : 0;
      if (!lastMs || (Date.now() - lastMs) > cutoffMs) {
        // await 없음 — 응답 차단 안 함. 실패해도 다음 요청에서 재시도.
        env.DB.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`)
          .bind(nowIso(), row.id).run()
          .catch((e) => { try { console.warn('[last_login_at update]', e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); } });
      }
    } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    isAdmin,
    gradeId,
    profile: safeJson(row.profile_json, null, "users.profile_json"),
    consents: safeJson(row.consents_json, null, "users.consents_json"),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
};

// v00.296.003 — '숨은 것까지 보기' 는 관리자만.
//   지금까지 includeAll / includeHidden 은 **권한 검사 없이** 받아들여졌다.
//   지금은 비공개 콘텐츠가 없어 실제로 샌 것은 없지만(실측), 구조가 열려 있었다.
//   성능 문제도 겹친다 — 이 옵션이 붙으면 _publicCacheable 이 false 라 CDN 캐시를 못 탄다.
//   그런데 부팅 코드가 모든 방문자에게 이 옵션을 붙이고 있었다(boot.jsx).
const wantsHidden = async (req, env, param) => {
  const url = new URL(req.url);
  if (url.searchParams.get(param) !== "1") return false;
  try { return !!(await getCurrentUser(req, env))?.isAdmin; }
  catch (e) { console.warn("[bgnj] 권한 확인 실패 — 공개분만 보여준다", e?.message || e); return false; }
};

const requireUser = async (req, env) => {
  const user = await getCurrentUser(req, env);
  if (!user) throw new HttpError(401, "로그인이 필요합니다.");
  return user;
};

const requireAdmin = async (req, env) => {
  const user = await requireUser(req, env);
  if (!user.isAdmin) throw new HttpError(403, "관리자 권한이 필요합니다.");
  return user;
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// === Admin createdAt 오버라이드 (v00.115) ==================================
// admin 이 게시글/칼럼을 작성할 때 표시 시간(created_at) 을 임의 값으로 지정 가능.
// 일반 사용자는 이 필드를 보내도 무시 (보안 — 시간 위조 방지).
// 형식: ISO 8601 (예: '2026-05-01T18:30:00+09:00' 또는 '2026-05-01T09:30:00Z').
const resolveCreatedAt = (user, body) => {
  if (!user?.isAdmin) return nowIso();
  const raw = String(body?.createdAt || '').trim();
  if (!raw) return nowIso();
  // ISO 8601 의 핵심 패턴 — date+time + (Z or ±HH:MM).
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(raw)) {
    throw new HttpError(400, 'createdAt 은 ISO 8601 형식이어야 합니다.');
  }
  const t = Date.parse(raw);
  if (isNaN(t)) throw new HttpError(400, '잘못된 날짜.');
  return raw;
};

// === Brute-force rate limiting (v00.113) ===================================
// /api/auth/login + /api/auth/signup 에 대해 email + IP 단위로 최근 15분 실패 5회 → 잠금.
// 스토리지: D1 login_attempts (schema-v4.sql).
// 운영: wrangler d1 execute banginoja-db --remote --file=workers/schema-v4.sql 1회 실행 필요.
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_FAILS = 5;
const RATE_GC_MS = 24 * 3600 * 1000;

const clientIp = (req) => {
  // Cloudflare 가 항상 CF-Connecting-IP 를 넣는다. X-Forwarded-For 는 클라이언트가 위조할 수 있어 읽지 않는다.
  // IPv6 는 /64 로 묶는다 — 한 사용자가 수천 개 주소를 공짜로 돌릴 수 있기 때문(2026-12-02 보안점검).
  const ip = (req.headers.get('CF-Connecting-IP') || '').trim();
  if (!ip.includes(':')) return ip;
  const full = ip.includes('::') ? (() => {
    const [head, tail] = ip.split('::');
    const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    return [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  })() : ip.split(':');
  return full.slice(0, 4).join(':') + '::/64';
};

const checkRateLimit = async (env, email, ip) => {
  // v00.116 은 슈퍼 관리자 / bootstrap 이메일을 throttle 에서 **면제**했다 → 최고 권한 계정만 무제한 추측 가능(2026-12-02 발견 2).
  // 지금은 그 이메일도 센다. 다만 이메일 조건을 빼고 **IP 단위로만** 세어, 원격 공격자가 이메일만으로 운영자를 잠그지 못하게 한다.
  const bootstrap = String(env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const ipOnly = isSuperAdminEmail(email, env) || (bootstrap && email === bootstrap);
  const where = ipOnly ? `ok = 0 AND attempted_at > ? AND ip = ?` : `ok = 0 AND attempted_at > ? AND (email = ? OR ip = ?)`;
  const binds = ipOnly ? [ip || '-'] : [email || '', ip || ''];
  // login_attempts 테이블 부재 시 (schema-v4 미적용) 통과 — graceful degradation.
  try {
    const since = Date.now() - RATE_WINDOW_MS;
    // bgnj-lint-ignore-next-line — 정원·중복 판정이 아니라 시도 횟수 문턱이다. 동시 요청이 같은 수를 봐도 한두 번 더 시도될 뿐 잠금은 다음 요청에서 걸린다.
    const row = await env.DB.prepare(`SELECT COUNT(*) AS c FROM login_attempts WHERE ${where}`).bind(since, ...binds).first();
    const fails = Number(row?.c || 0);
    if (fails >= RATE_MAX_FAILS) {
      // 가장 오래된 실패 시점 + window = 잠금 해제 시점.
      const oldest = await env.DB.prepare(`SELECT MIN(attempted_at) AS t FROM login_attempts WHERE ${where}`).bind(since, ...binds).first();
      const unlockAt = Number(oldest?.t || Date.now()) + RATE_WINDOW_MS;
      const remainSec = Math.max(60, Math.ceil((unlockAt - Date.now()) / 1000));
      throw new HttpError(429, `너무 많은 시도. ${Math.ceil(remainSec / 60)}분 뒤 다시 시도해 주세요.`);
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // 테이블 없음 / 일시 오류 → 통과 (보안 < 가용성).
    // v00.262.003 — J2 silent 였던 path. brute-force 보호가 silent 비활성화되는 사고
    // 감지 위해 WARN. 운영자가 logs 에서 빈번하면 D1 상태 확인 가능.
    try { console.warn('[checkRateLimit] degraded — brute-force guard skipped:', e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  }
};

const recordAttempt = async (env, email, ip, success) => {
  try {
    await env.DB.prepare(
      `INSERT INTO login_attempts (email, ip, ok, attempted_at) VALUES (?, ?, ?, ?)`
    ).bind(String(email || '').toLowerCase(), String(ip || ''), success ? 1 : 0, Date.now()).run();
    // GC — 24h 이전 행 삭제 (확률적 1/10 호출).
    if (Math.random() < 0.1) {
      await env.DB.prepare(
        `DELETE FROM login_attempts WHERE attempted_at < ?`
      ).bind(Date.now() - RATE_GC_MS).run();
    }
  } catch {
    // 테이블 없음 시 무시.
  }
};

// ──────── 핸들러 ──────────────────────────────────────────

const handleAuthSignup = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  const password = String(body.password || "");
  const ip = clientIp(req);
  // v00.113 — IP 단위 가입 spam 방어. login_attempts 공유 카운터로 합산.
  await checkRateLimit(env, email, ip);
  if (!isEmail(email)) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(400, "올바른 이메일을 입력해 주세요.");
  }
  if (name.length < 1) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(400, "이름을 입력해 주세요.");
  }
  if (password.length < 8) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(400, "비밀번호는 8자 이상이어야 합니다.");
  }

  const exists = await env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first();
  if (exists) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(409, "이미 가입된 이메일입니다.");
  }

  const { hash, salt } = await hashPassword(password);
  const id = randomId("u");
  // 부트스트랩 admin: 환경변수에 지정된 이메일이면 자동 관리자 권한 부여.
  // 추가 안전 장치: 시스템에 이미 admin이 한 명 이상 있으면 부트스트랩 비활성화 (탈취 방지).
  const bootstrapEmail = String(env.ADMIN_BOOTSTRAP_EMAIL || "").trim().toLowerCase();
  let isAdmin = 0;
  if (bootstrapEmail && email === bootstrapEmail) {
    // bgnj-lint-ignore-next-line count-then-insert
    //   사유: 여기서 세는 대상은 '정원' 이 아니라 '관리자가 이미 있는가' 다. 그리고 이 분기는
    //   ADMIN_BOOTSTRAP_EMAIL 이라는 **단 하나의 이메일**로 가입할 때만 탄다.
    //   같은 이메일 두 건은 UNIQUE 제약으로 하나만 성공하므로 경쟁이 성립하지 않는다.
    //   (이미 관리자가 등록돼 있어 이 부트스트랩 자체가 비활성 상태이기도 하다.)
    const adminCountRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE is_admin = 1").first();
    if (!adminCountRow || Number(adminCountRow.c || 0) === 0) {
      isAdmin = 1;
    }
  }
  // 슈퍼 관리자 이메일은 가입 시점부터 항상 admin (기존 admin 유무와 무관).
  if (isSuperAdminEmail(email, env)) {
    isAdmin = 1;
  }
  const gradeId = isAdmin ? "admin" : "member";
  // 프로필(생년월일/전화/주소/관심분야 등)도 가입 시점에 함께 저장.
  const profile = body.profile && typeof body.profile === 'object' ? body.profile : null;
  await env.DB.prepare(
    `INSERT INTO users (id, email, name, password_hash, password_salt, is_admin, grade_id, profile_json, consents_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, email, name, hash, salt, isAdmin, gradeId, profile ? JSON.stringify(profile) : null, JSON.stringify(body.consents || {}), nowIso()).run();
  await recordAttempt(env, email, ip, true);
  // v00.189 — signup audit log. 사용자 보고 '회원가입이든 모든 기록이 로그로 남게'.
  await auditWrite(env, email, "user.signup", `user:${id}`, { name, isAdmin: !!isAdmin, gradeId });

  const token = newSessionToken();
  const ttl = Number(env.SESSION_TTL_SECONDS || 2592000);
  await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).bind(await sessionDigest(token), id, Date.now() + ttl * 1000, nowIso()).run();

  return { token, ttl, user: { id, email, name, isAdmin: !!isAdmin, gradeId } };
};

const handleAuthLogin = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const ip = clientIp(req);
  // v00.113 — brute-force 방어. throttle 시 즉시 429.
  await checkRateLimit(env, email, ip);
  // v00.262.004 — F2 suspended 컬럼 없는 v1 스키마 환경에서도 로그인 가능하도록 폴백.
  let row;
  try {
    row = await env.DB.prepare(
      "SELECT id, email, name, password_hash, password_salt, is_admin, grade_id, suspended, suspended_reason FROM users WHERE email = ?"
    ).bind(email).first();
  } catch (e) {
    try { console.warn('[handleAuthLogin] suspended-cols fallback', e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
    row = await env.DB.prepare(
      "SELECT id, email, name, password_hash, password_salt, is_admin, grade_id FROM users WHERE email = ?"
    ).bind(email).first();
  }
  if (!row) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(401, "이메일 또는 비밀번호가 올바르지 않습니다.");
  }
  const ok = await verifyPassword(password, row.password_hash, row.password_salt);
  if (!ok) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(401, "이메일 또는 비밀번호가 올바르지 않습니다.");
  }
  if (row.suspended) {
    await recordAttempt(env, email, ip, false);
    throw new HttpError(403, `정지된 계정입니다.${row.suspended_reason ? ' 사유: ' + row.suspended_reason : ''}`);
  }
  await recordAttempt(env, email, ip, true);

  // 슈퍼 관리자 자동 승격
  let isAdmin = !!row.is_admin;
  let gradeId = row.grade_id;
  if (isSuperAdminEmail(row.email, env)) {
    await ensureSuperAdmin(env, row.id, row.email);
    isAdmin = true;
    gradeId = 'admin';
  }

  // 2026-12-02 D4 — TOTP 를 등록한 관리자는 비밀번호 뒤 6자리 코드가 더 필요하다. 세션은 코드 확인 뒤에 만든다.
  if (isAdmin) {
    const t = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(row.id).first().catch(() => null);
    const secret = String(t?.totp_secret || "");
    if (secret && !secret.startsWith("pending:")) {
      const pending = newSessionToken();
      await env.DB.prepare("INSERT INTO totp_pending (token, user_id, expires_at) VALUES (?, ?, ?)")
        .bind(await sessionDigest(pending), row.id, Date.now() + TOTP_PENDING_MS).run();
      return { totpRequired: true, pending };
    }
  }
  return finishLogin(env, row, isAdmin, gradeId);
};

const TOTP_PENDING_MS = 5 * 60 * 1000;
const TOTP_MAX_FAILS = 5;

// 세션 발급 — 비밀번호 로그인과 TOTP 2단계가 같이 쓴다.
const finishLogin = async (env, row, isAdmin, gradeId) => {
  const token = newSessionToken();
  const ttl = Number(env.SESSION_TTL_SECONDS || 2592000);
  await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).bind(await sessionDigest(token), row.id, Date.now() + ttl * 1000, nowIso()).run();
  // v00.261 — 로그인 성공 시 last_login_at 갱신. 관리자 회원 탭 노출용.
  // 처방침에 '접속 기록(마지막 접속일시)' 수집 명시 (data.js 기본 텍스트).
  // v00.262.006 — schema-v10 미적용 환경에서 매 로그인마다 UPDATE 실패 + catch 빈도 ↑.
  // 모듈 캐시(__lastLoginColMissing) 로 skip.
  if (!__lastLoginColMissing) {
    try {
      await env.DB.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`)
        .bind(nowIso(), row.id).run();
    } catch (e) {
      __lastLoginColMissing = true;
      try { console.warn('[handleAuthLogin] last_login_at column missing — disabling UPDATEs', e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
    }
  }

  return { token, ttl, user: { id: row.id, email: row.email, name: row.name, isAdmin, gradeId } };
};

// 2단계: pending(5분) + 6자리 코드. 같은 스텝은 한 번만(totp_last_step 을 원자적으로 올린다).
const handleAuthLoginTotp = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  const pending = String(body.pending || "");
  const code = String(body.code || "");
  if (!pending) throw new HttpError(400, "인증 정보가 없습니다. 다시 로그인해 주세요.");
  const pDigest = await sessionDigest(pending);
  const p = await env.DB.prepare("SELECT user_id, expires_at FROM totp_pending WHERE token = ?").bind(pDigest).first();
  if (!p || Number(p.expires_at) < Date.now()) {
    if (p) await env.DB.prepare("DELETE FROM totp_pending WHERE token = ?").bind(pDigest).run();
    throw new HttpError(401, "인증 시간이 지났습니다. 다시 로그인해 주세요.");
  }
  const row = await env.DB.prepare(
    "SELECT id, email, name, is_admin, grade_id, totp_secret, totp_last_step, suspended FROM users WHERE id = ?"
  ).bind(p.user_id).first();
  if (!row || row.suspended) throw new HttpError(403, "로그인할 수 없는 계정입니다.");
  const ip = clientIp(req);
  const failTotp = async (message) => {
    // 비밀번호가 새어 나간 상황이 TOTP 가 막아야 할 상황이다 — 횟수 제한이 없으면 몇 시간이면 뚫린다(2026-12-02 리뷰).
    await recordAttempt(env, row.email, ip, false); // 로그인 제한(15분 5회)에 합산
    const r = await env.DB.prepare("UPDATE totp_pending SET fails = fails + 1 WHERE token = ? RETURNING fails").bind(pDigest).first();
    if (Number(r?.fails || 0) >= TOTP_MAX_FAILS) {
      await env.DB.prepare("DELETE FROM totp_pending WHERE token = ?").bind(pDigest).run();
      throw new HttpError(401, "인증 코드를 5번 틀렸습니다. 다시 로그인해 주세요.");
    }
    throw new HttpError(401, message);
  };
  const step = await matchingTotpStep(String(row.totp_secret || ""), code, Math.floor(Date.now() / 1000));
  if (step === null) await failTotp("인증 코드가 올바르지 않습니다.");
  const claim = await env.DB.prepare(
    "UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)"
  ).bind(step, row.id, step).run();
  if (!(claim?.meta?.changes > 0)) await failTotp("이미 사용한 인증 코드입니다. 다음 코드를 입력해 주세요.");
  await env.DB.prepare("DELETE FROM totp_pending WHERE token = ? OR expires_at < ?").bind(pDigest, Date.now()).run();
  const isAdmin = !!row.is_admin || isSuperAdminEmail(row.email, env);
  const gradeId = isAdmin && isSuperAdminEmail(row.email, env) ? 'admin' : row.grade_id;
  return finishLogin(env, row, isAdmin, gradeId);
};

const verifyOwnPassword = async (env, userId, password) => {
  const row = await env.DB.prepare("SELECT password_hash, password_salt FROM users WHERE id = ?").bind(userId).first();
  if (!row || !(await verifyPassword(String(password || ""), row.password_hash, row.password_salt))) {
    throw new HttpError(401, "비밀번호가 일치하지 않습니다.");
  }
};

// 등록 1단계: 비밀번호 재확인 → 'pending:' 비밀 발급(아직 미활성). 2단계 confirm 에서 코드가 맞으면 활성.
const handleTotpSetup = async (req, env) => {
  const user = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  await verifyOwnPassword(env, user.id, body.password);
  const cur = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(user.id).first();
  const curSecret = String(cur?.totp_secret || "");
  if (curSecret && !curSecret.startsWith("pending:")) {
    // 켜진 상태에서 setup 을 허용하면 비밀번호만으로 코드 없이 TOTP 를 끌 수 있다(2026-12-02 리뷰). 먼저 해제(코드 필요)해야 한다.
    throw new HttpError(400, "2단계 인증이 이미 켜져 있습니다. 다시 등록하려면 먼저 끄세요(비밀번호 + 코드).");
  }
  const secret = newTotpSecret();
  await env.DB.prepare("UPDATE users SET totp_secret = ? WHERE id = ?").bind("pending:" + secret, user.id).run();
  return { secret, otpauth: otpauthUri(user.email, secret) };
};

const handleTotpConfirm = async (req, env) => {
  const user = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const row = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(user.id).first();
  const stored = String(row?.totp_secret || "");
  if (!stored.startsWith("pending:")) throw new HttpError(400, "먼저 등록을 시작해 주세요.");
  const secret = stored.slice("pending:".length);
  const step = await matchingTotpStep(secret, String(body.code || ""), Math.floor(Date.now() / 1000));
  if (step === null) throw new HttpError(401, "인증 코드가 올바르지 않습니다. 앱의 시간을 확인해 주세요.");
  await env.DB.prepare("UPDATE users SET totp_secret = ?, totp_last_step = ? WHERE id = ?").bind(secret, step, user.id).run();
  await auditWrite(env, user.email || user.id, "auth.totp_enabled", user.id, null, clientIp(req));
  return { ok: true };
};

const handleTotpDisable = async (req, env) => {
  const user = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  await verifyOwnPassword(env, user.id, body.password);
  const row = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(user.id).first();
  const stored = String(row?.totp_secret || "");
  if (stored && !stored.startsWith("pending:")) {
    const step = await matchingTotpStep(stored, String(body.code || ""), Math.floor(Date.now() / 1000));
    if (step === null) throw new HttpError(401, "인증 코드가 올바르지 않습니다.");
  }
  await env.DB.prepare("UPDATE users SET totp_secret = NULL, totp_last_step = NULL WHERE id = ?").bind(user.id).run();
  await auditWrite(env, user.email || user.id, "auth.totp_disabled", user.id, null, clientIp(req));
  return { ok: true };
};

const handleTotpStatus = async (req, env) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT totp_secret FROM users WHERE id = ?").bind(user.id).first().catch(() => null);
  const stored = String(row?.totp_secret || "");
  return { enabled: !!stored && !stored.startsWith("pending:"), pending: stored.startsWith("pending:") };
};

const handleAuthLogout = async (req, env) => {
  const token = readSessionToken(req);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?1 OR (token = ?2 AND created_at < ?3)").bind(await sessionDigest(token), token, SESSION_PLAIN_CUTOFF).run();
  return { ok: true };
};

const handleAuthMe = async (req, env) => {
  const user = await getCurrentUser(req, env);
  return { user };
};

const handlePostsList = async (req, env) => {
  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const q = (url.searchParams.get("q") || "").trim();
  // v00.201 — 본문 검색 옵션 (P1 #4). includeBody=1 이면 body LIKE 도 OR 결합.
  const includeBody = url.searchParams.get("includeBody") === "1";
  // v00.279 — 기본 50/캡 200 이면 클라가 limit 미지정 시 최신 50개만 와서 옛 글이 사라진 것처럼 보임.
  // 기본 1000 / 캡 2000 으로 상향 (목록 전량 로드 + 페이지네이션은 클라에서).
  const limit = Math.min(Number(url.searchParams.get("limit") || 1000), 2000);
  const args = [];
  let where = "1=1";
  if (category) { where += " AND category_id = ?"; args.push(category); }
  if (q) {
    if (includeBody) {
      where += " AND (title LIKE ? OR author LIKE ? OR body LIKE ?)";
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    } else {
      where += " AND (title LIKE ? OR author LIKE ?)";
      args.push(`%${q}%`, `%${q}%`);
    }
  }
  // v00.170 — body 컬럼 포함. 사용자 보고: '글 작성 후 본문 사라짐'. 클라이언트가 list 캐시에서 detail 을 읽어 본문이 빈 상태로 표시되던 버그.
  // v00.294.008 — images/attachments/tags 컬럼 동반 조회. 없으면 목록에서 📎 표시가 안 산다.
  // v00.305 — updated_at / edit_count 동반 조회. 관리자 목록이 '언제 몇 번 고쳤는지' 를
  //   보여주려면 목록에 실려야 한다. updated_at 은 칸이 있는데도 지금껏 안 보내고 있었다.
  // v00.306.002 — replies 는 저장된 카운터를 믿지 않고 **그 자리에서 센다.**
  //   댓글을 달 때 +1 은 하는데 지울 때 -1 이 없어서 실측으로 이미 어긋나 있었다
  //   (140번 글: 카운터 4 · 실제 2). 목록의 '댓글 n' 과 '댓글순' 정렬이 함께 틀어진다.
  //   세어서 보내면 어긋날 수가 없다 — idx_comments_post 가 있어 비용도 무시할 수준이다.
  // v00.306.007 — **본문(body)을 더 이상 읽지 않는다.**
  //   지금까지는 400자 발췌를 만들려고 글 110편의 본문 783KB 를 전부 읽고 나서 버렸다.
  //   저장해 둔 발췌(44KB)만 읽으면 **읽는 양이 95% 줄어든다** — 목록이 느렸던 진짜 이유다.
  //   ⚠ 본문 검색(includeBody=1)은 여전히 body 를 봐야 하므로 그때만 조건에 넣는다(옵션이다).
  const sql = `SELECT p.id, p.category_id, p.category, p.prefix, p.title, p.excerpt, p.author_id, p.author,
                      p.views, p.created_at, p.updated_at, p.edit_count,
                      p.images_json, p.attachments_json, p.tags_json,
                      (SELECT COUNT(*) FROM content_comments c WHERE c.target_type = 'post' AND c.target_id = CAST(p.id AS TEXT)) AS replies
               FROM posts p WHERE ${where} ORDER BY p.created_at DESC LIMIT ?`;
  const { results: rawResults } = await env.DB.prepare(sql).bind(...args, limit).all();
  // v00.296.002 — 목록 응답에서 본문을 빼고 발췌만 보낸다.
  //   실측: 목록 1,365KB 중 body 가 1,334KB — **전체의 98%** 였다. images 는 2KB 로 무시할 수준.
  //   목록 화면은 본문을 쓰지 않는다. 쓰는 곳은 검색(제목+본문 포함 필터) 하나뿐이라
  //   발췌 400자를 대신 보낸다. 상세로 들어가면 클라이언트가 /api/posts/{id} 로 전문을 받는다
  //   (BGNJ_COMMUNITY._hydratePostBody — v00.170 부터 있던 장치).
  //   D1 에서 읽는 양은 그대로지만 네트워크 전송이 1,365KB → 약 60KB 로 줄어든다.
  //   느린 것은 전송이었다.
  const results = (rawResults || []).map((row) => {
    const d = decoratePostRow(row);
    // 옛 글에 발췌가 비어 있을 수 있다(백필 이전에 쓰인 글). 그때만 빈 문자열로 둔다 —
    // 여기서 본문을 다시 읽어 오면 애써 줄인 것이 무의미해진다.
    return { ...d, excerpt: typeof d.excerpt === 'string' ? d.excerpt : '' };
  });
  // v00.141 — allow_read 가 명시 0 인 카테고리의 글은 비관리자에 숨김.
  let isAdmin = false;
  // v00.262.003 — C2 transient D1 에러로 admin 권한 silent 강등 사고 방지. 가시화.
  try { const me = await getCurrentUser(req, env); isAdmin = !!me?.isAdmin; } catch (e) { try { console.warn("[auth-soft]", e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); } }
  if (isAdmin) return { posts: results };
  const { results: blocked } = await env.DB.prepare(
    "SELECT id FROM categories_kv WHERE allow_read IS NOT NULL AND allow_read = 0"
  ).all().catch(() => ({ results: [] }));
  if (!blocked || !blocked.length) return { posts: results };
  const blockedSet = new Set(blocked.map((c) => c.id));
  return { posts: (results || []).filter((p) => !blockedSet.has(p.category_id)) };
};

// === v00.294.008 — 게시글 부속 데이터(첨부·이미지·태그) ==================
// posts 에 담을 칸이 없어 지금까지 전부 버려졌다. schema-v11 로 컬럼을 만들고
// 여기서 검증 → JSON 문자열로 저장한다.
//
// 첨부 한도는 클라이언트에도 있지만 그건 편의일 뿐이다. 요청은 조작될 수 있으므로
// 서버가 최종 판정한다. (개당이 아니라 **합계** 기준 — 사용자 규칙)
// === v00.296.005 — 글 크기 상한 · 도배 제한 · 저장 단계 방어 =============
//
// 내구 점검(2026-08-21)에서 셋 다 무방비인 것이 확인됐다.
//   · 5MB 짜리 글이 그대로 저장됐다(HTTP 201).
//   · 5회 연속 글쓰기가 전부 통과했다.
//   · <script> 가 든 본문이 그대로 저장됐다.
// 로그인만 하면 누구나 DB 를 부풀리거나 도배할 수 있는 상태였다.

const POST_TITLE_MAX = 200;
const POST_BODY_MAX = 200_000;    // 약 20만 자. 아주 긴 답사기도 넉넉히 들어간다.
const COMMENT_MAX = 5_000;

// 최근 N분에 M건까지. 사람의 글쓰기 속도로는 절대 안 걸리는 선으로 잡는다.
const WRITE_LIMITS = [
  { minutes: 1,   max: 3,  label: "1분" },
  { minutes: 60,  max: 20, label: "1시간" },
];

const assertLength = (value, max, label) => {
  const v = String(value || "");
  if (v.length > max) {
    throw new HttpError(413, `${label}이(가) 너무 깁니다 (${v.length.toLocaleString()}자 / 최대 ${max.toLocaleString()}자).`);
  }
  return v;
};

// 같은 사람이 짧은 시간에 몰아 쓰는 것을 막는다. 관리자는 제외 —
// 공지·자료를 연달아 올리는 것이 정상 업무다.
const assertWriteRate = async (env, user, table, column = "author_id") => {
  if (user?.isAdmin) return;
  for (const lim of WRITE_LIMITS) {
    const since = new Date(Date.now() - lim.minutes * 60_000).toISOString();
    try {
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS c FROM ${table} WHERE ${column} = ? AND created_at > ?`
      ).bind(user.id, since).first();
      if (Number(row?.c || 0) >= lim.max) {
        throw new HttpError(429, `${lim.label} 안에 ${lim.max}건까지 작성할 수 있습니다. 잠시 후 다시 시도해 주세요.`);
      }
    } catch (e) {
      if (e instanceof HttpError) throw e;
      // 세는 데 실패했다고 글쓰기를 막지는 않는다. 도배 방지가 서비스 중단보다 중요하진 않다.
      console.warn("[bgnj] 작성 빈도 확인 실패 — 통과시킨다", e?.message || e);
      return;
    }
  }
};

// 저장 단계 방어. 화면에 뿌릴 때 DOMPurify 가 막지만, 막는 곳이 한 겹뿐이면
// 그 한 겹이 뚫리는 날 그대로 실행된다. 여기서 한 겹 더 걷어낸다.
// ⚠ 이것이 주 방어선은 아니다 — 정규식으로 HTML 을 완전히 정화할 수는 없다.
//   주 방어선은 여전히 표시 단계의 DOMPurify(fail-closed)다.
const stripDangerousHtml = (html) => String(html || "")
  .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, "")
  .replace(/<\s*script[^>]*>/gi, "")
  .replace(/<\s*(object|embed|applet|base|form)[^>]*>/gi, "")
  .replace(/<\s*\/\s*(object|embed|applet|form)\s*>/gi, "")
  // on* 이벤트 속성 (onerror=, onclick= …)
  .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
  .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
  .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, "")
  // javascript: / vbscript: / data:text/html URL
  .replace(/(href|src|action)\s*=\s*("|')\s*(javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1="#"');

const POST_ATTACH_MAX_COUNT = 3;
const POST_ATTACH_MAX_TOTAL = 10 * 1024 * 1024; // 3개를 합쳐 10MB
const POST_IMAGE_MAX_COUNT = 10;
const POST_TAG_MAX_COUNT = 10;

// dataURI(base64) 는 받지 않는다. D1 row 를 통째로 비대하게 만들고 목록 조회까지
// 느려진다 — 파일은 R2 에 올리고 URL 만 저장하는 것이 이 프로젝트의 규칙이다.
const assertUploadedUrl = (url, label) => {
  const u = String(url || '');
  if (!u) throw new HttpError(400, `${label} 주소가 비어 있습니다.`);
  if (u.startsWith('data:')) {
    throw new HttpError(413, `${label} 은(는) 파일 업로드로만 첨부할 수 있습니다. (본문에 끼워 넣은 이미지 데이터는 저장하지 않습니다)`);
  }
  return u;
};

const normalizePostAttachments = (raw) => {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > POST_ATTACH_MAX_COUNT) {
    throw new HttpError(400, `첨부파일은 최대 ${POST_ATTACH_MAX_COUNT}개까지 가능합니다.`);
  }
  let total = 0;
  const out = list.map((a) => {
    const size = Number(a?.size || 0);
    total += size > 0 ? size : 0;
    return {
      name: String(a?.name || '첨부파일').slice(0, 200),
      type: String(a?.type || '').slice(0, 100),
      size: size > 0 ? size : 0,
      dataUrl: assertUploadedUrl(a?.dataUrl, `첨부파일 '${String(a?.name || '')}'`),
    };
  });
  if (total > POST_ATTACH_MAX_TOTAL) {
    throw new HttpError(413, `첨부파일은 전부 합쳐 ${(POST_ATTACH_MAX_TOTAL / 1024 / 1024).toFixed(0)}MB 이하여야 합니다.`);
  }
  return out;
};

const normalizePostImages = (raw) => {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > POST_IMAGE_MAX_COUNT) {
    throw new HttpError(400, `첨부 이미지는 최대 ${POST_IMAGE_MAX_COUNT}장까지 가능합니다.`);
  }
  return list.map((i) => ({
    name: String(i?.name || '').slice(0, 200),
    alt: String(i?.alt || i?.name || '').slice(0, 200),
    size: Number(i?.size || 0) || 0,
    // 클라이언트는 dataUrl 필드명을 쓰고, 렌더러는 src 도 읽는다 — 둘 다 받아준다.
    dataUrl: assertUploadedUrl(i?.dataUrl || i?.src, `첨부 이미지 '${String(i?.name || '')}'`),
  }));
};

const normalizePostTags = (raw) => {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((t) => String(t || '').trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, POST_TAG_MAX_COUNT);
};

// 저장된 JSON 컬럼 → 클라이언트가 쓰는 배열. NULL(마이그레이션 이전 글)은 빈 배열.
// 목록용 발췌 — HTML 태그를 걷어낸 본문 앞부분. 검색과 미리보기에 쓴다.
const postExcerpt = (html, limit = 400) => String(html || "")
  .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/\s+/g, " ").trim().slice(0, limit);

const decoratePostRow = (row) => {
  if (!row) return row;
  // 원본 *_json 컬럼은 응답에서 뺀다 — 파싱한 배열과 중복이라 목록 응답이 두 배가 된다.
  const { images_json, attachments_json, tags_json, ...rest } = row;
  return {
    ...rest,
    images: images_json ? safeJson(images_json, []) : [],
    attachments: attachments_json ? safeJson(attachments_json, []) : [],
    tags: tags_json ? safeJson(tags_json, []) : [],
  };
};

const handlePostsCreate = async (req, env) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const categoryId = String(body.categoryId || "free");
  // v00.296.005 — 길이 상한 · 도배 제한 · 저장 단계 방어. 셋 다 없던 것들이다.
  const title = assertLength(String(body.title || "").trim(), POST_TITLE_MAX, "제목");
  // 클라이언트는 본문을 HTML 문자열로 보낸다. 그런데 { html, text } 객체가 오면
  //   String() 이 "[object Object]" 를 만들어 **본문이 통째로 날아간 채 저장된다.**
  //   오류도 안 난다. 내구 점검에서 실제로 그렇게 저장되는 것을 확인했다. 여기서 막는다.
  const rawBody = (body && typeof body.body === "object" && body.body !== null)
    ? String(body.body.html ?? body.body.text ?? "")
    : String(body.body ?? "");
  const text = stripDangerousHtml(assertLength(rawBody, POST_BODY_MAX, "본문"));
  if (!title) throw new HttpError(400, "제목을 입력해 주세요.");
  await assertWriteRate(env, user, "posts", "author_id");
  // v00.146 — 공지 게시판은 어떠한 경우에도 관리자만 작성. allow_write 체크박스 / postMinLevel 설정과 무관.
  if (categoryId === 'notice' && !user.isAdmin) {
    throw new HttpError(403, "공지 게시판은 관리자만 작성할 수 있습니다.");
  }
  // v00.111 — 게시판 작성 권한 (등급 게이트). v00.141 — allow_write 마스터 스위치 추가.
  const cat = await env.DB.prepare(
    "SELECT * FROM categories_kv WHERE id = ?"
  ).bind(categoryId).first();
  // v00.141 — allow_write 가 명시 0 이면 차단 (NULL/undefined 는 legacy 호환 → 허용).
  if (!user.isAdmin && cat && cat.allow_write !== undefined && cat.allow_write !== null && Number(cat.allow_write) === 0) {
    throw new HttpError(403, "이 게시판은 현재 글쓰기가 비활성화되어 있습니다.");
  }
  const minLevel = Number(cat?.post_min_level || 0);
  if (!user.isAdmin && minLevel > 0) {
    const grade = await env.DB.prepare(
      "SELECT level FROM grades_kv WHERE id = ?"
    ).bind(user.gradeId || 'member').first();
    const userLevel = Number(grade?.level || 0);
    if (userLevel < minLevel) {
      throw new HttpError(403, `이 게시판은 레벨 ${minLevel} 이상만 작성할 수 있습니다. (현재 레벨 ${userLevel})`);
    }
  }
  const createdAt = resolveCreatedAt(user, body);
  // v00.294.008 — 첨부·이미지·태그를 정식 컬럼에 저장. 이전엔 받자마자 버렸다.
  const images = normalizePostImages(body.images);
  const attachments = normalizePostAttachments(body.attachments);
  const tags = normalizePostTags(body.tags);
  const r = await env.DB.prepare(
    `INSERT INTO posts (category_id, category, prefix, title, body, excerpt, author_id, author, created_at,
                        images_json, attachments_json, tags_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    categoryId, cat?.label || categoryId, body.prefix || null, title, text, postExcerpt(text),
    user.id, user.name, createdAt,
    JSON.stringify(images), JSON.stringify(attachments), JSON.stringify(tags),
  ).run();
  return { id: r.meta.last_row_id };
};

const handlePostGet = async (req, env, id) => {
  // v00.306.002 — replies 를 목록과 같은 방식(그 자리에서 세기)으로 맞춘다.
  //   한쪽만 고치면 목록의 '댓글 2' 와 상세의 '댓글 4' 가 서로 다른 말을 한다.
  const post = await env.DB.prepare(
    "SELECT p.*, (SELECT COUNT(*) FROM content_comments c WHERE c.target_type = 'post' AND c.target_id = CAST(p.id AS TEXT)) AS replies FROM posts p WHERE p.id = ?"
  ).bind(id).first();
  if (!post) throw new HttpError(404, "게시글을 찾을 수 없습니다.");
  // v00.141 — allow_read 가 명시 0 이면 비관리자 차단.
  let isAdmin = false;
  // v00.262.003 — C2 transient D1 에러로 admin 권한 silent 강등 사고 방지. 가시화.
  try { const me = await getCurrentUser(req, env); isAdmin = !!me?.isAdmin; } catch (e) { try { console.warn("[auth-soft]", e?.message || e); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); } }
  if (!isAdmin && post.category_id) {
    const cat = await env.DB.prepare("SELECT allow_read FROM categories_kv WHERE id = ?").bind(post.category_id).first();
    if (cat && cat.allow_read !== undefined && cat.allow_read !== null && Number(cat.allow_read) === 0) {
      throw new HttpError(403, "이 게시판은 현재 읽기가 비활성화되어 있습니다.");
    }
  }
  // v00.278 — 조회수 증가는 POST /api/posts/:id/view(세션 dedup) 전담. GET 상세의 중복 증가 제거(이중 카운트 방지).
  return { post: decoratePostRow(post) };
};

const handlePostPatch = async (req, env, id) => {
  const user = await requireUser(req, env);
  // v00.305 — title/body 도 함께 읽는다. 수정 횟수를 세려면 '정말 달라졌는지' 를 알아야 한다.
  const post = await env.DB.prepare("SELECT author_id, title, body FROM posts WHERE id = ?").bind(id).first();
  if (!post) throw new HttpError(404, "게시글을 찾을 수 없습니다.");
  if (post.author_id !== user.id && !user.isAdmin) throw new HttpError(403, "본인의 글만 수정할 수 있습니다.");
  const body = await req.json().catch(() => ({}));
  const fields = [];
  const args = [];
  for (const k of ["title", "body", "prefix", "category_id"]) {
    if (k in body) { fields.push(`${k} = ?`); args.push(body[k]); }
    // v00.306.007 — 본문이 바뀌면 발췌도 **같은 문장에서** 다시 만든다.
    //   따로 갱신하면 언젠가 한쪽만 바뀌어 목록과 본문이 다른 말을 하게 된다.
    if (k === "body" && k in body) { fields.push("excerpt = ?"); args.push(postExcerpt(String(body.body ?? ""))); }
  }
  // v00.306 — 게시판을 옮기면 **이름도 같이 옮긴다.**
  //   posts 는 게시판을 id(category_id)와 이름(category) 두 벌로 들고 있는데,
  //   지금까지 이동은 id 만 고쳤다. 그래서 DB 상으로는 옮겨졌는데 화면에 옛 게시판 이름이
  //   그대로 떠서 "이동이 안 된다" 는 보고가 나왔다(2026-08-24, #132·#136).
  //   화면 쪽도 id 로 이름을 찾도록 고쳤지만, 저장된 이름이 계속 거짓말을 하고 있으면
  //   CSV·감사로그·검색용 정적 페이지처럼 id 를 모르는 소비자가 또 속는다. 여기서 맞춘다.
  if ("category_id" in body && body.category_id) {
    const cat = await env.DB.prepare("SELECT label FROM categories_kv WHERE id = ?").bind(body.category_id).first();
    if (cat?.label) { fields.push("category = ?"); args.push(cat.label); }
  }
  // v00.305 — 글이 몇 번 고쳐졌는지.
  //   **제목이나 본문이 실제로 달라졌을 때만** 센다. 값이 같은데 보낸 경우는 세지 않는다
  //   (편집 화면을 열었다 그대로 저장하는 일이 흔하다).
  //   말머리·태그·분류 이동 같은 관리자 일괄 작업도 세지 않는다 — 운영 정리이지 글 수정이 아니다.
  const contentChanged =
    ("title" in body && String(body.title ?? "") !== String(post.title ?? "")) ||
    ("body"  in body && String(body.body  ?? "") !== String(post.body  ?? ""));
  if (contentChanged) fields.push("edit_count = COALESCE(edit_count, 0) + 1");
  // v00.294.008 — 수정 시에도 첨부·이미지·태그를 반영. 보내온 경우에만 건드린다
  // (안 보냈는데 빈 배열로 덮으면 기존 첨부가 사라진다).
  if ("images" in body)      { fields.push("images_json = ?");      args.push(JSON.stringify(normalizePostImages(body.images))); }
  if ("attachments" in body) { fields.push("attachments_json = ?"); args.push(JSON.stringify(normalizePostAttachments(body.attachments))); }
  if ("tags" in body)        { fields.push("tags_json = ?");        args.push(JSON.stringify(normalizePostTags(body.tags))); }
  // v00.115 — admin 만 created_at 수정 가능.
  if (user.isAdmin && body.createdAt) {
    fields.push("created_at = ?"); args.push(resolveCreatedAt(user, body));
  }
  if (!fields.length) return { ok: true };
  args.push(nowIso(), id);
  await env.DB.prepare(`UPDATE posts SET ${fields.join(", ")}, updated_at = ? WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

const handlePostDelete = async (req, env, id) => {
  const user = await requireUser(req, env);
  const post = await env.DB.prepare("SELECT author_id FROM posts WHERE id = ?").bind(id).first();
  if (!post) throw new HttpError(404, "게시글을 찾을 수 없습니다.");
  if (post.author_id !== user.id && !user.isAdmin) throw new HttpError(403, "본인의 글만 삭제할 수 있습니다.");
  await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id).run();
  // v00.306.004 — 댓글은 이제 FK 로 따라 지워지지 않는다(대상이 두 종류라 FK 를 못 건다).
  await deleteCommentsFor(env, 'post', id);
  return { ok: true };
};

// ── 댓글 ────────────────────────────────────────────────────────────
// v00.306.004 — 댓글이 붙는 대상을 '글 번호' 에서 '무엇의 무엇' 으로 넓혔다.
//   옛 comments 는 post_id INTEGER + posts FK 라 칼럼 아이디('col-xxxx')를 담을 수 없었다.
//   그래서 칼럼 댓글은 화면만 있고 서버로 가는 길이 아예 없었다(등록하면 그 자리에서 사라졌다).
//   새 content_comments 는 (target_type, target_id TEXT) 를 쓴다.
//
//   ⚠ FK 로 따라오던 ON DELETE CASCADE 가 사라진다. 대상이 두 종류라 한 테이블을 못 가리킨다.
//     → 글·칼럼을 지울 때 **여기서 명시적으로 지운다**. 빠뜨리면 주인 없는 댓글이 쌓인다.
const COMMENT_TARGETS = {
  post:   { table: 'posts',        idCol: 'id', catCol: 'category_id' },
  column: { table: 'user_columns', idCol: 'id', catCol: null },
};

const assertCommentTarget = (targetType) => {
  const t = COMMENT_TARGETS[String(targetType || '')];
  if (!t) throw new HttpError(400, "댓글을 달 수 없는 대상입니다.");
  return t;
};

// 대상이 실제로 있는지 + (글이면) 게시판 권한. 없는 대상에 댓글이 붙으면 영영 안 보인다.
const loadCommentTarget = async (env, targetType, targetId) => {
  const t = assertCommentTarget(targetType);
  const cols = t.catCol ? `${t.idCol} AS id, ${t.catCol} AS category_id` : `${t.idCol} AS id, NULL AS category_id`;
  const row = await env.DB.prepare(`SELECT ${cols} FROM ${t.table} WHERE ${t.idCol} = ?`).bind(targetId).first();
  if (!row) throw new HttpError(404, "대상을 찾을 수 없습니다.");
  return row;
};

// 게시판 댓글 권한 (allow_comment_read / allow_comment_write). 칼럼은 게시판이 없어 늘 통과.
const commentPermission = async (env, categoryId, col) => {
  if (!categoryId) return true;
  const cat = await env.DB.prepare(`SELECT ${col} FROM categories_kv WHERE id = ?`).bind(categoryId).first();
  if (!cat) return true;
  const v = cat[col];
  // 명시 0 만 막는다. NULL/undefined 는 legacy 호환 → 통과.
  return !(v !== undefined && v !== null && Number(v) === 0);
};

const countComments = async (env, targetType, targetId) => {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM content_comments WHERE target_type = ? AND target_id = ?"
  ).bind(String(targetType), String(targetId)).first();
  return Number(row?.n || 0);
};

// v00.307.000 — 댓글 공감. 목록에 붙일 { 댓글id → 공감수 } 와 '내가 누른 것' 을 모아 온다.
//   ⚠ 여기서 실패해도 **댓글 본문은 반드시 보여야 한다.** 공감은 부가 정보다.
//      comment_likes 표가 아직 없는 순간(마이그레이션 전 배포)에도 화면이 통째로 비지 않게 한다.
const loadCommentLikes = async (env, ids, userId) => {
  const counts = new Map();
  const mine = new Set();
  if (!ids.length) return { counts, mine };
  const ph = ids.map(() => "?").join(",");
  try {
    const { results } = await env.DB.prepare(
      `SELECT comment_id, COUNT(*) AS n FROM comment_likes WHERE comment_id IN (${ph}) GROUP BY comment_id`
    ).bind(...ids).all();
    (results || []).forEach((r) => counts.set(Number(r.comment_id), Number(r.n || 0)));
    if (userId) {
      const { results: m } = await env.DB.prepare(
        `SELECT comment_id FROM comment_likes WHERE user_id = ? AND comment_id IN (${ph})`
      ).bind(userId, ...ids).all();
      (m || []).forEach((r) => mine.add(Number(r.comment_id)));
    }
  } catch (e) {
    console.warn("[bgnj:comment-likes]", e?.message || e);
  }
  return { counts, mine };
};

const handleCommentsList = async (req, env, targetType, targetId) => {
  assertCommentTarget(targetType);
  let isAdmin = false;
  let meId = null;
  // v00.262.003 — transient D1 에러로 admin 이 조용히 강등되던 사고 방지. 가시화한다.
  try { const me = await getCurrentUser(req, env); isAdmin = !!me?.isAdmin; meId = me?.id || null; }
  catch (e) { try { console.warn("[auth-soft]", e?.message || e); } catch (e2) { console.warn("[bgnj:best-effort]", e2?.message || e2); } }
  if (!isAdmin && targetType === 'post') {
    const target = await env.DB.prepare("SELECT category_id FROM posts WHERE id = ?").bind(targetId).first();
    if (target?.category_id && !(await commentPermission(env, target.category_id, 'allow_comment_read'))) {
      return { comments: [], blocked: true };
    }
  }
  const { results } = await env.DB.prepare(
    `SELECT id, target_type, target_id, parent_id, body, author_id, author, created_at
     FROM content_comments WHERE target_type = ? AND target_id = ? ORDER BY created_at ASC`
  ).bind(String(targetType), String(targetId)).all();
  const rows = results || [];
  const { counts, mine } = await loadCommentLikes(env, rows.map((r) => Number(r.id)), meId);
  return {
    comments: rows.map((r) => ({
      ...r,
      like_count: counts.get(Number(r.id)) || 0,
      liked: mine.has(Number(r.id)) ? 1 : 0,
    })),
  };
};

const handleCommentsCreate = async (req, env, targetType, targetId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const text = assertLength(String(body.body || "").trim(), COMMENT_MAX, "댓글");
  if (!text) throw new HttpError(400, "내용을 입력해 주세요.");
  await assertWriteRate(env, user, "content_comments", "author_id");
  const target = await loadCommentTarget(env, targetType, targetId);
  if (!user.isAdmin && !(await commentPermission(env, target.category_id, 'allow_comment_write'))) {
    throw new HttpError(403, "이 게시판은 현재 댓글 작성이 비활성화되어 있습니다.");
  }
  // 답글이면 부모가 같은 대상의 댓글인지 확인한다 — 남의 글 댓글에 매달리면 어디에도 안 보인다.
  let parentId = null;
  if (body.parentId !== undefined && body.parentId !== null && String(body.parentId) !== '') {
    const parent = await env.DB.prepare(
      "SELECT id, author_id FROM content_comments WHERE id = ? AND target_type = ? AND target_id = ?"
    ).bind(body.parentId, String(targetType), String(targetId)).first();
    if (!parent) throw new HttpError(400, "답글을 달 댓글을 찾을 수 없습니다.");
    parentId = parent.id;
  }
  const r = await env.DB.prepare(
    `INSERT INTO content_comments (target_type, target_id, parent_id, body, author_id, author, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(String(targetType), String(targetId), parentId, text, user.id, user.name, nowIso()).run();
  // 알림 — 글/칼럼 작성자에게 (본인 댓글 제외).
  try {
    const t = COMMENT_TARGETS[targetType];
    const owner = await env.DB.prepare(
      `SELECT author_id, title FROM ${t.table} WHERE ${t.idCol} = ?`
    ).bind(targetId).first();
    if (owner?.author_id && owner.author_id !== user.id) {
      await insertNotification(env, {
        userId: owner.author_id, type: 'comment',
        message: targetType === 'column' ? '내 칼럼에 새 댓글이 달렸습니다.' : '내 글에 새 댓글이 달렸습니다.',
        fromName: user.name,
        postId: targetType === 'post' ? Number(targetId) : null,
        postTitle: owner.title,
      });
    }
    if (parentId) {
      const parent = await env.DB.prepare("SELECT author_id FROM content_comments WHERE id = ?").bind(parentId).first();
      if (parent?.author_id && parent.author_id !== user.id && parent.author_id !== owner?.author_id) {
        await insertNotification(env, {
          userId: parent.author_id, type: 'reply',
          message: '내 댓글에 답글이 달렸습니다.',
          fromName: user.name,
          postId: targetType === 'post' ? Number(targetId) : null,
          postTitle: owner?.title || '',
        });
      }
    }
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  return { id: r.meta.last_row_id, replies: await countComments(env, targetType, targetId) };
};

const handleCommentDelete = async (req, env, commentId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare(
    "SELECT id, target_type, target_id, author_id FROM content_comments WHERE id = ?"
  ).bind(commentId).first();
  if (!row) throw new HttpError(404, "댓글을 찾을 수 없습니다.");
  if (!user.isAdmin && row.author_id !== user.id) throw new HttpError(403, "본인 또는 관리자만 삭제할 수 있습니다.");
  // v00.307.000 — 공감을 **먼저** 지운다. 댓글이 사라진 뒤엔 어떤 답글이 딸려 있었는지 알 수 없다.
  try {
    await env.DB.prepare(
      "DELETE FROM comment_likes WHERE comment_id = ? OR comment_id IN (SELECT id FROM content_comments WHERE parent_id = ?)"
    ).bind(commentId, commentId).run();
  } catch (e) { console.warn("[bgnj:comment-like-cleanup]", e?.message || e); }
  // 답글이 매달려 있으면 함께 지운다(자기 참조 FK 의 CASCADE 를 못 믿는 환경 대비 명시).
  await env.DB.prepare("DELETE FROM content_comments WHERE id = ? OR parent_id = ?").bind(commentId, commentId).run();
  return { ok: true, replies: await countComments(env, row.target_type, row.target_id) };
};

// v00.307.000 — 댓글 공감 토글.
//   ⚠ 세고 나서 넣지 않는다. INSERT OR IGNORE 한 문장의 changes 로 판정한다 —
//     빠르게 두 번 누르면 두 요청이 같은 숫자를 보고 둘 다 '처음 누른 것' 이 된다.
//     (comment_id, user_id) 복합 PK 가 이 판정을 보장한다.
const handleCommentLike = async (req, env, commentId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare(
    "SELECT id, target_type, target_id FROM content_comments WHERE id = ?"
  ).bind(commentId).first();
  if (!row) throw new HttpError(404, "댓글을 찾을 수 없습니다.");
  // 댓글을 읽을 수 없는 게시판이면 공감도 누를 수 없다.
  if (!user.isAdmin && row.target_type === 'post') {
    const target = await env.DB.prepare("SELECT category_id FROM posts WHERE id = ?").bind(row.target_id).first();
    if (target?.category_id && !(await commentPermission(env, target.category_id, 'allow_comment_read'))) {
      throw new HttpError(403, "이 게시판의 댓글에는 공감할 수 없습니다.");
    }
  }
  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)"
  ).bind(row.id, user.id, nowIso()).run();
  const liked = Number(ins.meta?.changes || 0) > 0;
  if (!liked) {
    await env.DB.prepare("DELETE FROM comment_likes WHERE comment_id = ? AND user_id = ?")
      .bind(row.id, user.id).run();
  }
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM comment_likes WHERE comment_id = ?")
    .bind(row.id).first();
  return { liked, count: Number(c?.n || 0) };
};

// 대상이 사라지면 그 댓글도 사라져야 한다. FK CASCADE 를 못 쓰므로 부르는 쪽에서 지운다.
const deleteCommentsFor = async (env, targetType, targetId) => {
  try {
    // v00.307.000 — 공감이 먼저다. 댓글을 지운 뒤엔 대상을 찾을 방법이 없어 고아가 쌓인다.
    await env.DB.prepare(
      `DELETE FROM comment_likes WHERE comment_id IN
         (SELECT id FROM content_comments WHERE target_type = ? AND target_id = ?)`
    ).bind(String(targetType), String(targetId)).run();
  } catch (e) { console.warn("[bgnj:comment-like-cleanup]", e?.message || e); }
  try {
    await env.DB.prepare("DELETE FROM content_comments WHERE target_type = ? AND target_id = ?")
      .bind(String(targetType), String(targetId)).run();
  } catch (e) { console.warn("[bgnj:comment-cleanup]", e?.message || e); }
};

const handleBooksList = async (req, env) => {
  // v00.132 — admin 호출(쿠키 검증) 시 ?includeAll=1 으로 draft 포함 전체 반환.
  // 사용자 보고 '책 생성 실패: 서버 응답 없음' — admin 이 draft 새 책 만든 직후
  // public list endpoint 가 draft 를 빼고 반환 → 클라가 새 책 못 찾아 throw.
  const url = new URL(req.url);
  const includeAll = url.searchParams.get('includeAll') === '1';
  let allowAll = false;
  if (includeAll) {
    try {
      const me = await getCurrentUser(req, env);
      if (me?.isAdmin) allowAll = true;
    } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  }
  const sql = allowAll
    ? "SELECT * FROM books ORDER BY sort_order ASC, created_at DESC"
    : "SELECT * FROM books WHERE status = 'published' ORDER BY sort_order ASC, created_at DESC";
  const { results } = await env.DB.prepare(sql).all();
  return { books: results.map((b) => ({ ...b, chapters: safeJson(b.chapters_json, [], "books.chapters_json") })) };
};

const handleBookGet = async (req, env, id) => {
  const book = await env.DB.prepare("SELECT * FROM books WHERE id = ?").bind(id).first();
  if (!book) throw new HttpError(404, "책을 찾을 수 없습니다.");
  const { results: reviews } = await env.DB.prepare(
    "SELECT id, user_name, rating, text, created_at FROM book_reviews WHERE book_id = ? ORDER BY created_at DESC"
  ).bind(id).all();
  return { book: { ...book, chapters: safeJson(book.chapters_json, [], "books.chapters_json") }, reviews };
};

const handleBookCreate = async (req, env) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = body.id || randomId("book");
  await env.DB.prepare(
    `INSERT INTO books (id, slug, title, subtitle, author, publisher, pages, isbn, price_kr, price_en, description, intro, chapters_json, author_bio, cover_key, pdf_key, status, published_at, is_primary, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.slug || id, body.title || "제목 없음", body.subtitle || "",
    body.author || "뱅기노자", body.publisher || "", Number(body.pages || 0), body.isbn || "",
    Number(body.priceKR || 0), Number(body.priceEN || 0),
    body.description || "", body.intro || "",
    JSON.stringify(body.chapters || []), body.authorBio || "",
    body.coverKey || "", body.pdfKey || "",
    body.status || "published", body.publishedAt || nowIso().slice(0, 10),
    body.isPrimary ? 1 : 0, Number(body.sortOrder || 0), nowIso(),
  ).run();
  return { id };
};

const handleBookPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const fieldMap = {
    title: "title", subtitle: "subtitle", author: "author", publisher: "publisher",
    pages: "pages", isbn: "isbn", priceKR: "price_kr", priceEN: "price_en",
    description: "description", intro: "intro", authorBio: "author_bio",
    coverKey: "cover_key", pdfKey: "pdf_key", status: "status",
    publishedAt: "published_at", isPrimary: "is_primary", sortOrder: "sort_order",
  };
  const fields = [];
  const args = [];
  for (const [k, col] of Object.entries(fieldMap)) {
    if (k in body) { fields.push(`${col} = ?`); args.push(body[k]); }
  }
  if ("chapters" in body) { fields.push("chapters_json = ?"); args.push(JSON.stringify(body.chapters || [])); }
  if (!fields.length) return { ok: true };
  args.push(nowIso(), id);
  await env.DB.prepare(`UPDATE books SET ${fields.join(", ")}, updated_at = ? WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

const handleBookDelete = async (req, env, id) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM books WHERE id = ?").bind(id).run();
  return { ok: true };
};

// v00.109 — R2 업로드 보안 강화.
// ① 권한: 폴더별 분기. admin-only 폴더 (og/branding/auth/recommendations/...) vs 사용자 허용 폴더 (post-*/lecture-*/tour-*).
// ② 파일 타입: 확장자 화이트리스트 (executable / script 차단).
// ③ 크기 제한: 50MB hard cap (Workers 본체 메모리 한도 고려).
// ④ 폴더 sanitize: 영숫자 + - + / 만 허용 (path traversal 차단).
// 2026-12-02 보안점검 발견 3 — 클라이언트 file.type 을 믿고 R2 에 저장·서빙했다(.jpg 이름에 text/html → 저장형 XSS).
//   Content-Type 은 **확장자에서만** 정한다. 업로드 때 저장하고, GET 때도 옛 객체를 위해 다시 계산한다.
const EXT_CONTENT_TYPES = {
  // 이미지
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif',
  // 문서 / 첨부
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  hwp: 'application/x-hwp', hwpx: 'application/vnd.hancom.hwpx',
  // 미디어
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  // 압축
  zip: 'application/zip',
};
const ALLOWED_UPLOAD_EXTS = new Set(Object.keys(EXT_CONTENT_TYPES));
const contentTypeFor = (key) => EXT_CONTENT_TYPES[String(key).split('.').pop().toLowerCase()] || 'application/octet-stream';
const USER_ALLOWED_FOLDERS = new Set([
  'post-images', 'post-attachments',
  'lecture-covers', 'tour-covers',
]); // 일반 로그인 회원도 업로드 가능. 그 외 폴더는 admin only.
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50MB

const handleMediaUpload = async (req, env) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function") throw new HttpError(400, "파일을 첨부해 주세요.");
  // 폴더 sanitize — 알파벳/숫자/하이픈/언더스코어/슬래시만 허용. path traversal 차단.
  const folder = (form.get("folder") || "uploads").toString().replace(/[^a-z0-9_/-]/gi, "").slice(0, 64) || "uploads";
  // 권한 — 폴더별 분기.
  if (USER_ALLOWED_FOLDERS.has(folder)) {
    await requireUser(req, env);
  } else {
    await requireAdmin(req, env);
  }
  // 크기 제한.
  if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
    throw new HttpError(413, `파일이 너무 큽니다 (최대 ${(MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0)}MB).`);
  }
  // 확장자 화이트리스트.
  const fileName = String(file.name || '');
  const extRaw = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
  if (!ALLOWED_UPLOAD_EXTS.has(extRaw)) {
    throw new HttpError(400, `지원하지 않는 파일 형식입니다 (.${extRaw || '?'}).`);
  }
  const ext = extRaw;
  // SVG 는 스크립트를 품을 수 있다 → 관리자 폴더만. 서빙 때도 attachment + 자체 CSP 로 가둔다(handleMediaGet).
  if (ext === 'svg' && USER_ALLOWED_FOLDERS.has(folder)) {
    throw new HttpError(400, "SVG 는 관리자 폴더에만 올릴 수 있습니다. PNG·JPG 로 변환해 주세요.");
  }
  const key = `${folder}/${randomId()}.${ext}`;
  await env.MEDIA.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: contentTypeFor(key) },
  });
  const baseUrl = new URL(req.url).origin;
  return { key, url: `${baseUrl}/api/media/${key}` };
};

const handleMediaGet = async (req, env, key) => {
  const obj = await env.MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  // 저장된 메타가 아니라 확장자로 다시 정한다 — 2026-12-02 이전에 올라간 객체는 클라이언트가 준 타입이 들어 있다.
  const type = contentTypeFor(key);
  headers.set("Content-Type", type);
  headers.set("X-Content-Type-Options", "nosniff");
  // 래스터 이미지와 PDF 는 inline(책 본문 미리보기·관리자 PDF iframe 이 쓴다). 그 밖은 attachment, SVG 는 attachment + 자체 CSP.
  const inline = (type.startsWith("image/") && type !== "image/svg+xml") || type === "application/pdf";
  if (!inline) headers.set("Content-Disposition", "attachment");
  if (type === "image/svg+xml") headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
  headers.set("Cache-Control", "public, max-age=86400");
  headers.set("ETag", obj.httpEtag);
  return new Response(obj.body, { headers });
};

// ──────── Page-view 분석 (v00.148) ────────────────────────────────
// schema-v9.page_views — 익명 방문 측정 (referrer / route / session).
// 정책: ① 인증 불요 (익명) ② IP hash 만 저장 ③ 30일 retention ④ referrer host 만.

const PAGE_VIEWS_RETENTION_MS = 30 * 24 * 3600 * 1000;

// SHA-256 으로 IP 익명화 (개인정보 최소화).
const _hashIp = async (ip) => {
  if (!ip) return null;
  try {
    const buf = new TextEncoder().encode(ip + ':bgnj-salt');
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h)).slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
};

// referrer URL → host (개인정보 + URL 길이 줄임). bgnj.net 자체는 'self' 로.
const _refHost = (ref, currentOrigin) => {
  if (!ref) return null;
  try {
    const u = new URL(ref);
    if (currentOrigin && u.origin === currentOrigin) return 'self';
    return u.host;
  } catch { return null; }
};

const handlePageViewTrack = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  const route = String(body.route || 'unknown').slice(0, 80);
  const sessionId = String(body.sessionId || '').slice(0, 64) || null;
  const userId = String(body.userId || '').slice(0, 64) || null;
  const ua = (req.headers.get('user-agent') || '').slice(0, 200);
  const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '';
  const ipHash = await _hashIp(ip);
  const ref = _refHost(body.referrer || req.headers.get('referer') || '', new URL(req.url).origin);
  try {
    await env.DB.prepare(
      `INSERT INTO page_views (route, ts, session_id, user_id, referrer_host, user_agent, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(route, nowIso(), sessionId, userId, ref, ua, ipHash).run();
  } catch (err) {
    // schema-v9 미적용 환경 — silent fail (분석 누락이지 사용자 영향 없음).
    return { ok: false, note: 'schema-v9 not applied' };
  }
  // GC: 1/100 확률로 30일 이전 row 삭제.
  if (Math.random() < 0.01) {
    try {
      const cutoff = new Date(Date.now() - PAGE_VIEWS_RETENTION_MS).toISOString();
      await env.DB.prepare("DELETE FROM page_views WHERE ts < ?").bind(cutoff).run();
    } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  }
  return { ok: true };
};

const handleAnalyticsSummary = async (req, env) => {
  await requireAdmin(req, env);
  const dayMs = 86400 * 1000;
  const now = Date.now();
  const isoCutoff = (days) => new Date(now - days * dayMs).toISOString();
  // v00.173 — ?days param 으로 dailySeries 기간 가변. 1/7/14/30/90 모두 허용. 기본 14.
  // v00.176 — days=1 이면 hourlySeries (24시간 1시간 단위) 추가 응답.
  const url = new URL(req.url);
  const seriesDays = Math.max(1, Math.min(90, Number(url.searchParams.get('days') || 14)));
  // 일/주/월 page-view 수.
  let summary = { day: 0, week: 0, month: 0, dayUnique: 0, weekUnique: 0, monthUnique: 0, dailySeries: [], hourlySeries: [], seriesDays, referrers: [], topRoutes: [] };
  try {
    const day1 = await env.DB.prepare("SELECT COUNT(*) AS c, COUNT(DISTINCT session_id) AS u FROM page_views WHERE ts >= ?").bind(isoCutoff(1)).first();
    const day7 = await env.DB.prepare("SELECT COUNT(*) AS c, COUNT(DISTINCT session_id) AS u FROM page_views WHERE ts >= ?").bind(isoCutoff(7)).first();
    const day30 = await env.DB.prepare("SELECT COUNT(*) AS c, COUNT(DISTINCT session_id) AS u FROM page_views WHERE ts >= ?").bind(isoCutoff(30)).first();
    summary.day = Number(day1?.c || 0); summary.dayUnique = Number(day1?.u || 0);
    summary.week = Number(day7?.c || 0); summary.weekUnique = Number(day7?.u || 0);
    summary.month = Number(day30?.c || 0); summary.monthUnique = Number(day30?.u || 0);
    // v00.173 — seriesDays 길이의 일별 시리즈.
    const series = await env.DB.prepare(
      "SELECT substr(ts, 1, 10) AS day, COUNT(*) AS views, COUNT(DISTINCT session_id) AS uniq FROM page_views WHERE ts >= ? GROUP BY day ORDER BY day ASC"
    ).bind(isoCutoff(seriesDays)).all();
    summary.dailySeries = (series.results || []).map((r) => ({ day: r.day, views: Number(r.views), uniq: Number(r.uniq) }));
    // v00.176 — days=1 이면 hourlySeries 도 함께 (최근 24시간 1시간 단위).
    if (seriesDays === 1) {
      const hourly = await env.DB.prepare(
        "SELECT substr(ts, 1, 13) AS hour, COUNT(*) AS views, COUNT(DISTINCT session_id) AS uniq FROM page_views WHERE ts >= ? GROUP BY hour ORDER BY hour ASC"
      ).bind(new Date(now - 24 * 3600 * 1000).toISOString()).all();
      summary.hourlySeries = (hourly.results || []).map((r) => ({ hour: r.hour, views: Number(r.views), uniq: Number(r.uniq) }));
    }
    // v00.179 — refDays / routeDays 별도 코호트. 미지정 시 30/7 기본.
    const refDays = Math.max(1, Math.min(90, Number(url.searchParams.get('refDays') || 30)));
    const routeDays = Math.max(1, Math.min(90, Number(url.searchParams.get('routeDays') || 7)));
    summary.refDays = refDays;
    summary.routeDays = routeDays;
    // referrer 분포.
    const refs = await env.DB.prepare(
      "SELECT COALESCE(referrer_host, '직접 방문') AS host, COUNT(*) AS c FROM page_views WHERE ts >= ? GROUP BY host ORDER BY c DESC LIMIT 10"
    ).bind(isoCutoff(refDays)).all();
    summary.referrers = (refs.results || []).map((r) => ({ host: r.host, count: Number(r.c) }));
    // top routes.
    const routes = await env.DB.prepare(
      "SELECT route, COUNT(*) AS c FROM page_views WHERE ts >= ? GROUP BY route ORDER BY c DESC LIMIT 10"
    ).bind(isoCutoff(routeDays)).all();
    summary.topRoutes = (routes.results || []).map((r) => ({ route: r.route, count: Number(r.c) }));
    // v00.174 — flowPairs: 사용자 여정 Sankey 차트용 referrer→route 쌍 집계 (seriesDays 기간).
    const pairs = await env.DB.prepare(
      "SELECT COALESCE(referrer_host, '직접 방문') AS host, route, COUNT(*) AS c FROM page_views WHERE ts >= ? GROUP BY host, route ORDER BY c DESC LIMIT 200"
    ).bind(isoCutoff(seriesDays)).all();
    summary.flowPairs = (pairs.results || []).map((p) => ({ referrer: p.host, route: p.route, count: Number(p.c) }));
    // v00.308.000 — 사용자 여정 4단계 깔때기.
    //   ⚠ 네 단계를 **포함 관계로** 짰다. 뒤 단계는 반드시 앞 단계의 부분집합이다.
    //     그러지 않으면 3단계가 2단계보다 커지는 순간이 생겨(광장에 바로 착지한 한 쪽짜리 방문)
    //     '깔때기' 라는 말이 거짓이 된다.
    //   단계: 방문(세션 전부) → 콘텐츠 열람 → 그중 2쪽 이상 → 그중 로그인.
    const CONTENT_ROUTES = "('community','column','tour','lectures','book','sleep','eat')";
    const funnelRow = await env.DB.prepare(
      `WITH s AS (
         SELECT session_id,
                COUNT(*) AS views,
                MAX(CASE WHEN route IN ${CONTENT_ROUTES} THEN 1 ELSE 0 END) AS content,
                MAX(CASE WHEN user_id IS NOT NULL AND user_id <> '' THEN 1 ELSE 0 END) AS logged
         FROM page_views
         WHERE ts >= ? AND session_id IS NOT NULL AND session_id <> ''
         GROUP BY session_id
       )
       SELECT COUNT(*) AS visits,
              SUM(CASE WHEN content = 1 THEN 1 ELSE 0 END) AS reached,
              SUM(CASE WHEN content = 1 AND views >= 2 THEN 1 ELSE 0 END) AS browsed,
              SUM(CASE WHEN content = 1 AND views >= 2 AND logged = 1 THEN 1 ELSE 0 END) AS logged
       FROM s`
    ).bind(isoCutoff(seriesDays)).first();
    summary.funnel = {
      days: seriesDays,
      visits: Number(funnelRow?.visits || 0),
      reached: Number(funnelRow?.reached || 0),
      browsed: Number(funnelRow?.browsed || 0),
      logged: Number(funnelRow?.logged || 0),
    };
    // v00.309.000 — 실제 이동 경로 상위 N개.
    //   ⚠ 옛 Sankey(flowPairs)는 '유입 → 도착' 두 칸을 200쌍이나 겹쳐 그려 **뭉쳐서 안 읽혔다.**
    //     쌍(pair)은 순서를 모른다 — 같은 세션이 홈→광장→홈 으로 움직여도 따로따로 세어졌다.
    //   여기서는 **세션 하나를 한 줄로** 편다: 유입 채널 → 첫 화면 → 다음 → 그다음.
    //   유입 채널은 **첫 페이지의 referrer 만** 본다. 세션 전체에서 고르면 내부 이동(bgnj.net)이 섞인다.
    const journeys = await env.DB.prepare(
      `WITH o AS (
         SELECT session_id, route, referrer_host AS rh,
                ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY ts, id) AS rn,
                COUNT(*)     OVER (PARTITION BY session_id) AS n
         FROM page_views
         WHERE ts >= ? AND session_id IS NOT NULL AND session_id <> ''
       ),
       p AS (
         SELECT session_id, MAX(n) AS n,
                MAX(CASE WHEN rn = 1 THEN
                  CASE WHEN rh IS NULL OR rh = '' OR rh = 'self' OR rh LIKE '%bgnj.net'
                       THEN '직접 방문' ELSE rh END
                END) AS src,
                MAX(CASE WHEN rn = 1 THEN route END) AS p1,
                MAX(CASE WHEN rn = 2 THEN route END) AS p2,
                MAX(CASE WHEN rn = 3 THEN route END) AS p3
         FROM o GROUP BY session_id
       )
       SELECT src, p1, p2, p3, CASE WHEN n > 3 THEN 1 ELSE 0 END AS more, COUNT(*) AS c
       FROM p GROUP BY src, p1, p2, p3, more ORDER BY c DESC LIMIT 15`
    ).bind(isoCutoff(seriesDays)).all();
    summary.journeys = (journeys.results || []).map((r) => ({
      source: r.src || '직접 방문',
      steps: [r.p1, r.p2, r.p3].filter(Boolean),
      more: Number(r.more) === 1,
      count: Number(r.c || 0),
    }));
    // v00.194 — 사용자 요청 '대시보드에 접속 시간에 따른 히트맵'.
    // 24h × 7요일 그리드. ts 는 UTC ISO 이지만 KST(+9) 기준으로 보여주기 위해 +9h 시프트 후 strftime.
    // SQLite: strftime('%w', datetime(ts, '+9 hours')) 으로 KST 요일 (0=일~6=토), '%H' 로 KST 시간(00~23).
    const heatmapDays = Math.max(7, Math.min(90, Number(url.searchParams.get('heatmapDays') || 30)));
    const heatmap = await env.DB.prepare(
      "SELECT CAST(strftime('%w', datetime(ts, '+9 hours')) AS INTEGER) AS dow, CAST(strftime('%H', datetime(ts, '+9 hours')) AS INTEGER) AS hour, COUNT(*) AS views, COUNT(DISTINCT session_id) AS uniq FROM page_views WHERE ts >= ? GROUP BY dow, hour"
    ).bind(isoCutoff(heatmapDays)).all();
    summary.heatmap = (heatmap.results || []).map((r) => ({
      dow: Number(r.dow), hour: Number(r.hour),
      views: Number(r.views), uniq: Number(r.uniq),
    }));
    summary.heatmapDays = heatmapDays;
  } catch (err) {
    return { ...summary, error: 'schema-v9 not applied or query failed', detail: err?.message || '' };
  }
  return summary;
};

// === 사용자 여정 (v00.148) — 한 회원의 가입/게시글/댓글/신청/주문/로그인 통합 타임라인.
const handleUserJourney = async (req, env, userId) => {
  await requireAdmin(req, env);
  const events = [];
  const safe = async (sql, args = []) => {
    try { const r = await env.DB.prepare(sql).bind(...args).all(); return r.results || []; }
    catch { return []; }
  };
  // 가입.
  const userRow = await env.DB.prepare("SELECT id, email, name, created_at, grade_id, is_admin FROM users WHERE id = ?").bind(userId).first();
  if (!userRow) throw new HttpError(404, "회원을 찾을 수 없습니다.");
  events.push({ kind: 'signup', ts: userRow.created_at, label: '회원 가입', detail: `${userRow.email} · ${userRow.grade_id || 'member'} 등급` });
  // 게시글.
  const posts = await safe("SELECT id, title, category, created_at FROM posts WHERE author_id = ? ORDER BY created_at DESC LIMIT 100", [userId]);
  posts.forEach((p) => events.push({ kind: 'post', ts: p.created_at, label: '게시글 작성', detail: `[${p.category}] ${p.title}`, target: `post:${p.id}` }));
  // 댓글.
  const comments = await safe("SELECT id, target_type, target_id, body, created_at FROM content_comments WHERE author_id = ? ORDER BY created_at DESC LIMIT 200", [userId]);
  comments.forEach((c) => events.push({ kind: 'comment', ts: c.created_at, label: '댓글 작성', detail: String(c.body || '').slice(0, 60), target: `${c.target_type}:${c.target_id}` }));
  // 강연 신청.
  const lectureRegs = await safe(
    "SELECT lr.id, lr.lecture_id, lr.status, lr.created_at, l.title FROM lecture_registrations lr LEFT JOIN lectures l ON l.id = lr.lecture_id WHERE lr.user_id = ? ORDER BY lr.created_at DESC LIMIT 100", [userId]);
  lectureRegs.forEach((r) => events.push({ kind: 'lecture_register', ts: r.created_at, label: '강연 신청', detail: `${r.title || '(제목 없음)'} · ${r.status}`, target: `lecture:${r.lecture_id}` }));
  // 투어 예약.
  const tourRes = await safe(
    "SELECT tr.id, tr.tour_id, tr.status, tr.created_at, t.title FROM tour_reservations tr LEFT JOIN tours t ON t.id = tr.tour_id WHERE tr.user_id = ? ORDER BY tr.created_at DESC LIMIT 100", [userId]);
  tourRes.forEach((r) => events.push({ kind: 'tour_reserve', ts: r.created_at, label: '투어 예약', detail: `${r.title || '(제목 없음)'} · ${r.status}`, target: `tour:${r.tour_id}` }));
  // 책 주문.
  const orders = await safe(
    "SELECT id, book_id, status, qty, total, created_at FROM book_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", [userId]);
  orders.forEach((o) => events.push({ kind: 'book_order', ts: o.created_at, label: '책 주문', detail: `수량 ${o.qty} · ${Number(o.total).toLocaleString()}원 · ${o.status}`, target: `order:${o.id}` }));
  // 정렬: 최근 위.
  events.sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0));
  return { user: userRow, events };
};

// ──────── 감사 로그 ───────────────────────────────────────

// v00.120 — audit_log GC: 30일 이상 된 row 1/20 확률로 일괄 삭제. unbounded growth 방지.
const AUDIT_LOG_RETENTION_MS = 30 * 24 * 3600 * 1000;
const auditWrite = async (env, actor, action, target, details, ip) => {
  try {
    await env.DB.prepare(
      "INSERT INTO audit_log (actor, action, target, details_json, ip) VALUES (?, ?, ?, ?, ?)"
    ).bind(actor || null, action, target || null, details ? JSON.stringify(details) : null, ip || null).run();
    if (Math.random() < 0.05) {
      // ts 컬럼이 ISO 문자열 또는 epoch ms — 둘 다 호환되도록 datetime() 비교.
      try {
        const cutoff = new Date(Date.now() - AUDIT_LOG_RETENTION_MS).toISOString();
        await env.DB.prepare("DELETE FROM audit_log WHERE ts < ?").bind(cutoff).run();
      } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
    }
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
};

// ──────── 관리자: 회원 ─────────────────────────────────────

const handleAdminUsersList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim();
  const args = [];
  let where = "1=1";
  if (q) { where += " AND (email LIKE ? OR name LIKE ?)"; args.push(`%${q}%`, `%${q}%`); }
  // v00.261 — last_login_at 포함. schema-v10 미적용 환경에선 catch 로 폴백 (admin
   // 회원 탭에서 컬럼이 비어 보일 뿐 에러 X).
  const { results } = await env.DB.prepare(
    `SELECT id, email, name, is_admin, grade_id, suspended, suspended_reason, profile_json, consents_json, created_at, last_login_at FROM users WHERE ${where} ORDER BY created_at DESC LIMIT 500`
  ).bind(...args).all().catch(async () => {
    return await env.DB.prepare(
      `SELECT id, email, name, is_admin, grade_id, suspended, suspended_reason, profile_json, consents_json, created_at FROM users WHERE ${where} ORDER BY created_at DESC LIMIT 500`
    ).bind(...args).all().catch(async () => {
      // suspended 컬럼이 없을 수도(v1 스키마) — 조용히 폴백
      return await env.DB.prepare(
        `SELECT id, email, name, is_admin, grade_id, created_at FROM users WHERE ${where} ORDER BY created_at DESC LIMIT 500`
      ).bind(...args).all();
    });
  });
  return { users: results };
};

const handleAdminUserPatch = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const fields = [];
  const args = [];
  const action = [];
  if ("isAdmin" in body) { fields.push("is_admin = ?"); args.push(body.isAdmin ? 1 : 0); action.push(body.isAdmin ? "promote_admin" : "demote_admin"); }
  if ("gradeId" in body) { fields.push("grade_id = ?"); args.push(body.gradeId); action.push(`grade=${body.gradeId}`); }
  if ("suspended" in body) {
    fields.push("suspended = ?"); args.push(body.suspended ? 1 : 0);
    if (body.suspended) {
      fields.push("suspended_reason = ?"); args.push(body.suspendedReason || "");
      fields.push("suspended_at = ?"); args.push(nowIso());
      // 정지된 사용자의 기존 세션은 무효화.
      await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
    } else {
      fields.push("suspended_reason = ?"); args.push(null);
    }
    action.push(body.suspended ? "suspend" : "unsuspend");
  }
  if ("name" in body && typeof body.name === "string") { fields.push("name = ?"); args.push(body.name.trim()); }
  if (!fields.length) return { ok: true };
  // v00.314 — 등급이 실제로 바뀔 때만 알린다. 바꾸기 **전에** 읽어야 이전 값을 안다.
  //   왜 여기냐: 화면 쪽 addNotification 은 v00.30x 부터 아무 일도 안 하는 no-op 이었다.
  //   그래서 등급이 오르내려도 회원은 아무 말도 못 들었다 — 버전 기록은 '알림 발송' 이라 적혀 있었다.
  //   알림은 그 일이 일어난 자리(서버)에서 만든다. 화면은 만들 수 없다.
  const beforeGrade = "gradeId" in body
    ? (await env.DB.prepare("SELECT grade_id FROM users WHERE id = ?").bind(id).first())?.grade_id
    : null;
  args.push(id);
  await env.DB.prepare(`UPDATE users SET ${fields.join(", ")} WHERE id = ?`).bind(...args).run();
  if (("isAdmin" in body && !body.isAdmin) || ("suspended" in body && body.suspended)) await revokeOtherSessions(env, id);
  if ("gradeId" in body && body.gradeId && body.gradeId !== beforeGrade) {
    // ⚠ grades_kv 는 label/level/color 를 **정식 컬럼**으로 갖는다(data_json 이 아니다).
    //   이름을 잘못 짚으면 'no such column' 으로 등급 변경 자체가 500 이 된다.
    const label = (await env.DB.prepare("SELECT label FROM grades_kv WHERE id = ?").bind(body.gradeId).first())?.label
      || body.gradeId;
    await insertNotification(env, {
      userId: id, type: "grade_changed", fromName: "운영자",
      postTitle: "회원 등급 변경",
      message: `회원 등급이 ${label}(으)로 변경되었습니다.`,
    });
  }
  await auditWrite(env, admin.email, "admin.user_update", `user:${id}`, { changes: body });
  return { ok: true };
};

const handleAdminUserDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  if (id === admin.id) throw new HttpError(400, "본인 계정은 삭제할 수 없습니다.");
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id).run();
  await auditWrite(env, admin.email, "admin.user_delete", `user:${id}`);
  return { ok: true };
};

// 회원 metrics (v00.062) — D1 정확 계산. 클라이언트 BGNJ_GRADE_PROMO.metrics 가 prefer.
// 모든 카운트가 한 번의 round-trip 으로. 빈 결과는 0.
const handleAdminUserMetrics = async (req, env, userId) => {
  await requireAdmin(req, env);
  if (!userId) throw new HttpError(400, "userId required");
  // 사용자 자신의 글/댓글 수
  const postsRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM posts WHERE author_id = ?").bind(userId).first();
  const commentsRow = await env.DB.prepare("SELECT COUNT(*) AS c FROM content_comments WHERE author_id = ?").bind(userId).first();
  // 받은 좋아요 — 본인 글에 들어온 post_likes 합 + 본인 칼럼의 likes_json 길이 합
  const likesPostsRow = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM post_likes WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)"
  ).bind(userId).first();
  let likesColumns = 0;
  try {
    const { results } = await env.DB.prepare("SELECT likes_json FROM user_columns WHERE author_id = ?").bind(userId).all();
    for (const r of (results || [])) {
      const arr = safeJson(r.likes_json, [], "user_columns.likes_json");
      if (Array.isArray(arr)) likesColumns += arr.length;
    }
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); } // user_columns 에 author_id 컬럼이 없을 수 있음 — 폴백 0
  // 본인 글에 들어온 신고 수
  const reportsRow = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM reports WHERE post_id IN (SELECT id FROM posts WHERE author_id = ?)"
  ).bind(userId).first();
  // 가입 경과 일수 — users.created_at 기준
  const userRow = await env.DB.prepare("SELECT created_at FROM users WHERE id = ?").bind(userId).first();
  let daysSinceSignup = 0;
  if (userRow?.created_at) {
    const ms = Date.now() - new Date(userRow.created_at).getTime();
    daysSinceSignup = Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
  }
  // v00.136 — 투어/강연 실 참여 횟수 (attended=1 만 카운트, 노쇼/미정 제외).
  let toursAttended = 0, lecturesAttended = 0;
  try {
    const r = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM tour_reservations WHERE user_id = ? AND attended = 1"
    ).bind(userId).first();
    toursAttended = Number(r?.c || 0);
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  try {
    const r = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM lecture_registrations WHERE user_id = ? AND attended = 1"
    ).bind(userId).first();
    lecturesAttended = Number(r?.c || 0);
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  return {
    userId,
    posts: Number(postsRow?.c || 0),
    comments: Number(commentsRow?.c || 0),
    likesReceived: Number(likesPostsRow?.c || 0) + likesColumns,
    reportCount: Number(reportsRow?.c || 0),
    daysSinceSignup,
    toursAttended,
    lecturesAttended,
    computedAt: nowIso(),
  };
};

const handleAdminAuditList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get("limit") || 200), 1000);
  const { results } = await env.DB.prepare(
    "SELECT id, ts, actor, action, target, details_json, ip FROM audit_log ORDER BY ts DESC LIMIT ?"
  ).bind(limit).all();
  return {
    log: results.map((e) => ({ ...e, details: safeJson(e.details_json, null, "audit_log.details_json") })),
  };
};

// ──────── 강연 ────────────────────────────────────────────

const lectureRow = (l) => l && ({
  id: l.id, title: l.title, topic: l.topic, venue: l.venue, host: l.host,
  next: l.next, startsAt: l.starts_at, durationMinutes: l.duration_minutes,
  capacity: l.capacity, price: l.price, note: l.note, hidden: !!l.hidden,
  createdAt: l.created_at, updatedAt: l.updated_at,
});

const handleLecturesList = async (req, env) => {
  const url = new URL(req.url);
  const includeHidden = await wantsHidden(req, env, "includeHidden");
  const where = includeHidden ? "1=1" : "hidden = 0";
  const { results } = await env.DB.prepare(`SELECT * FROM lectures WHERE ${where} ORDER BY starts_at ASC`).all();
  return { lectures: results.map(lectureRow) };
};

const handleLectureGet = async (req, env, id) => {
  const l = await env.DB.prepare("SELECT * FROM lectures WHERE id = ?").bind(id).first();
  if (!l) throw new HttpError(404, "강연을 찾을 수 없습니다.");
  const { results: regs } = await env.DB.prepare(
    "SELECT id, user_id, user_name, status, attended, created_at FROM lecture_registrations WHERE lecture_id = ? ORDER BY created_at ASC"
  ).bind(id).all();
  return { lecture: lectureRow(l), registrations: regs };
};

const handleLectureCreate = async (req, env) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = body.id || randomId("lec");
  await env.DB.prepare(
    `INSERT INTO lectures (id, title, topic, venue, host, next, starts_at, duration_minutes, capacity, price, note, hidden)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.title || "새 강연", body.topic || "", body.venue || "", body.host || "뱅기노자",
    body.next || "", body.startsAt || null,
    Math.max(1, Number(body.durationMinutes) || 90),
    Math.max(1, Number(body.capacity) || 30),
    parsePrice(body),
    body.note || "", body.hidden ? 1 : 0,
  ).run();
  await auditWrite(env, admin.email, "lecture.create", `lecture:${id}`);
  return { id };
};

const handleLecturePatch = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const map = { title: "title", topic: "topic", venue: "venue", host: "host", next: "next",
    startsAt: "starts_at", durationMinutes: "duration_minutes", capacity: "capacity",
    note: "note", hidden: "hidden" };
  const fields = []; const args = [];
  for (const [k, col] of Object.entries(map)) {
    if (k in body) { fields.push(`${col} = ?`); args.push(k === "hidden" ? (body[k] ? 1 : 0) : body[k]); }
  }
  if ("price" in body || "priceNumber" in body) {
    fields.push("price = ?"); args.push(parsePrice(body));
  }
  if (!fields.length) return { ok: true };
  fields.push("updated_at = ?"); args.push(nowIso(), id);
  await env.DB.prepare(`UPDATE lectures SET ${fields.join(", ")} WHERE id = ?`).bind(...args).run();
  await auditWrite(env, admin.email, "lecture.update", `lecture:${id}`, body);
  return { ok: true };
};

const handleLectureDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM lectures WHERE id = ?").bind(id).run();
  await auditWrite(env, admin.email, "lecture.remove", `lecture:${id}`);
  return { ok: true };
};

const handleLectureRegister = async (req, env, lectureId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const lec = await env.DB.prepare("SELECT capacity, price FROM lectures WHERE id = ?").bind(lectureId).first();
  if (!lec) throw new HttpError(404, "강연을 찾을 수 없습니다.");
  // v00.296.005 — 정원 판정과 저장을 **한 문장 안에서** 한다.
  //   전에는 COUNT 를 읽고, 판단하고, INSERT 했다. 그 사이에 다른 신청이 들어오면
  //   둘 다 같은 숫자를 읽어 **정원을 넘겨 확정**된다(오버부킹).
  //   정원 10석 마지막 1자리에 5명이 동시에 누르면 5명 모두 confirmed 가 될 수 있었다.
  //   SQLite 는 단일 문장을 원자적으로 처리하므로, 세는 일과 넣는 일을 한 문장에 묶으면 끝난다.
  //   중복 신청도 같은 문장의 NOT EXISTS 로 막는다 — 이것도 따로 하면 같은 경쟁이 생긴다.
  const regId = randomId("reg");
  const okStatus = Number(lec.price || 0) === 0 ? "confirmed" : "pending_payment";
  const res = await env.DB.prepare(
    `INSERT INTO lecture_registrations (id, lecture_id, user_id, user_name, user_email, user_phone, status)
     SELECT ?, ?, ?, ?, ?, ?,
       CASE WHEN (SELECT COUNT(*) FROM lecture_registrations
                  WHERE lecture_id = ? AND status IN ('pending_payment','paid','confirmed')) >= ?
            THEN 'waitlist' ELSE ? END
     WHERE NOT EXISTS (SELECT 1 FROM lecture_registrations
                       WHERE lecture_id = ? AND user_id = ? AND status != 'cancelled')`
  ).bind(
    regId, lectureId, user.id, user.name, user.email, body.phone || null,
    lectureId, Number(lec.capacity || 0), okStatus,
    lectureId, user.id
  ).run();
  // 한 행도 안 들어갔다 = NOT EXISTS 에 걸렸다 = 이미 신청한 사람이다.
  if (!res?.meta?.changes) throw new HttpError(409, "이미 신청한 강연입니다.");
  // 확정인지 대기인지는 DB 가 정했다. 우리가 짐작하지 않고 읽어서 알려준다.
  const saved = await env.DB.prepare("SELECT status FROM lecture_registrations WHERE id = ?").bind(regId).first();
  return { id: regId, status: saved?.status || okStatus };
};

// ──────── 투어 ────────────────────────────────────────────

const tourRow = (t) => t && ({
  id: t.id, title: t.title, desc: t.description, duration: t.duration,
  group: t.group_size, level: t.level, next: t.next, startsAt: t.starts_at,
  durationMinutes: t.duration_minutes, capacity: t.capacity, price: t.price,
  hidden: !!t.hidden, createdAt: t.created_at, updatedAt: t.updated_at,
  coverUrl: t.cover_url || "", // v00.081 — 투어 커버 이미지 (dataURI 또는 R2 URL)
  subtitle: t.subtitle || "", // v00.106 — 투어 부제 (별도 컬럼)
  refundPolicy: t.refund_policy || "", // v00.106 — 환불정책 (per-tour)
});

const handleToursList = async (req, env) => {
  const url = new URL(req.url);
  const includeHidden = await wantsHidden(req, env, "includeHidden");
  const where = includeHidden ? "1=1" : "hidden = 0";
  const { results } = await env.DB.prepare(`SELECT * FROM tours WHERE ${where} ORDER BY starts_at ASC`).all();
  return { tours: results.map(tourRow) };
};

const handleTourGet = async (req, env, id) => {
  const t = await env.DB.prepare("SELECT * FROM tours WHERE id = ?").bind(id).first();
  if (!t) throw new HttpError(404, "투어를 찾을 수 없습니다.");
  const { results: regs } = await env.DB.prepare(
    "SELECT id, user_id, user_name, qty, status, attended, created_at FROM tour_reservations WHERE tour_id = ? ORDER BY created_at ASC"
  ).bind(id).all();
  return { tour: tourRow(t), reservations: regs };
};

// 가격 필드 견고 파싱 — 클라이언트가 "80,000원" 같은 포맷팅 문자열을 보내도 안전하게 정수로 환산.
// priceNumber 우선, 없으면 price 에서 숫자만 추출. NaN/null 모두 0 으로 폴백.
const parsePrice = (body) => {
  const raw = body.priceNumber != null ? body.priceNumber : body.price;
  if (raw == null || raw === "") return 0;
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
  const digits = String(raw).replace(/[^0-9]/g, "");
  const n = digits ? parseInt(digits, 10) : 0;
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};

const handleTourCreate = async (req, env) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = body.id || randomId("tour");
  await env.DB.prepare(
    `INSERT INTO tours (id, title, description, duration, group_size, level, next, starts_at, duration_minutes, capacity, price, hidden, cover_url, subtitle, refund_policy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.title || "새 투어", body.desc || "", body.duration || "",
    body.group || "", body.level || "", body.next || "", body.startsAt || null,
    Math.max(1, Number(body.durationMinutes) || 240),
    Math.max(1, Number(body.capacity) || 8),
    parsePrice(body),
    body.hidden ? 1 : 0,
    body.coverUrl || "", // v00.081
    body.subtitle || "", // v00.106
    body.refundPolicy || "", // v00.106
  ).run();
  await auditWrite(env, admin.email, "tour.create", `tour:${id}`);
  return { id };
};

const handleTourPatch = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const map = { title: "title", desc: "description", duration: "duration", group: "group_size",
    level: "level", next: "next", startsAt: "starts_at", durationMinutes: "duration_minutes",
    capacity: "capacity", hidden: "hidden", coverUrl: "cover_url" /* v00.081 */,
    subtitle: "subtitle", refundPolicy: "refund_policy" /* v00.106 */ };
  const fields = []; const args = [];
  for (const [k, col] of Object.entries(map)) {
    if (k in body) { fields.push(`${col} = ?`); args.push(k === "hidden" ? (body[k] ? 1 : 0) : body[k]); }
  }
  // price 필드는 별도 파싱 (포맷팅 문자열 안전 처리)
  if ("price" in body || "priceNumber" in body) {
    fields.push("price = ?"); args.push(parsePrice(body));
  }
  if (!fields.length) return { ok: true };
  fields.push("updated_at = ?"); args.push(nowIso(), id);
  await env.DB.prepare(`UPDATE tours SET ${fields.join(", ")} WHERE id = ?`).bind(...args).run();
  await auditWrite(env, admin.email, "tour.update", `tour:${id}`, body);
  return { ok: true };
};

const handleTourDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM tours WHERE id = ?").bind(id).run();
  await auditWrite(env, admin.email, "tour.remove", `tour:${id}`);
  return { ok: true };
};

// ──────── 알림 / 좋아요 / 북마크 / 신고 ───────────────────

const handleNotificationsList = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    "SELECT id, type, message, from_name, post_id, post_title, lecture_id, tour_id, read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
  ).bind(user.id).all();
  return { notifications: results.map((n) => ({ ...n, read: !!n.read })) };
};

const handleNotificationsMarkRead = async (req, env, id) => {
  const user = await requireUser(req, env);
  if (id === "all") {
    await env.DB.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").bind(user.id).run();
  } else {
    await env.DB.prepare("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  }
  return { ok: true };
};

const handleLikeToggle = async (req, env, postId) => {
  const user = await requireUser(req, env);
  const exists = await env.DB.prepare("SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?").bind(postId, user.id).first();
  if (exists) {
    await env.DB.prepare("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?").bind(postId, user.id).run();
  } else {
    await env.DB.prepare("INSERT INTO post_likes (post_id, user_id) VALUES (?, ?)").bind(postId, user.id).run();
  }
  // 토글 후 최신 user_id 배열을 한 번에 반환 — 클라이언트가 별도 GET 호출하지 않도록.
  const { results } = await env.DB.prepare("SELECT user_id FROM post_likes WHERE post_id = ?").bind(postId).all();
  const likes = (results || []).map((r) => r.user_id);
  return { liked: !exists, likes, count: likes.length };
};

const handleLikesList = async (req, env, postId) => {
  const { results } = await env.DB.prepare("SELECT user_id FROM post_likes WHERE post_id = ?").bind(postId).all();
  return { likes: results.map((r) => r.user_id), count: results.length };
};

const handleBookmarkToggle = async (req, env, postId) => {
  const user = await requireUser(req, env);
  const exists = await env.DB.prepare("SELECT 1 FROM bookmarks WHERE post_id = ? AND user_id = ?").bind(postId, user.id).first();
  if (exists) {
    await env.DB.prepare("DELETE FROM bookmarks WHERE post_id = ? AND user_id = ?").bind(postId, user.id).run();
    return { bookmarked: false };
  }
  await env.DB.prepare("INSERT INTO bookmarks (user_id, post_id) VALUES (?, ?)").bind(user.id, postId).run();
  return { bookmarked: true };
};

const handleBookmarksMine = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.title, p.category, p.author, p.created_at
     FROM bookmarks b JOIN posts p ON p.id = b.post_id
     WHERE b.user_id = ? ORDER BY b.created_at DESC`
  ).bind(user.id).all();
  return { bookmarks: results };
};

const handleReportCreate = async (req, env) => {
  const user = await getCurrentUser(req, env);
  const body = await req.json().catch(() => ({}));
  const id = randomId("rpt");
  // v00.312 — 같은 사람이 같은 글을 여러 번 신고해도 **처리 안 된 신고는 하나만** 남는다.
  //   왜: 관리자 '오늘' 카드의 '손볼 것' 은 status='open' 을 세는데, 버튼을 연타하면
  //   그 숫자가 부풀어 실제로 볼 것이 없는데도 빨간 숫자가 뜬다.
  //   ⚠ 세고 나서 넣으면 동시 요청이 같은 숫자를 본다 — 한 문장으로 원자화한다(CLAUDE.md).
  //   로그인 안 한 신고(reporter_id = null)는 같은 사람인지 알 길이 없으므로 그대로 넣는다.
  const reporterId = user?.id || null;
  const postId = body.postId || null;
  const res = reporterId && postId
    ? await env.DB.prepare(
        `INSERT INTO reports (id, post_id, post_title, reporter_id, reporter_name, reason, status)
         SELECT ?, ?, ?, ?, ?, ?, 'open'
         WHERE NOT EXISTS (
           SELECT 1 FROM reports WHERE post_id = ? AND reporter_id = ? AND status = 'open'
         )`
      ).bind(id, postId, body.postTitle || "", reporterId, user?.name || "익명", body.reason || "", postId, reporterId).run()
    : await env.DB.prepare(
        `INSERT INTO reports (id, post_id, post_title, reporter_id, reporter_name, reason, status)
         VALUES (?, ?, ?, ?, ?, ?, 'open')`
      ).bind(id, postId, body.postTitle || "", reporterId, user?.name || body.reporterName || "익명", body.reason || "").run();
  // 이미 접수된 신고가 있어 안 들어간 경우도 사용자에겐 '접수됨' 이다 — 실패가 아니다.
  const inserted = Number(res?.meta?.changes ?? 1) > 0;
  return { id, duplicate: !inserted };
};

const handleReportsList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const filter = url.searchParams.get("status");
  const where = filter ? "status = ?" : "1=1";
  const args = filter ? [filter] : [];
  const { results } = await env.DB.prepare(
    `SELECT * FROM reports WHERE ${where} ORDER BY created_at DESC LIMIT 200`
  ).bind(...args).all();
  return { reports: results };
};

const handleReportPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  await env.DB.prepare("UPDATE reports SET status = ?, updated_at = ? WHERE id = ?").bind(body.status || "open", nowIso(), id).run();
  return { ok: true };
};

// ──────── 추가 핸들러 (v00.029.000) ───────────────────────

// 본인 프로필 수정 — name, profile_json 만 갱신 가능 (email/password 는 별도 흐름).
const handleMePatch = async (req, env) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const sets = []; const args = [];
  if (typeof body.name === "string") { sets.push("name = ?"); args.push(body.name.trim()); }
  if (body.profile && typeof body.profile === "object") {
    sets.push("profile_json = ?"); args.push(JSON.stringify(body.profile));
  }
  if (!sets.length) return { ok: true };
  args.push(user.id);
  await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  const fresh = await getCurrentUser(req, env);
  return { user: fresh };
};

// v00.201 — 본인 비밀번호 변경. 현재 비번 검증 후 새 비번 hash 저장.
// P1 #3 사용자 요청 '마이페이지 프로필/비번 변경 UI'.
// 2026-12-02 발견 9 — 비밀번호를 바꿔도, 관리자에서 내려도 다른 기기의 세션이 그대로 살아 있었다.
const revokeOtherSessions = async (env, userId, keepToken = null) => {
  const r = keepToken
    ? await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND token <> ?").bind(userId, keepToken).run()
    : await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
  return r?.meta?.changes || 0;
};

const handleMePassword = async (req, env) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const currentPassword = String(body.currentPassword || "");
  const newPassword = String(body.newPassword || "");
  if (newPassword.length < 8) {
    throw new HttpError(400, "새 비밀번호는 8자 이상이어야 합니다.");
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, "현재 비밀번호와 다른 비밀번호를 입력해 주세요.");
  }
  const row = await env.DB.prepare(
    "SELECT password_hash, password_salt FROM users WHERE id = ?"
  ).bind(user.id).first();
  if (!row) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  const ok = await verifyPassword(currentPassword, row.password_hash, row.password_salt);
  if (!ok) throw new HttpError(401, "현재 비밀번호가 일치하지 않습니다.");
  const { hash, salt } = await hashPassword(newPassword);
  await env.DB.prepare(
    "UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?"
  ).bind(hash, salt, user.id).run();
  const revoked = await revokeOtherSessions(env, user.id, await sessionDigest(readSessionToken(req)));
  // 감사 로그.
  await auditWrite(env, user.email || user.id, "auth.password_change", user.id, { revokedSessions: revoked }, clientIp(req));
  return { ok: true };
};

// 댓글 삭제 — 작성자 본인 또는 관리자.
// ── 관리자 대시보드: 오늘 지표 ──────────────────────────────────────
// v00.306.009 — 운영자가 "오늘 무슨 일이 있었나" 를 한 줄로 본다.
//
// ⚠ 함정 둘.
//   ① **'오늘' 은 한국 시간 기준이다.** DB 는 전부 UTC 로 저장한다.
//      한국의 오늘 00:00 은 UTC 로 어제 15:00 이다. UTC 날짜로 자르면
//      아침 9시 이전에 쓴 글이 통째로 '어제' 로 빠진다.
//   ② **시각 형식이 두 가지다.** posts·content_comments·users·page_views 는
//      '2026-08-25T06:12:40.645Z' 인데 post_likes 만 '2026-08-21 04:29:27' 이다.
//      'T' 자리가 달라 문자열 비교가 깨진다 → replace 로 맞춰 놓고 비교한다.
const kstDayStartUtc = (offsetDays = 0) => {
  const nowKst = new Date(Date.now() + 9 * 3600 * 1000);
  const startKst = Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth(), nowKst.getUTCDate() + offsetDays);
  // 한국 자정 → 그 순간의 UTC 문자열 'YYYY-MM-DD HH:MM:SS'
  return new Date(startKst - 9 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
};

const handleAdminToday = async (req, env) => {
  await requireAdmin(req, env);
  const today = kstDayStartUtc(0);
  const yesterday = kstDayStartUtc(-1);
  // 어제 같은 시간대까지가 아니라 '어제 하루 전체' 와 비교한다 — 운영자가 보는 숫자는 하루 단위다.
  const one = async (sql, ...args) => {
    try { const r = await env.DB.prepare(sql).bind(...args).first(); return Number(r?.n || 0); }
    catch (e) { console.warn("[bgnj:today]", e?.message || e); return 0; }
  };
  const T = (col) => `replace(${col}, 'T', ' ')`;
  const [posts, comments, postLikes, cmtLikes, visitors, views,
         pPosts, pComments, pPostLikes, pCmtLikes, pVisitors,
         openReports, pendingOrders, todayErrors] = await Promise.all([
    one(`SELECT COUNT(*) AS n FROM posts WHERE ${T("created_at")} >= ?`, today),
    one(`SELECT COUNT(*) AS n FROM content_comments WHERE ${T("created_at")} >= ?`, today),
    one(`SELECT COUNT(*) AS n FROM post_likes WHERE ${T("created_at")} >= ?`, today),
    // v00.308.000 — 댓글 공감이 생겼다. 안 더하면 '공감' 카드가 실제보다 적게 나온다.
    one(`SELECT COUNT(*) AS n FROM comment_likes WHERE ${T("created_at")} >= ?`, today),
    one(`SELECT COUNT(DISTINCT session_id) AS n FROM page_views WHERE ${T("ts")} >= ?`, today),
    one(`SELECT COUNT(*) AS n FROM page_views WHERE ${T("ts")} >= ?`, today),
    one(`SELECT COUNT(*) AS n FROM posts WHERE ${T("created_at")} >= ? AND ${T("created_at")} < ?`, yesterday, today),
    one(`SELECT COUNT(*) AS n FROM content_comments WHERE ${T("created_at")} >= ? AND ${T("created_at")} < ?`, yesterday, today),
    one(`SELECT COUNT(*) AS n FROM post_likes WHERE ${T("created_at")} >= ? AND ${T("created_at")} < ?`, yesterday, today),
    one(`SELECT COUNT(*) AS n FROM comment_likes WHERE ${T("created_at")} >= ? AND ${T("created_at")} < ?`, yesterday, today),
    one(`SELECT COUNT(DISTINCT session_id) AS n FROM page_views WHERE ${T("ts")} >= ? AND ${T("ts")} < ?`, yesterday, today),
    // v00.308.000 — '손볼 것'. 오늘 생긴 것이 아니라 **아직 처리 안 된 것**이다.
    //   숫자가 0 이 아니면 운영자가 손을 대야 한다는 뜻이라 하루가 지나도 사라지지 않는다.
    one(`SELECT COUNT(*) AS n FROM reports WHERE status = 'open'`),
    one(`SELECT COUNT(*) AS n FROM book_orders WHERE status = 'pending_payment'`),
    one(`SELECT COUNT(*) AS n FROM error_log WHERE ${T("ts")} >= ?`, today),
  ]);
  const likes = postLikes + cmtLikes;
  const pLikes = pPostLikes + pCmtLikes;
  const todo = openReports + pendingOrders + todayErrors;
  return {
    today: { posts, comments, likes, visitors, views, todo },
    yesterday: { posts: pPosts, comments: pComments, likes: pLikes, visitors: pVisitors },
    // 카드 아랫줄에 무엇 때문에 손봐야 하는지 그대로 적는다 — 숫자만 있으면 어디를 봐야 할지 모른다.
    todoBreakdown: { reports: openReports, orders: pendingOrders, errors: todayErrors },
    likeBreakdown: { posts: postLikes, comments: cmtLikes },
    since: today,
  };
};

// ── 강연 등록 흐름 ──
const handleMyLectures = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    `SELECT lr.*, l.title, l.starts_at, l.venue, l.price
     FROM lecture_registrations lr JOIN lectures l ON l.id = lr.lecture_id
     WHERE lr.user_id = ? ORDER BY lr.created_at DESC`
  ).bind(user.id).all();
  return { registrations: results };
};

const handleLectureRegistrationCancel = async (req, env, regId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT id, user_id, status FROM lecture_registrations WHERE id = ?").bind(regId).first();
  if (!row) throw new HttpError(404, "신청을 찾을 수 없습니다.");
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403, "본인 신청만 취소할 수 있습니다.");
  await env.DB.prepare("UPDATE lecture_registrations SET status = 'cancelled', cancelled_at = ? WHERE id = ?").bind(nowIso(), regId).run();
  return { ok: true };
};

const handleLectureRegistrationPatch = async (req, env, regId) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  // 상태 변경 시 알림 발급용으로 사전에 정보 fetch.
  const before = await env.DB.prepare(
    "SELECT lr.user_id, lr.status, l.title, l.id AS lecture_id FROM lecture_registrations lr LEFT JOIN lectures l ON l.id = lr.lecture_id WHERE lr.id = ?"
  ).bind(regId).first();
  const sets = []; const args = [];
  if (body.status) { sets.push("status = ?"); args.push(body.status); }
  // v00.299 — 입금 완료(paid)도 입금 시각을 남긴다. 확정과 분리했기 때문이다.
  if (body.status === 'confirmed' || body.status === 'paid') { sets.push("paid_at = ?"); args.push(nowIso()); }
  // v00.136 — attended (NULL/1/0) 마킹. body.attended 가 명시되면 적용.
  if ('attended' in body) {
    const v = body.attended === null ? null : (body.attended ? 1 : 0);
    sets.push("attended = ?"); args.push(v);
  }
  if (!sets.length) return { ok: true };
  args.push(regId);
  await env.DB.prepare(`UPDATE lecture_registrations SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  // 상태 변화 알림 — 입금확인/취소/환불 등.
  if (before?.user_id && body.status && body.status !== before.status) {
    const map = {
      // v00.299 — 입금 완료와 참가 확정을 나눴다.
      paid: '강연 입금이 확인되었습니다. 참가 확정을 기다려 주세요.',
      confirmed: '강연 참가가 확정되었습니다.',
      cancelled: '강연 신청이 취소되었습니다.',
      refund_requested: '환불 신청이 접수되었습니다.',
      pending_payment: '강연 신청이 입금 대기 상태로 전환되었습니다.',
    };
    if (map[body.status]) {
      await insertNotification(env, {
        userId: before.user_id, type: 'lecture_' + body.status,
        message: map[body.status], fromName: '운영자',
        lectureId: before.lecture_id, postTitle: before.title || '강연',
      });
    }
  }
  return { ok: true };
};

const handleLectureReviews = async (req, env, lectureId) => {
  const { results } = await env.DB.prepare(
    "SELECT * FROM lecture_reviews WHERE lecture_id = ? ORDER BY created_at DESC"
  ).bind(lectureId).all();
  return { reviews: results };
};

const handleLectureReviewCreate = async (req, env, lectureId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const conf = await env.DB.prepare(
    "SELECT 1 FROM lecture_registrations WHERE lecture_id = ? AND user_id = ? AND status = 'confirmed'"
  ).bind(lectureId, user.id).first();
  if (!conf) throw new HttpError(403, "참가 확정된 회원만 후기를 작성할 수 있습니다.");
  const id = randomId("lrev");
  await env.DB.prepare(
    `INSERT INTO lecture_reviews (id, lecture_id, user_id, user_name, rating, text)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(id, lectureId, user.id, user.name, Number(body.rating || 5), String(body.body || "").slice(0, 2000)).run();
  return { id };
};

const handleLectureReviewDelete = async (req, env, reviewId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT user_id FROM lecture_reviews WHERE id = ?").bind(reviewId).first();
  if (!row) throw new HttpError(404, "후기를 찾을 수 없습니다.");
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403);
  await env.DB.prepare("DELETE FROM lecture_reviews WHERE id = ?").bind(reviewId).run();
  return { ok: true };
};

// ── 투어 예약 흐름 ──
const handleTourReserve = async (req, env, tourId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const tour = await env.DB.prepare("SELECT id, capacity FROM tours WHERE id = ?").bind(tourId).first();
  if (!tour) throw new HttpError(404, "투어를 찾을 수 없습니다.");
  // v00.296.005 — 강연과 같은 이유로 정원 판정과 저장을 한 문장에 묶는다(오버부킹 차단).
  //   투어에는 원래 중복 예약 검사조차 없었다 — 같은 사람이 같은 투어를 몇 번이든 잡을 수 있었다.
  //   함께 막는다.
  const id = randomId("tres");
  const res = await env.DB.prepare(
    `INSERT INTO tour_reservations (id, tour_id, user_id, user_name, user_email, user_phone, status)
     SELECT ?, ?, ?, ?, ?, ?,
       CASE WHEN (SELECT COUNT(*) FROM tour_reservations
                  WHERE tour_id = ? AND status IN ('confirmed','paid','pending_payment')) >= ?
            THEN 'waitlist' ELSE 'pending_payment' END
     WHERE NOT EXISTS (SELECT 1 FROM tour_reservations
                       WHERE tour_id = ? AND user_id = ? AND status != 'cancelled')`
  ).bind(
    id, tourId, user.id, user.name, user.email, body.phone || "",
    tourId, Number(tour.capacity || 0),
    tourId, user.id
  ).run();
  if (!res?.meta?.changes) throw new HttpError(409, "이미 신청한 투어입니다.");
  const saved = await env.DB.prepare("SELECT status FROM tour_reservations WHERE id = ?").bind(id).first();
  return { id, status: saved?.status || "pending_payment" };
};

const handleMyTours = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    `SELECT tr.*, t.title, t.starts_at, t.price
     FROM tour_reservations tr JOIN tours t ON t.id = tr.tour_id
     WHERE tr.user_id = ? ORDER BY tr.created_at DESC`
  ).bind(user.id).all();
  return { reservations: results };
};

const handleTourReservationCancel = async (req, env, regId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT id, user_id FROM tour_reservations WHERE id = ?").bind(regId).first();
  if (!row) throw new HttpError(404);
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403);
  await env.DB.prepare("UPDATE tour_reservations SET status = 'cancelled', cancelled_at = ? WHERE id = ?").bind(nowIso(), regId).run();
  return { ok: true };
};

const handleTourReservationPatch = async (req, env, regId) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const before = await env.DB.prepare(
    "SELECT tr.user_id, tr.status, t.title, t.id AS tour_id FROM tour_reservations tr LEFT JOIN tours t ON t.id = tr.tour_id WHERE tr.id = ?"
  ).bind(regId).first();
  const sets = []; const args = [];
  if (body.status) { sets.push("status = ?"); args.push(body.status); }
  // v00.299 — 입금 완료(paid)도 입금 시각을 남긴다. 확정과 분리했기 때문이다.
  if (body.status === 'confirmed' || body.status === 'paid') { sets.push("paid_at = ?"); args.push(nowIso()); }
  // v00.136 — attended (NULL/1/0) 마킹.
  if ('attended' in body) {
    const v = body.attended === null ? null : (body.attended ? 1 : 0);
    sets.push("attended = ?"); args.push(v);
  }
  if (!sets.length) return { ok: true };
  args.push(regId);
  await env.DB.prepare(`UPDATE tour_reservations SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  if (before?.user_id && body.status && body.status !== before.status) {
    const map = {
      // v00.299 — 입금 완료와 참가 확정을 나눴다.
      paid: '투어 입금이 확인되었습니다. 참가 확정을 기다려 주세요.',
      confirmed: '투어 참가가 확정되었습니다.',
      cancelled: '투어 예약이 취소되었습니다.',
      refund_requested: '환불 신청이 접수되었습니다.',
      pending_payment: '투어 예약이 입금 대기 상태로 전환되었습니다.',
    };
    if (map[body.status]) {
      await insertNotification(env, {
        userId: before.user_id, type: 'tour_' + body.status,
        message: map[body.status], fromName: '운영자',
        tourId: before.tour_id, postTitle: before.title || '투어',
      });
    }
  }
  return { ok: true };
};

const handleTourReviews = async (req, env, tourId) => {
  const { results } = await env.DB.prepare(
    "SELECT * FROM tour_reviews WHERE tour_id = ? ORDER BY created_at DESC"
  ).bind(tourId).all();
  return { reviews: results };
};

const handleTourReviewCreate = async (req, env, tourId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const conf = await env.DB.prepare(
    "SELECT 1 FROM tour_reservations WHERE tour_id = ? AND user_id = ? AND status = 'confirmed'"
  ).bind(tourId, user.id).first();
  if (!conf) throw new HttpError(403, "참가 확정된 회원만 후기를 작성할 수 있습니다.");
  const id = randomId("trev");
  await env.DB.prepare(
    `INSERT INTO tour_reviews (id, tour_id, user_id, user_name, rating, text)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(id, tourId, user.id, user.name, Number(body.rating || 5), String(body.body || "").slice(0, 2000)).run();
  return { id };
};

const handleTourReviewDelete = async (req, env, reviewId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT user_id FROM tour_reviews WHERE id = ?").bind(reviewId).first();
  if (!row) throw new HttpError(404);
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403);
  await env.DB.prepare("DELETE FROM tour_reviews WHERE id = ?").bind(reviewId).run();
  return { ok: true };
};

// ── 책 주문 ──
const handleBookOrderCreate = async (req, env) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  // v00.296.005 — 중복 주문 방어.
  //   지금까지 막는 곳은 결제 화면의 '이중 제출 가드' 하나뿐이었고, 그건 브라우저 안에서만 산다.
  //   네트워크가 느려 응답이 늦을 때 새로고침하거나 뒤로 갔다 다시 누르면 같은 주문이 두 번 들어간다.
  //   같은 사람이 같은 책을 같은 수량으로 **1분 안에** 또 주문하면, 새로 만들지 않고 앞의 주문을 돌려준다.
  //   진짜로 두 권을 따로 주문하려는 사람은 수량을 늘리거나 1분 뒤에 하면 된다.
  //   ⚠ 먼저 찾아보고 없으면 넣는 방식으로는 부족했다 — 두 요청이 같은 순간에 오면
  //     둘 다 '없다' 를 보고 둘 다 넣는다(정원 초과와 똑같은 경쟁). 실측으로 확인했다.
  //     그래서 아래 INSERT 자체에 NOT EXISTS 를 붙여 한 문장으로 만든다.
  const dupSince = new Date(Date.now() - 60_000).toISOString();
  const dupWhere = `NOT EXISTS (SELECT 1 FROM book_orders
       WHERE user_id = ? AND book_id = ? AND qty = ? AND status = 'pending_payment' AND created_at > ?)`;
  const dupArgs = [user.id, body.bookId || "kingsroad", Number(body.qty || 1), dupSince];
  const findDup = async () => env.DB.prepare(
    `SELECT id, order_no FROM book_orders
     WHERE user_id = ? AND book_id = ? AND qty = ? AND status = 'pending_payment' AND created_at > ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(...dupArgs).first().catch(() => null);
  const id = randomId("ord");
  const orderNo = "BGNJ-" + Date.now().toString(36).toUpperCase();
  // v00.295.002 — 세금계산서 발행 요청. schema-v12 이전 DB 에서는 컬럼이 없으므로
  //   "no such column" 이면 세금계산서 칸을 뺀 채 한 번 더 시도한다. 주문 자체는 반드시 접수돼야 한다.
  const taxOn = body.taxInvoice ? 1 : 0;
  const base = [
    id, orderNo, body.bookId || "kingsroad", user.id,
    body.version || "KR", Number(body.qty || 1), Number(body.price || 0),
    body.recipient || user.name, body.phone || "", body.address || "", body.addressDetail || "",
    body.zip || "", body.memo || "", nowIso(),
  ];
  const COLS = "id, order_no, book_id, user_id, version, qty, price, recipient, phone, address, address_detail, zip, memo, status, created_at";
  const tax = [
    taxOn,
    String(body.bizName || "").slice(0, 120),
    String(body.bizNo || "").slice(0, 40),
    String(body.bizCeo || "").slice(0, 80),
    String(body.bizEmail || "").slice(0, 160),
  ];
  let res;
  try {
    res = await env.DB.prepare(
      `INSERT INTO book_orders (${COLS}, tax_invoice, biz_name, biz_no, biz_ceo, biz_email)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?, ?, ?
       WHERE ${dupWhere}`
    ).bind(...base, ...tax, ...dupArgs).run();
  } catch (err) {
    if (!String(err?.message || "").toLowerCase().includes("no such column")) throw err;
    console.warn("[bgnj] book_orders 에 세금계산서 컬럼이 없다 — schema-v12 미적용. 주문은 그대로 접수한다.");
    res = await env.DB.prepare(
      `INSERT INTO book_orders (${COLS})
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?
       WHERE ${dupWhere}`
    ).bind(...base, ...dupArgs).run();
  }
  // 한 행도 안 들어갔다 = 1분 안에 같은 주문이 이미 있다. 새로 만들지 않고 그것을 돌려준다.
  if (!res?.meta?.changes) {
    const dup = await findDup();
    if (dup) {
      console.warn(`[bgnj] 1분 내 같은 주문 재요청 — 기존 주문 ${dup.order_no} 을 돌려준다`);
      return { id: dup.id, orderNo: dup.order_no, deduped: true };
    }
  }
  return { id, orderNo };
};

const handleMyOrders = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    "SELECT * FROM book_orders WHERE user_id = ? ORDER BY created_at DESC"
  ).bind(user.id).all();
  return { orders: results };
};

const handleAdminOrdersList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const where = status ? "status = ?" : "1=1";
  const args = status ? [status] : [];
  const { results } = await env.DB.prepare(
    `SELECT * FROM book_orders WHERE ${where} ORDER BY created_at DESC LIMIT 500`
  ).bind(...args).all();
  return { orders: results };
};

const handleOrderPatch = async (req, env, orderId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const row = await env.DB.prepare("SELECT user_id, status FROM book_orders WHERE id = ?").bind(orderId).first();
  if (!row) throw new HttpError(404, "주문을 찾을 수 없습니다.");
  // 본인은 자신의 주문 취소만 가능. 그 외 상태 변경은 관리자만.
  const isSelfCancel = (row.user_id === user.id) && body.status === 'cancelled' && row.status === 'pending_payment';
  if (!user.isAdmin && !isSelfCancel) throw new HttpError(403);
  const sets = []; const args = [];
  if (body.status) { sets.push("status = ?"); args.push(body.status); }
  if (body.status === 'paid') { sets.push("paid_at = ?"); args.push(nowIso()); }
  if (body.status === 'shipped') { sets.push("shipped_at = ?"); args.push(nowIso()); if (body.tracking) { sets.push("tracking = ?"); args.push(body.tracking); } }
  if (body.status === 'delivered') { sets.push("delivered_at = ?"); args.push(nowIso()); }
  if (!sets.length) return { ok: true };
  args.push(orderId);
  await env.DB.prepare(`UPDATE book_orders SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  // 주문 상태 변경 시 알림 자동 발급.
  if (row.user_id && body.status && body.status !== row.status) {
    const map = {
      paid: '입금이 확인되어 발송 준비를 시작합니다.',
      shipped: body.tracking ? `발송이 시작되었습니다. 송장 번호 ${body.tracking}.` : '발송이 시작되었습니다.',
      delivered: '배송이 완료되었습니다. 즐거운 독서 되세요.',
      cancelled: '주문이 취소되었습니다.',
      refund_requested: '환불 신청이 접수되었습니다.',
    };
    if (map[body.status]) {
      // v00.154 — 책 제목 동적. book_id 가 있으면 books 테이블 join 으로 title 가져옴, 없으면 fallback.
      const order = await env.DB.prepare(
        "SELECT bo.order_no, b.title AS book_title FROM book_orders bo LEFT JOIN books b ON b.id = bo.book_id WHERE bo.id = ?"
      ).bind(orderId).first();
      const title = order?.book_title || '도서';
      await insertNotification(env, {
        userId: row.user_id, type: 'order_' + body.status,
        message: map[body.status], fromName: '운영자',
        postTitle: `『${title}』 주문 ${order?.order_no || orderId}`,
      });
    }
  }
  return { ok: true };
};

// v00.261 — 관리자 전용 도서 주문 삭제. 테스트 데이터 청소 / 운영 cleanup.
// 한국 전자상거래법 거래기록 5년 보존은 '실거래'에 한정 — 테스트 주문은 적용 외.
// 누가 무엇을 지웠는지 audit_log 에 흔적 남김 (추적·책임성).
const handleOrderDelete = async (req, env, orderId) => {
  const admin = await requireAdmin(req, env);
  const row = await env.DB.prepare(
    "SELECT id, order_no, user_id, book_id, status, total FROM book_orders WHERE id = ?"
  ).bind(orderId).first();
  if (!row) throw new HttpError(404, "주문을 찾을 수 없습니다.");
  await env.DB.prepare("DELETE FROM book_orders WHERE id = ?").bind(orderId).run();
  await auditWrite(env, admin.id, "book_order_delete", `book_order:${orderId}`, {
    orderNo: row.order_no, userId: row.user_id, bookId: row.book_id,
    status: row.status, total: row.total,
  }, clientIp(req));
  return { ok: true };
};

// ── 책 후기 ──
const handleBookReviews = async (req, env, bookId) => {
  const { results } = await env.DB.prepare(
    "SELECT * FROM book_reviews WHERE book_id = ? ORDER BY created_at DESC"
  ).bind(bookId).all();
  return { reviews: results };
};

const handleBookReviewCreate = async (req, env, bookId) => {
  const user = await requireUser(req, env);
  const body = await req.json().catch(() => ({}));
  const delivered = await env.DB.prepare(
    "SELECT 1 FROM book_orders WHERE book_id = ? AND user_id = ? AND status = 'delivered' LIMIT 1"
  ).bind(bookId, user.id).first();
  if (!delivered && !user.isAdmin) throw new HttpError(403, "배송 완료된 회원만 후기를 작성할 수 있습니다.");
  const id = randomId("brev");
  await env.DB.prepare(
    `INSERT INTO book_reviews (id, book_id, user_id, user_name, rating, text)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(id, bookId, user.id, user.name, Number(body.rating || 5), String(body.body || "").slice(0, 2000)).run();
  return { id };
};

const handleBookReviewDelete = async (req, env, reviewId) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT user_id FROM book_reviews WHERE id = ?").bind(reviewId).first();
  if (!row) throw new HttpError(404);
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403);
  await env.DB.prepare("DELETE FROM book_reviews WHERE id = ?").bind(reviewId).run();
  return { ok: true };
};

// ── 사이트 콘텐츠 ──
const handleSiteContentGet = async (req, env) => {
  const { results } = await env.DB.prepare("SELECT section, data_json FROM site_content_kv").all();
  const out = {};
  for (const r of results || []) {
    out[r.section] = safeJson(r.data_json, null, `site_content.${r.section}`);
    if (out[r.section] === null) delete out[r.section];
  }
  return { siteContent: out };
};

const handleSiteContentPatch = async (req, env, section) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const data = body.data || body || {};
  await env.DB.prepare(
    `INSERT INTO site_content_kv (section, data_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(section) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).bind(section, JSON.stringify(data), nowIso()).run();
  return { ok: true, section, data };
};

// ── FAQ ──
const handleFaqList = async (req, env) => {
  const { results } = await env.DB.prepare(
    "SELECT * FROM faqs WHERE hidden = 0 ORDER BY display_order, created_at DESC"
  ).all();
  return { faqs: results };
};

const handleFaqAdminList = async (req, env) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare(
    "SELECT * FROM faqs ORDER BY display_order, created_at DESC"
  ).all();
  return { faqs: results };
};

const handleFaqCreate = async (req, env) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = randomId("faq");
  await env.DB.prepare(
    `INSERT INTO faqs (id, category, question, answer, display_order, hidden) VALUES (?, ?, ?, ?, ?, ?)`
  ).bind(id, body.category || "일반", body.question || "", body.answer || "", Number(body.order || 0), body.hidden ? 1 : 0).run();
  return { id };
};

const handleFaqPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const sets = []; const args = [];
  for (const [k, col] of [["category","category"],["question","question"],["answer","answer"]]) {
    if (k in body) { sets.push(`${col} = ?`); args.push(body[k]); }
  }
  if ("order" in body) { sets.push("display_order = ?"); args.push(Number(body.order || 0)); }
  if ("hidden" in body) { sets.push("hidden = ?"); args.push(body.hidden ? 1 : 0); }
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE faqs SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

const handleFaqDelete = async (req, env, id) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM faqs WHERE id = ?").bind(id).run();
  return { ok: true };
};

// ── 약관/개인정보 처리방침 ──
const handleLegalGet = async (req, env, slug) => {
  const row = await env.DB.prepare("SELECT * FROM legal_docs WHERE slug = ?").bind(slug).first();
  return { doc: row || null };
};

const handleLegalPut = async (req, env, slug) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  await env.DB.prepare(
    `INSERT INTO legal_docs (slug, title, body, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`
  ).bind(slug, body.title || slug, body.body || "", nowIso()).run();
  return { ok: true };
};

// ── 입금 계좌 (멀티 계좌) ──
// 단일 행 bank_account 는 backward-compat 으로 첫 번째 default 계좌를 미러링.
const handleBankAccountGet = async (req, env) => {
  // 신규: bank_accounts 테이블에서 default 또는 가장 최근 항목 반환.
  const row = await env.DB.prepare(
    `SELECT * FROM bank_accounts ORDER BY is_default DESC, display_order ASC, created_at DESC LIMIT 1`
  ).first();
  if (row) {
    return { bankAccount: { id: row.id, label: row.label, bank_name: row.bank_name, account_number: row.account_number, holder: row.holder, memo: row.memo } };
  }
  // 폴백 — 레거시 단일 행 테이블.
  const legacy = await env.DB.prepare("SELECT * FROM bank_account WHERE id = 1").first();
  return { bankAccount: legacy || null };
};

const handleBankAccountPut = async (req, env) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  // 레거시 단일 PUT — 첫 번째 default 계좌를 갱신하거나 새로 생성.
  const existing = await env.DB.prepare(
    `SELECT id FROM bank_accounts ORDER BY is_default DESC, display_order ASC, created_at DESC LIMIT 1`
  ).first();
  if (existing) {
    await env.DB.prepare(
      `UPDATE bank_accounts SET bank_name = ?, account_number = ?, holder = ?, memo = ?, updated_at = ? WHERE id = ?`
    ).bind(body.bankName || "", body.accountNumber || "", body.holder || "", body.memo || "", nowIso(), existing.id).run();
  } else {
    const id = randomId("ba");
    await env.DB.prepare(
      `INSERT INTO bank_accounts (id, label, bank_name, account_number, holder, memo, is_default) VALUES (?, ?, ?, ?, ?, ?, 1)`
    ).bind(id, body.label || '기본 계좌', body.bankName || "", body.accountNumber || "", body.holder || "", body.memo || "").run();
  }
  // 레거시 단일 행도 미러링 (구 클라이언트 호환).
  await env.DB.prepare(
    `UPDATE bank_account SET bank_name = ?, account_number = ?, holder = ?, memo = ?, updated_at = ? WHERE id = 1`
  ).bind(body.bankName || "", body.accountNumber || "", body.holder || "", body.memo || "", nowIso()).run();
  return { ok: true };
};

// 멀티 계좌 — 공개 list 는 결제 화면에서 계좌 선택을 위해 사용.
const handleBankAccountsList = async (req, env) => {
  const { results } = await env.DB.prepare(
    `SELECT id, label, bank_name, account_number, holder, memo, is_default, display_order
     FROM bank_accounts ORDER BY is_default DESC, display_order ASC, created_at DESC`
  ).all();
  return { accounts: results || [] };
};

const handleBankAccountCreate = async (req, env) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = randomId("ba");
  if (body.isDefault) {
    await env.DB.prepare(`UPDATE bank_accounts SET is_default = 0`).run();
  }
  await env.DB.prepare(
    `INSERT INTO bank_accounts (id, label, bank_name, account_number, holder, memo, is_default, display_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.label || '계좌', body.bankName || "", body.accountNumber || "",
    body.holder || "", body.memo || "", body.isDefault ? 1 : 0, Number(body.order || 0)
  ).run();
  return { id };
};

const handleBankAccountPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  if (body.isDefault === true) {
    await env.DB.prepare(`UPDATE bank_accounts SET is_default = 0`).run();
  }
  const sets = []; const args = [];
  for (const [k, col] of [["label","label"],["bankName","bank_name"],["accountNumber","account_number"],["holder","holder"],["memo","memo"]]) {
    if (k in body) { sets.push(`${col} = ?`); args.push(body[k]); }
  }
  if ("isDefault" in body) { sets.push("is_default = ?"); args.push(body.isDefault ? 1 : 0); }
  if ("order" in body) { sets.push("display_order = ?"); args.push(Number(body.order || 0)); }
  if (!sets.length) return { ok: true };
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE bank_accounts SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

const handleBankAccountDelete = async (req, env, id) => {
  await requireAdmin(req, env);
  await env.DB.prepare(`DELETE FROM bank_accounts WHERE id = ?`).bind(id).run();
  return { ok: true };
};

// ── 카테고리 ──
const handleCategoriesList = async (req, env) => {
  const { results } = await env.DB.prepare("SELECT * FROM categories_kv ORDER BY display_order").all();
  return { categories: (results || []).map((r) => ({ ...r, prefixes: safeJson(r.prefixes_json, [], "categories_kv.prefixes_json") })) };
};

const handleCategoryCreate = async (req, env) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "").trim() || randomId("cat");
  // v00.141 — schema-v8 (allow_read / allow_write / allow_comment_read / allow_comment_write).
  // 마이그레이션 미적용 환경에서도 동작하도록 try/catch 후 폴백 (구 INSERT).
  const allowRead = body.allowRead === undefined ? 1 : (body.allowRead ? 1 : 0);
  const allowWrite = body.allowWrite === undefined ? 1 : (body.allowWrite ? 1 : 0);
  const allowCR = body.allowCommentRead === undefined ? 1 : (body.allowCommentRead ? 1 : 0);
  const allowCW = body.allowCommentWrite === undefined ? 1 : (body.allowCommentWrite ? 1 : 0);
  try {
    await env.DB.prepare(
      `INSERT INTO categories_kv (id, label, board_type, min_level, post_min_level, description, prefixes_json, display_order, allow_read, allow_write, allow_comment_read, allow_comment_write)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, body.label || "", body.boardType || "community", Number(body.minLevel || 0), Number(body.postMinLevel || 10), body.description || "", JSON.stringify(body.prefixes || []), Number(body.order || 0), allowRead, allowWrite, allowCR, allowCW).run();
  } catch {
    await env.DB.prepare(
      `INSERT INTO categories_kv (id, label, board_type, min_level, post_min_level, description, prefixes_json, display_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, body.label || "", body.boardType || "community", Number(body.minLevel || 0), Number(body.postMinLevel || 10), body.description || "", JSON.stringify(body.prefixes || []), Number(body.order || 0)).run();
  }
  // v00.189 — 카테고리 추가 audit log.
  await auditWrite(env, admin.email, "category.create", `category:${id}`, { label: body.label, boardType: body.boardType });
  return { id };
};

const handleCategoryPatch = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const sets = []; const args = [];
  if ("label" in body) { sets.push("label = ?"); args.push(body.label); }
  if ("boardType" in body) { sets.push("board_type = ?"); args.push(body.boardType); }
  if ("minLevel" in body) { sets.push("min_level = ?"); args.push(Number(body.minLevel)); }
  if ("postMinLevel" in body) { sets.push("post_min_level = ?"); args.push(Number(body.postMinLevel)); }
  if ("description" in body) { sets.push("description = ?"); args.push(body.description); }
  if ("prefixes" in body) { sets.push("prefixes_json = ?"); args.push(JSON.stringify(body.prefixes || [])); }
  if ("order" in body) { sets.push("display_order = ?"); args.push(Number(body.order)); }
  // v00.141 — schema-v8 권한 4종.
  if ("allowRead" in body)         { sets.push("allow_read = ?");          args.push(body.allowRead ? 1 : 0); }
  if ("allowWrite" in body)        { sets.push("allow_write = ?");         args.push(body.allowWrite ? 1 : 0); }
  if ("allowCommentRead" in body)  { sets.push("allow_comment_read = ?");  args.push(body.allowCommentRead ? 1 : 0); }
  if ("allowCommentWrite" in body) { sets.push("allow_comment_write = ?"); args.push(body.allowCommentWrite ? 1 : 0); }
  if (!sets.length) return { ok: true };
  args.push(id);
  // schema-v8 미적용 환경에서 unknown column 에러 → try once, fall back removing allow_* sets.
  try {
    await env.DB.prepare(`UPDATE categories_kv SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('no such column')) {
      const filtered = []; const filteredArgs = [];
      sets.forEach((s, i) => {
        if (!s.startsWith('allow_')) { filtered.push(s); filteredArgs.push(args[i]); }
      });
      if (filtered.length) {
        filteredArgs.push(id);
        await env.DB.prepare(`UPDATE categories_kv SET ${filtered.join(", ")} WHERE id = ?`).bind(...filteredArgs).run();
      }
    } else { throw err; }
  }
  // v00.295.002 — posts.category 는 글 쓸 때 박아 넣는 비정규화 컬럼이다.
  //   여기서 label 만 바꾸면 이미 올라간 글은 옛 이름을 그대로 달고 있게 된다.
  //   증상은 글 상세의 게시판 뱃지 · 홈 '최근 기록' 말머리 · 마이페이지 내 글에서 보인다.
  //   (목록은 id 로 먼저 찾기 때문에 멀쩡해서 더 늦게 발견된다.)
  //   실제로 v00.294 게시판 개편 때 7편이 어긋난 채 남아 손으로 맞춰야 했다.
  if ("label" in body) {
    await env.DB.prepare("UPDATE posts SET category = ? WHERE category_id = ?")
      .bind(body.label, id).run();
  }
  // v00.189 — 카테고리 변경 audit log.
  await auditWrite(env, admin.email, "category.update", `category:${id}`, body);
  return { ok: true };
};

const handleCategoryDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM categories_kv WHERE id = ?").bind(id).run();
  // v00.189 — 카테고리 삭제 audit log.
  await auditWrite(env, admin.email, "category.remove", `category:${id}`);
  return { ok: true };
};

// ── 등급 ──
const handleGradesList = async (req, env) => {
  const { results } = await env.DB.prepare("SELECT * FROM grades_kv ORDER BY level").all();
  return { grades: results };
};

const handleGradeUpsert = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  await env.DB.prepare(
    `INSERT INTO grades_kv (id, label, level, color, description, display_order) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, level = excluded.level, color = excluded.color,
       description = excluded.description, display_order = excluded.display_order`
  ).bind(id, body.label || id, Number(body.level || 0), body.color || "", body.description || "", Number(body.order || 0)).run();
  // v00.189 — 등급 upsert audit log.
  await auditWrite(env, admin.email, "grade.upsert", `grade:${id}`, { label: body.label, level: body.level });
  return { ok: true };
};

const handleGradeDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM grades_kv WHERE id = ?").bind(id).run();
  // v00.189 — 등급 삭제 audit log.
  await auditWrite(env, admin.email, "grade.remove", `grade:${id}`);
  return { ok: true };
};

// ── 회원 활동 집계 (관리자) ──
const handleUserActivity = async (req, env, userId) => {
  await requireAdmin(req, env);
  const safe = async (sql, args = []) => {
    try { const r = await env.DB.prepare(sql).bind(...args).first(); return r?.c || 0; }
    catch { return 0; }
  };
  const [postCount, commentCount, bookmarkCount, orderCount, lectureCount, tourCount, notificationCount] = await Promise.all([
    safe("SELECT COUNT(*) AS c FROM posts WHERE author_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM content_comments WHERE author_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM bookmarks WHERE user_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM book_orders WHERE user_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM lecture_registrations WHERE user_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM tour_reservations WHERE user_id = ?", [userId]),
    safe("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?", [userId]),
  ]);
  return { activity: { postCount, commentCount, bookmarkCount, orderCount, lectureCount, tourCount, notificationCount } };
};

// ── 강연 신청 / 투어 예약 — 관리자 강연·투어별 목록 ──
const handleLectureRegList = async (req, env, lectureId) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare(
    "SELECT * FROM lecture_registrations WHERE lecture_id = ? ORDER BY created_at DESC"
  ).bind(lectureId).all();
  return { registrations: results || [] };
};
const handleTourResvList = async (req, env, tourId) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare(
    "SELECT * FROM tour_reservations WHERE tour_id = ? ORDER BY created_at DESC"
  ).bind(tourId).all();
  return { reservations: results || [] };
};

// ── 칼럼 좋아요 / 조회수 ──
const handleColumnLike = async (req, env, id) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT likes_json FROM user_columns WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "칼럼을 찾을 수 없습니다.");
  let likes = safeJson(row.likes_json, [], "user_columns.likes_json");
  if (!Array.isArray(likes)) likes = [];
  const next = likes.includes(user.id) ? likes.filter((x) => x !== user.id) : [...likes, user.id];
  await env.DB.prepare("UPDATE user_columns SET likes_json = ? WHERE id = ?").bind(JSON.stringify(next), id).run();
  return { liked: !likes.includes(user.id), likes: next, count: next.length };
};
const handleColumnView = async (req, env, id) => {
  // 비로그인도 카운트 — 그러나 같은 사용자의 다중 카운트 방지는 클라이언트 sessionStorage 에서 가드.
  await env.DB.prepare("UPDATE user_columns SET views = COALESCE(views, 0) + 1 WHERE id = ?").bind(id).run();
  const row = await env.DB.prepare("SELECT views FROM user_columns WHERE id = ?").bind(id).first();
  return { views: row?.views || 0 };
};

// v00.244 — 게시글 조회수 dedicated endpoint. 칼럼 패턴 미러.
// 기존엔 handlePostGet 내부에서 views += 1 부수효과로 처리 — 단일 fetch 트리거 시에만 동작.
// CommunityPage detail mount 의 `incrementViews` 가 별 endpoint 호출 못 해 사실상 0 고정 버그.
const handlePostView = async (req, env, id) => {
  const numId = Number(id);
  if (!numId) throw new HttpError(404, "게시글을 찾을 수 없습니다.");
  await env.DB.prepare("UPDATE posts SET views = COALESCE(views, 0) + 1 WHERE id = ?").bind(numId).run();
  const row = await env.DB.prepare("SELECT views FROM posts WHERE id = ?").bind(numId).first();
  return { views: row?.views || 0 };
};

// ── 알림 자동 발급 헬퍼 (서버 부수효과 패턴) ──
// 댓글 작성 / 등록 / 주문 등 행위 시 호출. 익명 안전(throw 안 함).
// v00.120 — GC: 90일 이상 된 read=1 알림 1/50 확률로 삭제. unread 는 보존.
const NOTIFICATIONS_RETENTION_MS = 90 * 24 * 3600 * 1000;
// v00.183 — 내부 인원(admin) 대상 알람 broadcast. admin 전용.
// v00.191 — 그룹 선택 확장. 사용자 보고 '특정 사용자 개인보다 그룹이 합리적'.
// recipients 옵션:
//   'all_admins'         — 관리자 전체 (is_admin = 1)
//   'all_members'        — 전체 회원 (admin 포함)
//   'all_non_admins'     — 일반 회원만 (admin 제외)
//   { grade: 'gradeId' } — 특정 등급
//   userId[]             — (legacy) 개별 ID 배열 — admin 호환용 유지
const handleInternalAlarmSend = async (req, env) => {
  const me = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const recipients = body.recipients;
  const title = String(body.title || '').trim();
  const message = String(body.message || '').trim();
  if (!message) throw new HttpError(400, '메시지를 입력해 주세요.');
  // 수신자 결정.
  let userIds = [];
  let groupLabel = '';
  if (recipients === 'all_admins' || recipients === 'all') {
    const { results } = await env.DB.prepare("SELECT id FROM users WHERE is_admin = 1").all();
    userIds = (results || []).map((r) => r.id);
    groupLabel = '전체 관리자';
  } else if (recipients === 'all_members') {
    const { results } = await env.DB.prepare("SELECT id FROM users").all();
    userIds = (results || []).map((r) => r.id);
    groupLabel = '전체 회원';
  } else if (recipients === 'all_non_admins') {
    const { results } = await env.DB.prepare("SELECT id FROM users WHERE is_admin = 0 OR is_admin IS NULL").all();
    userIds = (results || []).map((r) => r.id);
    groupLabel = '일반 회원';
  } else if (typeof recipients === 'object' && recipients !== null && !Array.isArray(recipients) && recipients.grade) {
    const gradeId = String(recipients.grade);
    const { results } = await env.DB.prepare("SELECT id FROM users WHERE grade_id = ?").bind(gradeId).all();
    userIds = (results || []).map((r) => r.id);
    groupLabel = `등급:${gradeId}`;
  } else if (Array.isArray(recipients)) {
    userIds = recipients.filter(Boolean).map(String);
    groupLabel = `개별 ${userIds.length}명`;
  } else {
    throw new HttpError(400, "recipients 는 'all_admins' / 'all_members' / 'all_non_admins' / {grade:'id'} / userId[] 중 하나여야 합니다.");
  }
  // 본인 제외 (자기에게 보내는 알람 차단 옵션).
  if (body.excludeSelf !== false && me?.id) userIds = userIds.filter((id) => id !== me.id);
  if (userIds.length === 0) throw new HttpError(400, '발송할 대상이 없습니다.');
  // 각 수신자에게 notification insert.
  let sent = 0;
  for (const uid of userIds) {
    try {
      await insertNotification(env, {
        userId: uid,
        type: 'internal_alarm',
        message: title ? `[${title}] ${message}` : message,
        fromName: me?.name || '운영자',
      });
      sent += 1;
    } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  }
  // v00.189 — 내부 알람 발송 audit log. v00.191 — group label 도 기록.
  await auditWrite(env, me?.email || '?', "alarm.send", `alarm:${groupLabel}`, { title, sent, total: userIds.length, group: groupLabel });
  return { ok: true, sent, total: userIds.length, group: groupLabel };
};

const insertNotification = async (env, { userId, type, message, fromName, postId, postTitle, lectureId, tourId }) => {
  if (!userId) return;
  try {
    const id = randomId("notif");
    await env.DB.prepare(
      `INSERT INTO notifications (id, user_id, type, message, from_name, post_id, post_title, lecture_id, tour_id, read)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).bind(id, userId, type || 'general', message || '', fromName || '운영자',
      postId || null, postTitle || null, lectureId || null, tourId || null).run();
    if (Math.random() < 0.02) {
      try {
        const cutoff = new Date(Date.now() - NOTIFICATIONS_RETENTION_MS).toISOString();
        await env.DB.prepare(
          "DELETE FROM notifications WHERE read = 1 AND created_at < ?"
        ).bind(cutoff).run();
      } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
    }
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
};

// ── 사용자 칼럼 ──
const handleColumnsList = async (req, env) => {
  const url = new URL(req.url);
  const includeAll = await wantsHidden(req, env, "includeAll");
  const status = includeAll ? null : 'published';
  // v00.201 — q + includeBody 검색 옵션 (P1 #4). 칼럼 본문은 body_text 또는 body_json 안에 .text 필드.
  const q = (url.searchParams.get("q") || "").trim();
  const includeBody = url.searchParams.get("includeBody") === "1";
  let where = status ? "status = ?" : "1=1";
  const args = status ? [status] : [];
  if (q) {
    if (includeBody) {
      where += " AND (title LIKE ? OR excerpt LIKE ? OR body LIKE ?)";
      args.push(`%${q}%`, `%${q}%`, `%${q}%`);
    } else {
      where += " AND (title LIKE ? OR excerpt LIKE ?)";
      args.push(`%${q}%`, `%${q}%`);
    }
  }
  // v00.306.004 — 칼럼 목록도 댓글 수를 싣는다. 지금까지 아카이브 카드의 '댓글 0' 은
  //   열어 본 칼럼 말고는 늘 0 이었다(캐시에만 있는 수를 셌다). 글 목록과 같은 방식으로 센다.
  const { results } = await env.DB.prepare(
    `SELECT uc.*, (SELECT COUNT(*) FROM content_comments c
                   WHERE c.target_type = 'column' AND c.target_id = uc.id) AS comment_count
     FROM user_columns uc WHERE ${where.replace(/\b(status|title|excerpt|body)\b/g, 'uc.$1')}
     ORDER BY uc.created_at DESC LIMIT 200`
  ).bind(...args).all();
  // v00.296.003 — 글 목록과 같은 이유로 본문을 뺀다(목록 463KB 의 대부분이 body 였다).
  //   excerpt 컬럼이 원래 있지만 비어 있는 칼럼이 많아, 비면 본문 앞부분에서 만들어 채운다.
  //   검색(searchPublic)이 title·excerpt·body 를 함께 보므로 발췌만 있어도 검색이 살아 있다.
  //   상세로 들어가면 BGNJ_COLUMNS._hydrateColumnBody 가 /api/columns/{id} 로 전문을 받는다.
  const columns = (results || []).map((r) => {
    const { body, ...rest } = r;
    const ex = String(r.excerpt || "").trim();
    return { ...rest, excerpt: ex || postExcerpt(body) };
  });
  return { columns };
};

const handleColumnGet = async (req, env, id) => {
  const row = await env.DB.prepare(
    `SELECT uc.*, (SELECT COUNT(*) FROM content_comments c
                   WHERE c.target_type = 'column' AND c.target_id = uc.id) AS comment_count
     FROM user_columns uc WHERE uc.id = ?`
  ).bind(id).first();
  return { column: row || null };
};

const handleColumnCreate = async (req, env) => {
  // v00.295.006 — requireUser → requireAdmin.
  //   칼럼은 사이트 대표 콘텐츠고 UI 도 관리자에게만 글쓰기 버튼을 보인다(ColumnPage 는 isAdmin 게이트).
  //   그런데 서버는 로그인만 확인해서, API 를 직접 치면 아무 회원이나 칼럼을 만들어
  //   곧바로 published 로 홈·칼럼 목록에 띄울 수 있었다. 화면과 서버의 판정이 어긋나 있었다.
  //   실제 칼럼 72편은 전부 관리자가 쓴 것을 확인하고 바꿨다 — 막혀서 곤란해질 사람이 없다.
  const user = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const id = randomId("col");
  const createdAt = resolveCreatedAt(user, body);
  // v00.127 — source_credit / source_url 칼럼 (schema-v6). NULLABLE — 누락 시 NULL.
  // v00.136 — schema-v7 cover_credit 컬럼 추가.
  await env.DB.prepare(
    `INSERT INTO user_columns (id, author_id, author_name, title, excerpt, body, category, cover_url, status, scheduled_at, read_minutes, created_at, source_credit, source_url, cover_credit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, user.id, user.name,
    assertLength(body.title || '', POST_TITLE_MAX, '제목'),
    assertLength(body.excerpt || '', 2000, '요약'),
    stripDangerousHtml(assertLength(body.body || '', POST_BODY_MAX, '본문')),
    body.category || '', body.coverUrl || '',
    body.status || 'published', body.scheduledAt || null,
    Number(body.readMinutes || 3), createdAt,
    body.sourceCredit || null, body.sourceUrl || null,
    body.coverCredit || null
  ).run();
  return { id };
};

const handleColumnPatch = async (req, env, id) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT author_id FROM user_columns WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "칼럼을 찾을 수 없습니다.");
  if (!user.isAdmin && row.author_id !== user.id) throw new HttpError(403);
  const body = await req.json().catch(() => ({}));
  const sets = []; const args = [];
  // v00.127 — sourceCredit / sourceUrl 컬럼 (schema-v6) 도 patch 가능. v00.136 — coverCredit 추가.
  for (const [k, col] of [["title","title"],["excerpt","excerpt"],["body","body"],["category","category"],["status","status"],["scheduledAt","scheduled_at"],["coverUrl","cover_url"],["readMinutes","read_minutes"],["sourceCredit","source_credit"],["sourceUrl","source_url"],["coverCredit","cover_credit"]]) {
    if (k in body) { sets.push(`${col} = ?`); args.push(body[k]); }
  }
  // v00.115 — admin 만 created_at 수정 가능 (표시 시간 조정).
  if (user.isAdmin && body.createdAt) {
    const validatedCreatedAt = resolveCreatedAt(user, body);
    sets.push("created_at = ?"); args.push(validatedCreatedAt);
  }
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE user_columns SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

const handleColumnDelete = async (req, env, id) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT author_id FROM user_columns WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404);
  if (!user.isAdmin && row.author_id !== user.id) throw new HttpError(403);
  await env.DB.prepare("DELETE FROM user_columns WHERE id = ?").bind(id).run();
  await deleteCommentsFor(env, 'column', id);
  return { ok: true };
};

// ── 에러 로그 ──
// 클라이언트가 잡은 모든 오류(인증 외 비동기 실패, 렌더링 오류, 미처리 promise 등) 를 D1 에 기록.
// 인증 없이도 기록 가능 (익명 사용자 오류도 잡기 위해).
// v00.312 — 오류 기록은 **로그인 없이 누구나** 넣을 수 있는 자리다(그래야 로그인 자체가
//   깨졌을 때도 기록이 남는다). 그런데 지금까지 자동 청소가 없었다 — 관리자가 손으로
//   '전체 삭제' 를 누르기 전까지 무한히 쌓인다. 브라우저 쪽 오류 루프 하나면
//   하루에 수만 행이 들어오고, 그러면 D1 용량이 차서 **사이트 전체가 멈춘다.**
//   page_views·audit_log·login_attempts 는 이미 같은 장치를 갖고 있었다. 여기만 빠져 있었다.
const ERROR_LOG_RETENTION_MS = 30 * 24 * 3600 * 1000;

const handleErrorLogCreate = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  const id = randomId("err");
  const user = await getCurrentUser(req, env).catch(() => null);
  await env.DB.prepare(
    `INSERT INTO error_log (id, code, status, kind, message, hint, url, user_id, user_agent, pathname, origin)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, body.code || null, body.status ? Number(body.status) : null, body.kind || null,
    String(body.message || '').slice(0, 2000), String(body.hint || '').slice(0, 1000),
    String(body.url || '').slice(0, 500),
    user?.id || null,
    String(req.headers.get('user-agent') || '').slice(0, 300),
    String(body.pathname || '').slice(0, 300),
    String(body.origin || req.headers.get('origin') || '').slice(0, 200)
  ).run();
  // GC: 1/20 확률로 30일 이전 행 삭제. created_at 이 없는 옛 스키마면 조용히 건너뛴다.
  if (Math.random() < 0.05) {
    try {
      // ⚠ ts 는 컬럼 기본값(CURRENT_TIMESTAMP)이라 'YYYY-MM-DD HH:MM:SS' 이고,
      //   코드가 넣은 값은 ISO('...T...') 다. 두 모양이 섞여 있으므로 조회 쪽(T())과
      //   **같은 방식으로 정규화해서** 비교한다. created_at 으로 지웠다면 컬럼이 없어
      //   조용히 아무것도 안 지우고 통과했을 것이다.
      const cutoff = new Date(Date.now() - ERROR_LOG_RETENTION_MS).toISOString().replace('T', ' ');
      await env.DB.prepare("DELETE FROM error_log WHERE replace(ts, 'T', ' ') < ?").bind(cutoff).run();
    } catch (e) { console.warn("[bgnj:error_log GC]", e?.message || e); }
  }
  return { id };
};

const handleErrorLogList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const limit = Math.min(Number(url.searchParams.get("limit") || 200), 500);
  const code = url.searchParams.get("code");
  const where = code ? "code = ?" : "1=1";
  const args = code ? [code] : [];
  const { results } = await env.DB.prepare(
    `SELECT * FROM error_log WHERE ${where} ORDER BY ts DESC LIMIT ?`
  ).bind(...args, limit).all();
  return { errors: results || [] };
};

const handleErrorLogClear = async (req, env) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM error_log").run();
  return { ok: true };
};

// ── 감사 로그 ──
const handleAuditCreate = async (req, env) => {
  // 2026-12-02 — 두 가지를 고쳤다. ① 로그인 회원 누구나 임의 action 을 기록할 수 있었다(발견 8) → 관리자만.
  //   ② `id` 에 문자열을 넣어 INTEGER PRIMARY KEY 와 datatype mismatch → 이 경로는 줄곧 500 이었고 프런트가 삼켰다.
  //   즉 관리자 화면의 BGNJ_AUDIT.log 는 서버에 한 번도 남지 않았다. 이제 auditWrite 로 다른 기록과 같은 모양으로 남긴다.
  const user = await requireAdmin(req, env);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "").trim().slice(0, 80);
  if (!action) throw new HttpError(400, "action 이 필요합니다.");
  await auditWrite(env, user.id, action, String(body.target || "").slice(0, 200), body.details || null, clientIp(req));
  return { ok: true };
};

// ============================================================================
// 한켠(전주 숙소) 예약 관리 (PMS) — v00.267. schema-v6-hangyeon.sql
// ============================================================================

const HK_ACTIVE_STATUSES = "('pending','confirmed','checked_in','checked_out')";

const hkNights = (checkIn, checkOut) => {
  const out = [];
  let d = new Date(checkIn + "T00:00:00Z");
  const end = new Date(checkOut + "T00:00:00Z");
  let guard = 0;
  while (d < end && guard < 366) {
    out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86400000);
    guard++;
  }
  return out;
};
const hkIsValidDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z"));
const hkGuestKey = (phone, email) => {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits) return "g-" + digits;
  const em = String(email || "").trim().toLowerCase();
  return em ? "g-" + em : null;
};

const hkMapRoomType = (r) => ({
  id: r.id, name: r.name, description: r.description || "",
  images: r.images_json ? safeJson(r.images_json, []) : [],
  quantity: r.quantity, maxOccupancy: r.max_occupancy, bedConfig: r.bed_config || "",
  amenities: r.amenities_json ? safeJson(r.amenities_json, []) : [],
  basePrice: r.base_price, weekendPrice: r.weekend_price,
  discounts: r.discounts_json ? safeJson(r.discounts_json, []) : [],
  minNights: r.min_nights, maxNights: r.max_nights, status: r.status, sortOrder: r.sort_order,
  // v00.268/v00.269 — 시간당 + 하루 단위 (객실 하나가 둘 다 가능)
  bookingType: r.booking_type || "nightly",
  openTime: r.open_time || "09:00", closeTime: r.close_time || "22:00", slotMinutes: r.slot_minutes || 60,
  hourlyEnabled: !!r.hourly_enabled, hourlyPrice: r.hourly_price, minHours: r.min_hours || 3,
  dailyEnabled: !!r.daily_enabled, dailyPrice: r.daily_price,
  // v00.284 — 주간(7박)/월간(30박) 고정 정액 상품
  weeklyEnabled: !!r.weekly_enabled, weeklyPrice: r.weekly_price,
  monthlyEnabled: !!r.monthly_enabled, monthlyPrice: r.monthly_price,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

// 시간 라벨 유틸
const hkHM = (h) => String(h).padStart(2, "0") + ":00";

// 한 객실의 (date) 시간대별 잔여 유닛. daily/nightly 는 종일 점유, hourly 는 해당 시간 점유.
const hkHourRemaining = async (env, room, date) => {
  const openH = parseInt((room.open_time || "09:00").slice(0, 2), 10);
  const closeH = parseInt((room.close_time || "22:00").slice(0, 2), 10);
  const ov = await env.DB.prepare("SELECT closed, qty_override FROM hk_availability WHERE room_type_id = ? AND date = ?").bind(room.id, date).first();
  const units = ov && ov.qty_override != null ? ov.qty_override : room.quantity;
  const closed = ov && ov.closed ? true : false;
  // 종일 점유 (daily 당일 + nightly 범위 포함)
  const dayRow = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM hk_bookings WHERE room_type_id = ? AND status IN ${HK_ACTIVE_STATUSES}
     AND ((booking_unit = 'daily' AND check_in = ?) OR (booking_unit IN ('nightly','weekly','monthly') AND check_in <= ? AND check_out > ?)
          OR (booking_unit IS NULL AND check_in <= ? AND check_out > ?))`
  ).bind(room.id, date, date, date, date, date).first();
  const dailyOcc = Number(dayRow?.c || 0);
  // 시간제 점유
  const hrRows = await env.DB.prepare(
    `SELECT slot_start, slot_end FROM hk_bookings WHERE room_type_id = ? AND check_in = ? AND status IN ${HK_ACTIVE_STATUSES} AND booking_unit = 'hourly' AND slot_start IS NOT NULL`
  ).bind(room.id, date).all();
  const hourly = hrRows.results || [];
  const hours = [];
  for (let h = openH; h < closeH; h++) {
    let occ = dailyOcc;
    for (const b of hourly) {
      const s = parseInt(b.slot_start.slice(0, 2), 10);
      const e = parseInt((b.slot_end || b.slot_start).slice(0, 2), 10);
      if (s <= h && h < e) occ += 1;
    }
    hours.push({ hour: hkHM(h), remaining: closed ? 0 : Math.max(0, units - occ), occ });
  }
  const dailyRemaining = closed ? 0 : (hours.length ? Math.min(...hours.map((x) => x.remaining)) : Math.max(0, units - dailyOcc));
  return { units, closed, openH, closeH, hours, dailyRemaining };
};

// 날짜 + n일 (YYYY-MM-DD)
const hkAddDays = (str, n) => new Date(new Date(str + "T00:00:00Z").getTime() + n * 86400000).toISOString().slice(0, 10);
// safeJson 은 파일 맨 위(공용 헬퍼)로 옮겼다 — v00.312. 여기 있던 정의는 로그를 안 남겼다.

// 한 객실타입의 [from,to) 날짜별 잔여 재고 계산 (오버부킹 방지의 핵심).
// 월 캘린더 집계용 — 날짜별 잔여(유닛 − 종일 점유). 시간제 부분점유는 dot 에 미반영(개요).
const hkRoomAvailability = async (env, roomTypeId, from, to) => {
  const rt = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
  if (!rt) return [];
  const stay = !!rt.daily_enabled;
  const ruleRows = stay ? await env.DB.prepare("SELECT * FROM hk_rate_rules WHERE active = 1 AND (room_type_id = ? OR room_type_id IS NULL)").bind(roomTypeId).all() : { results: [] };
  const rules = ruleRows.results || [];
  const ovRows = await env.DB.prepare(
    "SELECT date, closed, qty_override, price_override FROM hk_availability WHERE room_type_id = ? AND date >= ? AND date < ?"
  ).bind(roomTypeId, from, to).all();
  const ovMap = {};
  const priceOvMap = {};
  for (const o of (ovRows.results || [])) { ovMap[o.date] = o; if (o.price_override != null) priceOvMap[o.date] = o.price_override; }
  // 종일 점유 (daily 당일 + nightly/legacy 범위) + 시간제 1건이라도 있으면 부분점유로 표기.
  const bkRows = await env.DB.prepare(
    `SELECT check_in, check_out, booking_unit FROM hk_bookings
     WHERE room_type_id = ? AND status IN ${HK_ACTIVE_STATUSES} AND check_in < ? AND check_out >= ?`
  ).bind(roomTypeId, to, from).all();
  const bookings = bkRows.results || [];
  return hkNights(from, to).map((date) => {
    const ov = ovMap[date] || {};
    const qty = ov.qty_override != null ? ov.qty_override : rt.quantity;
    const closed = ov.closed ? 1 : 0;
    let dayOcc = 0;
    for (const b of bookings) {
      const u = b.booking_unit;
      // 시간제 예약도 그 날 객실 1유닛을 점유 → 숙박 재고에서 차감(보수적, 더블부킹 방지).
      if (u === "hourly") { if (b.check_in === date) dayOcc += 1; }
      else if (b.check_in <= date && date < b.check_out) dayOcc += 1; // nightly/daily 범위 점유
    }
    const price = stay ? hkNightlyPrice(rt, date, rules, priceOvMap) : null;
    return { date, qty, booked: dayOcc, remaining: closed ? 0 : Math.max(0, qty - dayOcc), closed: !!closed, price };
  });
};

// 1박 요금 결정 — price_override > rate rule(priority) > weekend > base.
const hkNightlyPrice = (rt, dateStr, rules, priceOvMap) => {
  if (priceOvMap[dateStr] != null) return priceOvMap[dateStr];
  const dow = new Date(dateStr + "T00:00:00Z").getUTCDay(); // 0=일..6=토
  let price = null, bestPri = -Infinity;
  for (const r of rules) {
    if (!r.active) continue;
    let applies = false;
    if (r.kind === "dow") { applies = safeJson(r.dow_json, []).includes(dow); }
    else if (r.start_date && r.end_date) { applies = dateStr >= r.start_date && dateStr <= r.end_date; }
    if (applies && r.price != null && r.priority >= bestPri) { price = r.price; bestPri = r.priority; }
  }
  if (price != null) return price;
  if ((dow === 5 || dow === 6) && rt.weekend_price != null) return rt.weekend_price;
  // v00.271 — 숙박 1박 요금 기준은 daily_price. 없으면 legacy base_price.
  return rt.daily_price != null ? rt.daily_price : rt.base_price;
};

// 쿠폰 적용 — { discount, label, error }.
const hkApplyCoupon = async (env, couponCode, baseAmount) => {
  if (!couponCode) return { discount: 0, label: "", error: "" };
  const c = await env.DB.prepare("SELECT * FROM hk_coupons WHERE code = ? AND active = 1").bind(String(couponCode).trim().toUpperCase()).first();
  const today = nowIso().slice(0, 10);
  if (!c) return { discount: 0, label: "", error: "유효하지 않은 쿠폰입니다." };
  if (c.starts_at && today < c.starts_at.slice(0, 10)) return { discount: 0, label: "", error: "아직 사용할 수 없는 쿠폰입니다." };
  if (c.expires_at && today > c.expires_at.slice(0, 10)) return { discount: 0, label: "", error: "만료된 쿠폰입니다." };
  if (baseAmount < (c.min_amount || 0)) return { discount: 0, label: "", error: `최소 ${c.min_amount}원 이상부터 사용 가능합니다.` };
  const discount = c.kind === "amount" ? Math.min(baseAmount, c.value) : Math.round(baseAmount * (c.value || 0) / 100);
  return { discount, label: c.label || c.code, error: "" };
};

// 회원 할인율(%) — site_content_kv.hangyeon.memberDiscount. 로그인 예약 시 적용.
const hkMemberDiscount = async (env) => {
  try {
    const row = await env.DB.prepare("SELECT data_json FROM site_content_kv WHERE section = 'hangyeon'").first();
    if (!row) return 0;
    const v = Number(safeJson(row.data_json, {}, "site_content.memberDiscount").memberDiscount);
    return isNaN(v) ? 0 : Math.max(0, Math.min(100, v));
  } catch { return 0; }
};

// 시간당 견적 — date + start('HH:00') + hours(>=min_hours). 가격 = hourly_price × hours.
const hkComputeHourly = async (env, body, isMember) => {
  const date = body.checkIn || body.date;
  const guests = Math.max(1, Number(body.guests) || 1);
  const hours = Math.max(1, Number(body.hours) || 0);
  const startH = body.slotStart ? parseInt(body.slotStart.slice(0, 2), 10) : NaN;
  if (!hkIsValidDate(date)) return { ok: false, reason: "날짜를 선택해 주세요." };
  const rtRow = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(body.roomTypeId).first();
  if (!rtRow) return { ok: false, reason: "객실을 찾을 수 없습니다." };
  if (rtRow.status !== "active") return { ok: false, reason: "현재 판매하지 않는 객실입니다." };
  if (!rtRow.hourly_enabled) return { ok: false, reason: "시간제 예약이 불가한 객실입니다." };
  const minH = rtRow.min_hours || 3;
  if (isNaN(startH)) return { ok: false, reason: "시작 시간을 선택해 주세요." };
  if (hours < minH) return { ok: false, reason: `시간제는 최소 ${minH}시간부터 예약 가능합니다.` };
  if (guests > rtRow.max_occupancy) return { ok: false, reason: `최대 ${rtRow.max_occupancy}명까지 가능합니다.` };
  const ha = await hkHourRemaining(env, hkMapRoomType(rtRow), date);
  const endH = startH + hours;
  if (endH > ha.closeH) return { ok: false, reason: "운영 종료 시간을 초과합니다." };
  for (let h = startH; h < endH; h++) {
    const slot = ha.hours.find((x) => x.hour === hkHM(h));
    if (!slot || slot.remaining < 1) return { ok: false, reason: `${hkHM(h)} 시간대 예약이 불가합니다.` };
  }
  const unitPrice = rtRow.hourly_price || 0;
  const subtotal = unitPrice * hours;
  const cp = await hkApplyCoupon(env, body.couponCode, subtotal);
  const afterCoupon = Math.max(0, subtotal - cp.discount);
  const md = isMember ? await hkMemberDiscount(env) : 0;
  const memberDiscount = md > 0 ? Math.round(afterCoupon * md / 100) : 0;
  const total = Math.max(0, afterCoupon - memberDiscount);
  return {
    ok: true, type: "hourly", unitType: "hourly", roomTypeId: body.roomTypeId, roomTypeName: rtRow.name,
    date, slotStart: hkHM(startH), slotEnd: hkHM(endH), hours, guests, unitPrice, subtotal,
    stayDiscount: 0, stayLabel: "", couponDiscount: cp.discount, couponLabel: cp.label, couponError: cp.error,
    memberDiscount, memberRate: md, total, nights: 0,
  };
};

// 하루(전일) 견적 — date. 가격 = daily_price.
// 예약 삽입 직후 더블부킹 재검증 (D1 트랜잭션/락 부재 보완). 점유가 수량을 넘으면 true.
const hkConflict = async (env, roomTypeId, unit, checkIn, checkOut, slotStart, slotEnd) => {
  const rtRow = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
  if (!rtRow) return false;
  if (unit === "hourly") {
    if (!slotStart || !slotEnd) return false;
    const ha = await hkHourRemaining(env, hkMapRoomType(rtRow), checkIn);
    const sH = parseInt(slotStart.slice(0, 2), 10), eH = parseInt(slotEnd.slice(0, 2), 10);
    return ha.hours.some((x) => { const h = parseInt(x.hour.slice(0, 2), 10); return h >= sH && h < eH && x.occ > ha.units; });
  }
  const av = await hkRoomAvailability(env, roomTypeId, checkIn, checkOut);
  return av.some((a) => a.booked > a.qty);
};

// 숙박 견적 — 박별 요금 + 연박할인 + 쿠폰. ok=false 면 reason 반환.
const hkComputeStay = async (env, roomTypeId, checkIn, checkOut, rooms, couponCode, isMember) => {
  if (!hkIsValidDate(checkIn) || !hkIsValidDate(checkOut)) return { ok: false, reason: "날짜 형식이 올바르지 않습니다." };
  if (checkOut <= checkIn) return { ok: false, reason: "체크아웃은 체크인보다 뒤여야 합니다." };
  const rtRow = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
  if (!rtRow) return { ok: false, reason: "객실을 찾을 수 없습니다." };
  if (rtRow.status !== "active") return { ok: false, reason: "현재 판매하지 않는 객실입니다." };
  if (!rtRow.daily_enabled) return { ok: false, reason: "숙박 예약이 불가한 객실입니다." };
  const rt = hkMapRoomType(rtRow);
  const nightsArr = hkNights(checkIn, checkOut);
  const nights = nightsArr.length;
  const roomCount = Math.max(1, Number(rooms) || 1);
  if (nights < rt.minNights) return { ok: false, reason: `최소 ${rt.minNights}박부터 예약 가능합니다.` };
  if (nights > rt.maxNights) return { ok: false, reason: `최대 ${rt.maxNights}박까지 예약 가능합니다.` };
  // 재고 체크
  const avail = await hkRoomAvailability(env, roomTypeId, checkIn, checkOut);
  for (const a of avail) {
    if (a.closed) return { ok: false, reason: `${a.date} 은(는) 판매하지 않습니다.` };
    if (a.remaining < roomCount) return { ok: false, reason: `${a.date} 객실이 부족합니다 (잔여 ${a.remaining}).` };
  }
  // 요금
  const ruleRows = await env.DB.prepare(
    "SELECT * FROM hk_rate_rules WHERE active = 1 AND (room_type_id = ? OR room_type_id IS NULL)"
  ).bind(roomTypeId).all();
  const rules = ruleRows.results || [];
  const ovRows = await env.DB.prepare(
    "SELECT date, price_override FROM hk_availability WHERE room_type_id = ? AND date >= ? AND date < ?"
  ).bind(roomTypeId, checkIn, checkOut).all();
  const priceOvMap = {};
  for (const o of (ovRows.results || [])) if (o.price_override != null) priceOvMap[o.date] = o.price_override;
  const perNight = nightsArr.map((date) => ({ date, price: hkNightlyPrice(rtRow, date, rules, priceOvMap) }));
  const oneRoom = perNight.reduce((s, n) => s + (n.price || 0), 0);
  const subtotal = oneRoom * roomCount;
  // 연박/장기 할인
  let stayDiscount = 0, stayLabel = "";
  const discs = (rt.discounts || []).filter((d) => Number(d.minNights) <= nights).sort((a, b) => Number(b.minNights) - Number(a.minNights));
  if (discs.length) { stayDiscount = Math.round(subtotal * (Number(discs[0].percent) || 0) / 100); stayLabel = discs[0].label || `${discs[0].minNights}박 이상 할인`; }
  // 쿠폰
  let couponDiscount = 0, couponLabel = "", couponError = "";
  const afterStay = subtotal - stayDiscount;
  if (couponCode) {
    const c = await env.DB.prepare("SELECT * FROM hk_coupons WHERE code = ? AND active = 1").bind(String(couponCode).trim().toUpperCase()).first();
    const today = nowIso().slice(0, 10);
    if (!c) couponError = "유효하지 않은 쿠폰입니다.";
    else if (c.starts_at && today < c.starts_at.slice(0, 10)) couponError = "아직 사용할 수 없는 쿠폰입니다.";
    else if (c.expires_at && today > c.expires_at.slice(0, 10)) couponError = "만료된 쿠폰입니다.";
    else if (afterStay < (c.min_amount || 0)) couponError = `최소 ${c.min_amount}원 이상부터 사용 가능합니다.`;
    else {
      couponDiscount = c.kind === "amount" ? Math.min(afterStay, c.value) : Math.round(afterStay * (c.value || 0) / 100);
      couponLabel = c.label || c.code;
    }
  }
  const afterDisc = Math.max(0, subtotal - stayDiscount - couponDiscount);
  const md = isMember ? await hkMemberDiscount(env) : 0;
  const memberDiscount = md > 0 ? Math.round(afterDisc * md / 100) : 0;
  const total = Math.max(0, afterDisc - memberDiscount);
  return {
    ok: true, type: "nightly", unitType: "nightly", roomTypeId, roomTypeName: rt.name,
    checkIn, checkOut, nights, rooms: roomCount,
    perNight, subtotal, stayDiscount, stayLabel, couponDiscount, couponLabel, couponError,
    memberDiscount, memberRate: md, total,
  };
};

// 주간(7박)/월간(30박) 고정 정액 상품 견적. 시작일만 받고 종료일·박수는 자동.
// 정액 = weekly_price / monthly_price. 쿠폰·회원할인만 위에 적용(주말가·rate rule·연박할인 미적용).
const HK_FIXED_NIGHTS = { weekly: 7, monthly: 30 };
const hkComputeFixed = async (env, roomTypeId, unit, checkIn, rooms, couponCode, isMember) => {
  const nightsN = HK_FIXED_NIGHTS[unit];
  if (!nightsN) return { ok: false, reason: "알 수 없는 상품입니다." };
  const unitKo = unit === "weekly" ? "주간" : "월간";
  if (!hkIsValidDate(checkIn)) return { ok: false, reason: "날짜 형식이 올바르지 않습니다." };
  const rtRow = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
  if (!rtRow) return { ok: false, reason: "객실을 찾을 수 없습니다." };
  if (rtRow.status !== "active") return { ok: false, reason: "현재 판매하지 않는 객실입니다." };
  const enabled = unit === "weekly" ? rtRow.weekly_enabled : rtRow.monthly_enabled;
  const flat = unit === "weekly" ? rtRow.weekly_price : rtRow.monthly_price;
  if (!enabled) return { ok: false, reason: `${unitKo} 예약이 불가한 객실입니다.` };
  if (flat == null || flat <= 0) return { ok: false, reason: `${unitKo} 요금이 설정되지 않았습니다.` };
  const checkOut = hkAddDays(checkIn, nightsN);
  const roomCount = Math.max(1, Number(rooms) || 1);
  // 재고 체크 (N박 연속 점유)
  const avail = await hkRoomAvailability(env, roomTypeId, checkIn, checkOut);
  for (const a of avail) {
    if (a.closed) return { ok: false, reason: `${a.date} 은(는) 판매하지 않습니다.` };
    if (a.remaining < roomCount) return { ok: false, reason: `${a.date} 객실이 부족합니다 (잔여 ${a.remaining}).` };
  }
  const subtotal = flat * roomCount;
  // 쿠폰
  let couponDiscount = 0, couponLabel = "", couponError = "";
  if (couponCode) {
    const c = await env.DB.prepare("SELECT * FROM hk_coupons WHERE code = ? AND active = 1").bind(String(couponCode).trim().toUpperCase()).first();
    const today = nowIso().slice(0, 10);
    if (!c) couponError = "유효하지 않은 쿠폰입니다.";
    else if (c.starts_at && today < c.starts_at.slice(0, 10)) couponError = "아직 사용할 수 없는 쿠폰입니다.";
    else if (c.expires_at && today > c.expires_at.slice(0, 10)) couponError = "만료된 쿠폰입니다.";
    else if (subtotal < (c.min_amount || 0)) couponError = `최소 ${c.min_amount}원 이상부터 사용 가능합니다.`;
    else { couponDiscount = c.kind === "amount" ? Math.min(subtotal, c.value) : Math.round(subtotal * (c.value || 0) / 100); couponLabel = c.label || c.code; }
  }
  const afterDisc = Math.max(0, subtotal - couponDiscount);
  const md = isMember ? await hkMemberDiscount(env) : 0;
  const memberDiscount = md > 0 ? Math.round(afterDisc * md / 100) : 0;
  const total = Math.max(0, afterDisc - memberDiscount);
  return {
    ok: true, type: unit, unitType: unit, roomTypeId, roomTypeName: rtRow.name,
    checkIn, checkOut, nights: nightsN, rooms: roomCount,
    subtotal, stayDiscount: 0, stayLabel: "", couponDiscount, couponLabel, couponError,
    memberDiscount, memberRate: md, total,
  };
};

// ── 공개/사용자 ──
const handleHkRoomTypesList = async (req, env) => {
  const url = new URL(req.url);
  const includeAll = url.searchParams.get("includeAll") === "1";
  let user = null; try { user = await getCurrentUser(req, env); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  const all = includeAll && user?.isAdmin;
  const { results } = await env.DB.prepare(
    `SELECT * FROM hk_room_types ${all ? "" : "WHERE status = 'active'"} ORDER BY sort_order ASC, created_at ASC`
  ).all();
  return { roomTypes: (results || []).map(hkMapRoomType) };
};

const handleHkAvailability = async (req, env) => {
  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const roomTypeId = url.searchParams.get("roomTypeId");
  if (!hkIsValidDate(from) || !hkIsValidDate(to) || to <= from) throw new HttpError(400, "from/to 날짜가 올바르지 않습니다.");
  if (hkNights(from, to).length > 92) throw new HttpError(400, "조회 범위는 최대 92일입니다.");
  let rts;
  if (roomTypeId) {
    const r = await env.DB.prepare("SELECT id, name FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
    rts = r ? [r] : [];
  } else {
    const { results } = await env.DB.prepare("SELECT id, name FROM hk_room_types WHERE status = 'active' ORDER BY sort_order ASC").all();
    rts = results || [];
  }
  const out = {};
  for (const rt of rts) out[rt.id] = await hkRoomAvailability(env, rt.id, from, to);
  return { from, to, availability: out };
};

// 이용 단위별 견적 라우팅 (hourly | nightly 범위). isMember=로그인 회원이면 회원가 적용.
const hkQuoteFor = async (env, body, isMember) => {
  if (body.unit === "hourly") return await hkComputeHourly(env, body, isMember);
  if (body.unit === "weekly" || body.unit === "monthly") return await hkComputeFixed(env, body.roomTypeId, body.unit, body.checkIn, body.rooms, body.couponCode, isMember);
  return await hkComputeStay(env, body.roomTypeId, body.checkIn, body.checkOut, body.rooms, body.couponCode, isMember);
};

// 객실+날짜 시간대별 잔여 + 하루 가능 여부 (예약 모달용).
const handleHkSlots = async (req, env) => {
  const url = new URL(req.url);
  const roomTypeId = url.searchParams.get("roomTypeId");
  const date = url.searchParams.get("date");
  if (!roomTypeId || !hkIsValidDate(date)) throw new HttpError(400, "roomTypeId/date 필요");
  const rtRow = await env.DB.prepare("SELECT * FROM hk_room_types WHERE id = ?").bind(roomTypeId).first();
  if (!rtRow) throw new HttpError(404, "객실을 찾을 수 없습니다.");
  const rt = hkMapRoomType(rtRow);
  const ha = await hkHourRemaining(env, rt, date);
  return {
    date, open: rt.openTime, close: rt.closeTime, minHours: rt.minHours,
    hourlyEnabled: rt.hourlyEnabled, hourlyPrice: rt.hourlyPrice,
    dailyEnabled: rt.dailyEnabled, dailyPrice: rt.dailyPrice, dailyRemaining: ha.dailyRemaining,
    hours: ha.hours,
  };
};

// 선택 기간(체크인~체크아웃)의 예약 가능 객실 목록.
const handleHkDay = async (req, env) => {
  const url = new URL(req.url);
  const from = url.searchParams.get("from") || url.searchParams.get("date");
  const to = url.searchParams.get("to") || (hkIsValidDate(from) ? hkAddDays(from, 1) : null);
  if (!hkIsValidDate(from) || !hkIsValidDate(to)) throw new HttpError(400, "from/to 필요");
  const nights = Math.max(1, hkNights(from, to).length);
  const { results } = await env.DB.prepare("SELECT * FROM hk_room_types WHERE status = 'active' ORDER BY sort_order ASC, created_at ASC").all();
  const rooms = [];
  for (const r of (results || [])) {
    const rt = hkMapRoomType(r);
    // 숙박: 기간 견적으로 가능여부 + 총액
    let stayAvailable = false, stayTotal = 0;
    if (rt.dailyEnabled) {
      const q = await hkComputeStay(env, rt.id, from, to, 1, null);
      stayAvailable = !!q.ok; stayTotal = q.ok ? q.total : 0;
    }
    // 시간제: 체크인 당일 가능여부
    let hourlyAvailable = false;
    if (rt.hourlyEnabled) { const ha = await hkHourRemaining(env, rt, from); hourlyAvailable = ha.hours.some((h) => h.remaining >= 1); }
    // 주간/월간: 체크인일 기준 7/30박 고정 가능여부 + 정액
    let weeklyAvailable = false, weeklyTotal = 0;
    if (rt.weeklyEnabled) { const q = await hkComputeFixed(env, rt.id, "weekly", from, 1, null); weeklyAvailable = !!q.ok; weeklyTotal = q.ok ? q.total : 0; }
    let monthlyAvailable = false, monthlyTotal = 0;
    if (rt.monthlyEnabled) { const q = await hkComputeFixed(env, rt.id, "monthly", from, 1, null); monthlyAvailable = !!q.ok; monthlyTotal = q.ok ? q.total : 0; }
    rooms.push({ ...rt, nights, stayAvailable, stayTotal, dayHourlyAvailable: hourlyAvailable, dayDailyAvailable: stayAvailable, weeklyAvailable, weeklyTotal, monthlyAvailable, monthlyTotal });
  }
  return { from, to, nights, rooms };
};

const handleHkQuote = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  let user = null; try { user = await getCurrentUser(req, env); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  return await hkQuoteFor(env, body, !!user);
};

const handleHkBookingCreate = async (req, env) => {
  const body = await req.json().catch(() => ({}));
  let user = null; try { user = await getCurrentUser(req, env); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  const name = String(body.name || user?.name || "").trim();
  const email = String(body.email || user?.email || "").trim();
  const phone = String(body.phone || "").trim();
  if (!name || (!email && !phone)) throw new HttpError(400, "이름과 연락처(이메일 또는 전화)를 입력해 주세요.");
  // 블랙리스트 차단
  const gkey = hkGuestKey(phone, email);
  if (gkey) {
    const g = await env.DB.prepare("SELECT blacklist FROM hk_guests WHERE id = ?").bind(gkey).first();
    if (g && g.blacklist) throw new HttpError(403, "예약이 제한된 고객입니다. 숙소로 문의해 주세요.");
  }
  const q = await hkQuoteFor(env, body, !!user);
  if (!q.ok) throw new HttpError(409, q.reason);
  const unit = q.unitType || "nightly"; // hourly | nightly
  const isHourly = unit === "hourly";
  const id = randomId("hkb");
  const code = "HK-" + randomId("").slice(0, 6).toUpperCase();
  const guests = Math.max(1, Number(body.guests) || 1);
  const rooms = isHourly ? 1 : Math.max(1, Number(body.rooms) || 1);
  const checkIn = isHourly ? q.date : (q.checkIn || body.checkIn);
  const checkOut = isHourly ? q.date : (q.checkOut || body.checkOut); // weekly/monthly 는 종료일 자동(q.checkOut)
  await env.DB.prepare(
    `INSERT INTO hk_bookings (id, code, room_type_id, user_id, guest_name, guest_email, guest_phone,
       check_in, check_out, nights, rooms, guests, total_price, coupon_code, status, payment_status, guest_request, cash_receipt, slot_start, slot_end, booking_unit)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'unpaid', ?, ?, ?, ?, ?)`
  ).bind(id, code, body.roomTypeId, user?.id || null, name, email, phone,
    checkIn, checkOut, q.nights, rooms, guests, q.total,
    q.couponDiscount > 0 ? String(body.couponCode || "").trim().toUpperCase() : null,
    String(body.request || "").slice(0, 1000), String(body.cashReceipt || ""),
    isHourly ? q.slotStart : null, isHourly ? q.slotEnd : null, unit).run();
  // 트랜잭션 부재 보완 — 삽입 직후 재검증해 동시예약 더블부킹이면 롤백(삭제).
  if (await hkConflict(env, body.roomTypeId, unit, checkIn, checkOut, q.slotStart, q.slotEnd)) {
    await env.DB.prepare("DELETE FROM hk_bookings WHERE id = ?").bind(id).run();
    throw new HttpError(409, "방금 다른 예약이 접수되어 마감되었습니다. 다른 날짜·시간을 선택해 주세요.");
  }
  const detail = isHourly ? `${q.date} ${q.slotStart}~${q.slotEnd} (${q.hours}시간) / ${q.total}원`
    : `${q.nights}박 ${rooms}실 / ${q.total}원`;
  await hkLog(env, id, "created", detail, user?.id ? (user.email || "guest") : "guest");
  // 고객 upsert
  if (gkey) {
    await env.DB.prepare(
      `INSERT INTO hk_guests (id, name, email, phone) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, phone = excluded.phone, updated_at = excluded.created_at`
    ).bind(gkey, name, email, phone).run();
  }
  // 관리자 알림
  try {
    const admins = await env.DB.prepare("SELECT id FROM users WHERE grade_id = 'admin'").all();
    for (const a of (admins.results || [])) {
      await insertNotification(env, { userId: a.id, type: "hangyeon_new", message: `새 한켠 예약: ${q.roomTypeName} ${isHourly ? q.date + " " + q.slotStart : checkIn + "~" + checkOut}`, fromName: name });
    }
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
  return { ok: true, booking: { id, code, status: "pending", total: q.total, nights: q.nights } };
};

const hkLog = async (env, bookingId, action, detail, actor) => {
  try {
    await env.DB.prepare(
      "INSERT INTO hk_booking_log (id, booking_id, action, detail, actor) VALUES (?, ?, ?, ?, ?)"
    ).bind(randomId("hkl"), bookingId, action || "", detail || "", actor || "").run();
  } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); }
};

const hkMapBooking = (r) => ({
  id: r.id, code: r.code, roomTypeId: r.room_type_id, roomTypeName: r.room_type_name || "",
  userId: r.user_id, name: r.guest_name, email: r.guest_email, phone: r.guest_phone,
  checkIn: r.check_in, checkOut: r.check_out, nights: r.nights, rooms: r.rooms, guests: r.guests,
  totalPrice: r.total_price, couponCode: r.coupon_code, status: r.status,
  paymentStatus: r.payment_status, paidAmount: r.paid_amount, memo: r.memo || "", guestRequest: r.guest_request || "",
  roomAssignment: r.room_assignment || "", housekeeping: r.housekeeping || "", cashReceipt: r.cash_receipt || "",
  slotStart: r.slot_start || "", slotEnd: r.slot_end || "", bookingUnit: r.booking_unit || (r.slot_start ? "hourly" : "nightly"),
  createdAt: r.created_at, updatedAt: r.updated_at, cancelledAt: r.cancelled_at,
  checkedInAt: r.checked_in_at, checkedOutAt: r.checked_out_at,
});

const handleHkMyBookings = async (req, env) => {
  const user = await requireUser(req, env);
  const { results } = await env.DB.prepare(
    `SELECT b.*, rt.name AS room_type_name FROM hk_bookings b LEFT JOIN hk_room_types rt ON rt.id = b.room_type_id
     WHERE b.user_id = ? ORDER BY b.created_at DESC`
  ).bind(user.id).all();
  return { bookings: (results || []).map(hkMapBooking) };
};

const handleHkBookingCancel = async (req, env, id) => {
  const user = await requireUser(req, env);
  const row = await env.DB.prepare("SELECT id, user_id, status FROM hk_bookings WHERE id = ?").bind(id).first();
  if (!row) throw new HttpError(404, "예약을 찾을 수 없습니다.");
  if (!user.isAdmin && row.user_id !== user.id) throw new HttpError(403, "본인 예약만 취소할 수 있습니다.");
  if (["checked_in", "checked_out"].includes(row.status)) throw new HttpError(409, "이미 체크인된 예약은 취소할 수 없습니다.");
  await env.DB.prepare("UPDATE hk_bookings SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), id).run();
  await hkLog(env, id, "cancel", "예약 취소", user.isAdmin ? (user.email || "admin") : "guest");
  return { ok: true };
};

// ── 관리자: 객실 타입 ──
const handleHkRoomTypeCreate = async (req, env) => {
  const admin = await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const id = b.id || randomId("hkrt");
  await env.DB.prepare(
    `INSERT INTO hk_room_types (id, name, description, images_json, quantity, max_occupancy, bed_config, amenities_json,
       base_price, weekend_price, discounts_json, min_nights, max_nights, status, sort_order, updated_at,
       booking_type, open_time, close_time, slot_minutes,
       hourly_enabled, hourly_price, min_hours, daily_enabled, daily_price,
       weekly_enabled, weekly_price, monthly_enabled, monthly_price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, b.name || "새 객실", b.description || "", JSON.stringify(b.images || []),
    Math.max(0, Number(b.quantity) || 1), Math.max(1, Number(b.maxOccupancy) || 2), b.bedConfig || "",
    JSON.stringify(b.amenities || []), Math.max(0, Number(b.basePrice) || 0),
    b.weekendPrice != null && b.weekendPrice !== "" ? Math.max(0, Number(b.weekendPrice)) : null,
    JSON.stringify(b.discounts || []), Math.max(1, Number(b.minNights) || 1), Math.max(1, Number(b.maxNights) || 30),
    b.status === "inactive" ? "inactive" : "active", Number(b.sortOrder) || 0, nowIso(),
    b.bookingType === "timeslot" ? "timeslot" : "nightly", b.openTime || "09:00", b.closeTime || "22:00", Math.max(15, Number(b.slotMinutes) || 60),
    b.hourlyEnabled ? 1 : 0, b.hourlyPrice != null && b.hourlyPrice !== "" ? Math.max(0, Number(b.hourlyPrice)) : null, Math.max(1, Number(b.minHours) || 3),
    b.dailyEnabled ? 1 : 0, b.dailyPrice != null && b.dailyPrice !== "" ? Math.max(0, Number(b.dailyPrice)) : null,
    b.weeklyEnabled ? 1 : 0, b.weeklyPrice != null && b.weeklyPrice !== "" ? Math.max(0, Number(b.weeklyPrice)) : null,
    b.monthlyEnabled ? 1 : 0, b.monthlyPrice != null && b.monthlyPrice !== "" ? Math.max(0, Number(b.monthlyPrice)) : null).run();
  await auditWrite(env, admin.email, "hangyeon.roomType.create", `hkrt:${id}`);
  return { id };
};
const handleHkRoomTypePatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const map = {
    name: "name", description: "description", quantity: "quantity", maxOccupancy: "max_occupancy",
    bedConfig: "bed_config", basePrice: "base_price", weekendPrice: "weekend_price",
    minNights: "min_nights", maxNights: "max_nights", status: "status", sortOrder: "sort_order",
    bookingType: "booking_type", openTime: "open_time", closeTime: "close_time", slotMinutes: "slot_minutes",
    hourlyEnabled: "hourly_enabled", hourlyPrice: "hourly_price", minHours: "min_hours", dailyEnabled: "daily_enabled", dailyPrice: "daily_price",
    weeklyEnabled: "weekly_enabled", weeklyPrice: "weekly_price", monthlyEnabled: "monthly_enabled", monthlyPrice: "monthly_price",
  };
  const sets = [], args = [];
  for (const k in map) if (k in b) {
    let v = b[k];
    if (k === "weekendPrice" || k === "hourlyPrice" || k === "dailyPrice" || k === "weeklyPrice" || k === "monthlyPrice") v = (v === "" || v == null) ? null : Math.max(0, Number(v));
    if (k === "openTime" || k === "closeTime") v = v || null;
    if (k === "slotMinutes") v = Math.max(15, Number(v) || 60);
    if (k === "minHours") v = Math.max(1, Number(v) || 3);
    if (k === "hourlyEnabled" || k === "dailyEnabled" || k === "weeklyEnabled" || k === "monthlyEnabled") v = v ? 1 : 0;
    sets.push(`${map[k]} = ?`); args.push(v);
  }
  if ("images" in b) { sets.push("images_json = ?"); args.push(JSON.stringify(b.images || [])); }
  if ("amenities" in b) { sets.push("amenities_json = ?"); args.push(JSON.stringify(b.amenities || [])); }
  if ("discounts" in b) { sets.push("discounts_json = ?"); args.push(JSON.stringify(b.discounts || [])); }
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE hk_room_types SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};
const handleHkRoomTypeDelete = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM hk_room_types WHERE id = ?").bind(id).run();
  await auditWrite(env, admin.email, "hangyeon.roomType.delete", `hkrt:${id}`);
  return { ok: true };
};

// ── 관리자: 요금 규칙 ──
const handleHkRateRulesList = async (req, env) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare("SELECT * FROM hk_rate_rules ORDER BY priority DESC, created_at DESC").all();
  return { rules: (results || []).map((r) => ({ id: r.id, roomTypeId: r.room_type_id, kind: r.kind, label: r.label, startDate: r.start_date, endDate: r.end_date, dow: safeJson(r.dow_json, []), price: r.price, priority: r.priority, active: !!r.active })) };
};
const handleHkRateRuleCreate = async (req, env) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const id = randomId("hkrr");
  await env.DB.prepare(
    `INSERT INTO hk_rate_rules (id, room_type_id, kind, label, start_date, end_date, dow_json, price, priority, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, b.roomTypeId || null, b.kind || "season", b.label || "", b.startDate || null, b.endDate || null,
    JSON.stringify(b.dow || []), b.price != null ? Number(b.price) : null, Number(b.priority) || 0, b.active === false ? 0 : 1).run();
  return { id };
};
const handleHkRateRulePatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const map = { roomTypeId: "room_type_id", kind: "kind", label: "label", startDate: "start_date", endDate: "end_date", price: "price", priority: "priority" };
  const sets = [], args = [];
  for (const k in map) if (k in b) { sets.push(`${map[k]} = ?`); args.push(b[k] === "" ? null : b[k]); }
  if ("dow" in b) { sets.push("dow_json = ?"); args.push(JSON.stringify(b.dow || [])); }
  if ("active" in b) { sets.push("active = ?"); args.push(b.active ? 1 : 0); }
  if (!sets.length) return { ok: true };
  args.push(id);
  await env.DB.prepare(`UPDATE hk_rate_rules SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};
const handleHkRateRuleDelete = async (req, env, id) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM hk_rate_rules WHERE id = ?").bind(id).run();
  return { ok: true };
};

// ── 관리자: 쿠폰 ──
const handleHkCouponsList = async (req, env) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare("SELECT * FROM hk_coupons ORDER BY created_at DESC").all();
  return { coupons: (results || []).map((c) => ({ code: c.code, label: c.label, kind: c.kind, value: c.value, minAmount: c.min_amount, startsAt: c.starts_at, expiresAt: c.expires_at, active: !!c.active })) };
};
const handleHkCouponUpsert = async (req, env) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const code = String(b.code || "").trim().toUpperCase();
  if (!code) throw new HttpError(400, "쿠폰 코드를 입력해 주세요.");
  await env.DB.prepare(
    `INSERT INTO hk_coupons (code, label, kind, value, min_amount, starts_at, expires_at, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET label=excluded.label, kind=excluded.kind, value=excluded.value,
       min_amount=excluded.min_amount, starts_at=excluded.starts_at, expires_at=excluded.expires_at, active=excluded.active`
  ).bind(code, b.label || "", b.kind === "amount" ? "amount" : "percent", Math.max(0, Number(b.value) || 0),
    Math.max(0, Number(b.minAmount) || 0), b.startsAt || null, b.expiresAt || null, b.active === false ? 0 : 1).run();
  return { code };
};
const handleHkCouponDelete = async (req, env, code) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM hk_coupons WHERE code = ?").bind(String(code).toUpperCase()).run();
  return { ok: true };
};

// ── 관리자: 재고/판매 오버라이드 (단건 + 범위 일괄) ──
const handleHkAvailabilitySet = async (req, env) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const roomTypeId = b.roomTypeId;
  if (!roomTypeId) throw new HttpError(400, "roomTypeId 필요");
  const from = b.from || b.date;
  const to = b.to || b.date;
  if (!hkIsValidDate(from) || !hkIsValidDate(to)) throw new HttpError(400, "날짜 형식 오류");
  const dates = b.to && b.to !== b.from ? hkNights(from, new Date(new Date(to + "T00:00:00Z").getTime() + 86400000).toISOString().slice(0, 10)) : [from];
  for (const date of dates) {
    await env.DB.prepare(
      `INSERT INTO hk_availability (id, room_type_id, date, closed, qty_override, price_override, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_type_id, date) DO UPDATE SET closed=excluded.closed, qty_override=excluded.qty_override, price_override=excluded.price_override, note=excluded.note`
    ).bind(randomId("hka"), roomTypeId, date, b.closed ? 1 : 0,
      b.qtyOverride === "" || b.qtyOverride == null ? null : Number(b.qtyOverride),
      b.priceOverride === "" || b.priceOverride == null ? null : Number(b.priceOverride), b.note || "").run();
  }
  return { ok: true, count: dates.length };
};

// ── 관리자: 예약 목록/수정/결제/이력 ──
const handleHkBookingsList = async (req, env) => {
  await requireAdmin(req, env);
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const where = [], args = [];
  if (status) { where.push("b.status = ?"); args.push(status); }
  if (hkIsValidDate(from)) { where.push("b.check_out > ?"); args.push(from); }
  if (hkIsValidDate(to)) { where.push("b.check_in < ?"); args.push(to); }
  const { results } = await env.DB.prepare(
    `SELECT b.*, rt.name AS room_type_name FROM hk_bookings b LEFT JOIN hk_room_types rt ON rt.id = b.room_type_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY b.check_in ASC, b.created_at DESC LIMIT 500`
  ).bind(...args).all();
  return { bookings: (results || []).map(hkMapBooking) };
};
const handleHkBookingPatch = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const before = await env.DB.prepare("SELECT * FROM hk_bookings WHERE id = ?").bind(id).first();
  if (!before) throw new HttpError(404, "예약을 찾을 수 없습니다.");
  const map = { status: "status", paymentStatus: "payment_status", paidAmount: "paid_amount", memo: "memo", roomAssignment: "room_assignment", housekeeping: "housekeeping", guestRequest: "guest_request" };
  const sets = [], args = [];
  for (const k in map) if (k in b) { sets.push(`${map[k]} = ?`); args.push(b[k]); }
  if (b.status === "checked_in" && before.status !== "checked_in") { sets.push("checked_in_at = ?"); args.push(nowIso()); }
  if (b.status === "checked_out" && before.status !== "checked_out") {
    sets.push("checked_out_at = ?"); args.push(nowIso());
    // 방문 횟수 +1
    const gkey = hkGuestKey(before.guest_phone, before.guest_email);
    if (gkey) { try { await env.DB.prepare("UPDATE hk_guests SET visits = visits + 1, updated_at = ? WHERE id = ?").bind(nowIso(), gkey).run(); } catch (e) { console.warn("[bgnj:best-effort]", e?.message || e); } }
  }
  if (b.status === "cancelled" && before.status !== "cancelled") { sets.push("cancelled_at = ?"); args.push(nowIso()); }
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE hk_bookings SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  if (b.status && b.status !== before.status) {
    await hkLog(env, id, "status", `${before.status} → ${b.status}`, admin.email);
    if (before.user_id) {
      const msgMap = { confirmed: "한켠 예약이 확정되었습니다.", cancelled: "한켠 예약이 취소되었습니다.", checked_in: "체크인 처리되었습니다.", checked_out: "체크아웃 처리되었습니다. 이용해 주셔서 감사합니다.", no_show: "예약이 노쇼 처리되었습니다." };
      if (msgMap[b.status]) await insertNotification(env, { userId: before.user_id, type: "hangyeon_" + b.status, message: msgMap[b.status], fromName: "한켠" });
    }
  }
  if ("memo" in b && b.memo !== before.memo) await hkLog(env, id, "memo", "메모 수정", admin.email);
  return { ok: true };
};
const handleHkBookingLog = async (req, env, id) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare("SELECT * FROM hk_booking_log WHERE booking_id = ? ORDER BY created_at DESC").bind(id).all();
  return { log: (results || []).map((r) => ({ id: r.id, action: r.action, detail: r.detail, actor: r.actor, createdAt: r.created_at })) };
};
const handleHkPaymentAdd = async (req, env, id) => {
  const admin = await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const booking = await env.DB.prepare("SELECT total_price, paid_amount FROM hk_bookings WHERE id = ?").bind(id).first();
  if (!booking) throw new HttpError(404, "예약을 찾을 수 없습니다.");
  const amount = Number(b.amount) || 0;
  if (!amount) throw new HttpError(400, "금액을 입력해 주세요.");
  const kind = amount < 0 ? "refund" : "payment";
  await env.DB.prepare(
    "INSERT INTO hk_payments (id, booking_id, amount, method, kind, memo, actor) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(randomId("hkp"), id, amount, b.method || "bank", kind, b.memo || "", admin.email).run();
  const paid = Math.max(0, (booking.paid_amount || 0) + amount);
  let pstatus = "unpaid";
  if (paid <= 0) pstatus = "unpaid";
  else if (paid >= (booking.total_price || 0)) pstatus = "paid";
  else pstatus = "partial";
  // 환불로 0 미만 의도 → refunded 표기
  const anyRefund = await env.DB.prepare("SELECT COUNT(*) AS c FROM hk_payments WHERE booking_id = ? AND kind = 'refund'").bind(id).first();
  if (paid <= 0 && Number(anyRefund?.c || 0) > 0) pstatus = "refunded";
  await env.DB.prepare("UPDATE hk_bookings SET paid_amount = ?, payment_status = ?, updated_at = ? WHERE id = ?").bind(paid, pstatus, nowIso(), id).run();
  await hkLog(env, id, "payment", `${kind === "refund" ? "환불" : "입금"} ${amount}원 (누적 ${paid})`, admin.email);
  return { ok: true, paidAmount: paid, paymentStatus: pstatus };
};
const handleHkPaymentsList = async (req, env, id) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare("SELECT * FROM hk_payments WHERE booking_id = ? ORDER BY created_at DESC").bind(id).all();
  return { payments: (results || []).map((r) => ({ id: r.id, amount: r.amount, method: r.method, kind: r.kind, memo: r.memo, actor: r.actor, createdAt: r.created_at })) };
};

// ── 관리자: 고객 ──
const handleHkGuestsList = async (req, env) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare(
    `SELECT g.*, (SELECT COUNT(*) FROM hk_bookings b WHERE (b.guest_phone != '' AND ('g-' || REPLACE(REPLACE(REPLACE(b.guest_phone,'-',''),' ',''),'+','')) = g.id)) AS booking_count
     FROM hk_guests g ORDER BY g.vip DESC, g.visits DESC, g.updated_at DESC LIMIT 500`
  ).all();
  return { guests: (results || []).map((r) => ({ id: r.id, name: r.name, email: r.email, phone: r.phone, visits: r.visits, vip: !!r.vip, blacklist: !!r.blacklist, note: r.note || "", bookingCount: Number(r.booking_count || 0), createdAt: r.created_at })) };
};
const handleHkGuestPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const sets = [], args = [];
  if ("vip" in b) { sets.push("vip = ?"); args.push(b.vip ? 1 : 0); }
  if ("blacklist" in b) { sets.push("blacklist = ?"); args.push(b.blacklist ? 1 : 0); }
  if ("note" in b) { sets.push("note = ?"); args.push(b.note || ""); }
  if (!sets.length) return { ok: true };
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE hk_guests SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};

// ── 관리자: 물리 객실 단위 (운영) ──
const handleHkUnitsList = async (req, env) => {
  await requireAdmin(req, env);
  const { results } = await env.DB.prepare(
    `SELECT u.*, rt.name AS room_type_name FROM hk_room_units u LEFT JOIN hk_room_types rt ON rt.id = u.room_type_id ORDER BY rt.sort_order ASC, u.unit_no ASC`
  ).all();
  return { units: (results || []).map((r) => ({ id: r.id, roomTypeId: r.room_type_id, roomTypeName: r.room_type_name || "", unitNo: r.unit_no, status: r.status, note: r.note || "", updatedAt: r.updated_at })) };
};
const handleHkUnitCreate = async (req, env) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const id = randomId("hku");
  await env.DB.prepare("INSERT INTO hk_room_units (id, room_type_id, unit_no, status, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, b.roomTypeId || null, b.unitNo || "", b.status || "vacant", b.note || "", nowIso()).run();
  return { id };
};
const handleHkUnitPatch = async (req, env, id) => {
  await requireAdmin(req, env);
  const b = await req.json().catch(() => ({}));
  const sets = [], args = [];
  if ("unitNo" in b) { sets.push("unit_no = ?"); args.push(b.unitNo); }
  if ("status" in b) { sets.push("status = ?"); args.push(b.status); }
  if ("note" in b) { sets.push("note = ?"); args.push(b.note || ""); }
  if (!sets.length) return { ok: true };
  sets.push("updated_at = ?"); args.push(nowIso());
  args.push(id);
  await env.DB.prepare(`UPDATE hk_room_units SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return { ok: true };
};
const handleHkUnitDelete = async (req, env, id) => {
  await requireAdmin(req, env);
  await env.DB.prepare("DELETE FROM hk_room_units WHERE id = ?").bind(id).run();
  return { ok: true };
};

// ──────── 라우터 ──────────────────────────────────────────

const route = async (req, env) => {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = (re) => p.match(re);

  if (p === "/api/health") return json({ ok: true, ts: nowIso() });

  // v00.295.003 — 응답 본문에도 token 을 실어 보낸다.
  //   왜: 지금까지 세션 토큰은 Set-Cookie 로만 나갔다. 그런데 사이트(bgnj.net)와 이 API(workers.dev)는
  //   서로 다른 사이트라 그 쿠키는 third-party 쿠키다. Safari 는 13.1 부터 이를 전면 차단하므로
  //   Safari 사용자는 로그인이 되어도 이후 모든 요청이 401 이었다(2026-08-21 실제 장애).
  //   readSessionToken 은 원래부터 Authorization: Bearer 를 먼저 보므로 서버는 이미 준비돼 있었다.
  //   쿠키는 그대로 함께 내려보낸다 — 쿠키가 되는 브라우저에서는 종전대로 동작한다.
  if (req.method === "POST" && p === "/api/auth/signup") {
    const data = await handleAuthSignup(req, env);
    let resp = json({ user: data.user, ttl: data.ttl }); // 2026-12-02: token 은 쿠키로만 (발견 6)
    return setSessionCookie(resp, data.token, data.ttl);
  }
  if (req.method === "POST" && p === "/api/auth/login/totp") {
    const data = await handleAuthLoginTotp(req, env);
    return setSessionCookie(json({ user: data.user, ttl: data.ttl }), data.token, data.ttl);
  }
  if (req.method === "GET" && p === "/api/me/totp") return json(await handleTotpStatus(req, env));
  if (req.method === "POST" && p === "/api/me/totp/setup") return json(await handleTotpSetup(req, env));
  if (req.method === "POST" && p === "/api/me/totp/confirm") return json(await handleTotpConfirm(req, env));
  if (req.method === "DELETE" && p === "/api/me/totp") return json(await handleTotpDisable(req, env));
  if (req.method === "POST" && p === "/api/auth/login") {
    const data = await handleAuthLogin(req, env);
    if (data.totpRequired) return json({ totpRequired: true, pending: data.pending });
    let resp = json({ user: data.user, ttl: data.ttl }); // 2026-12-02: token 은 쿠키로만 (발견 6)
    return setSessionCookie(resp, data.token, data.ttl);
  }
  if (req.method === "POST" && p === "/api/auth/logout") {
    const data = await handleAuthLogout(req, env);
    return clearSessionCookie(json(data));
  }
  if (req.method === "GET" && p === "/api/auth/me") return json(await handleAuthMe(req, env));
  if (req.method === "PATCH" && p === "/api/me") return json(await handleMePatch(req, env));
  // v00.201 — 본인 비밀번호 변경 (P1 #3).
  if (req.method === "PATCH" && p === "/api/me/password") return json(await handleMePassword(req, env));

  if (req.method === "GET" && p === "/api/posts") return json(await handlePostsList(req, env));
  if (req.method === "POST" && p === "/api/posts") return json(await handlePostsCreate(req, env), { status: 201 });
  let g;
  if ((g = m(/^\/api\/posts\/(\d+)$/))) {
    const id = Number(g[1]);
    if (req.method === "GET") return json(await handlePostGet(req, env, id));
    if (req.method === "PATCH") return json(await handlePostPatch(req, env, id));
    if (req.method === "DELETE") return json(await handlePostDelete(req, env, id));
  }
  if ((g = m(/^\/api\/posts\/(\d+)\/view$/))) {
    if (req.method === "POST") return json(await handlePostView(req, env, g[1]));
  }
  // v00.306.004 — 댓글 창구는 /api/comments 하나다.
  //   아래 /api/posts/:id/comments 는 **옛 코드를 캐시한 브라우저**를 위한 껍데기다.
  //   배포 직후 옛 JS 를 쥐고 있는 사람이 댓글을 못 쓰게 되면 안 된다. 넘겨주기만 한다.
  if ((g = m(/^\/api\/posts\/(\d+)\/comments$/))) {
    const id = String(Number(g[1]));
    if (req.method === "GET") return json(await handleCommentsList(req, env, 'post', id));
    if (req.method === "POST") return json(await handleCommentsCreate(req, env, 'post', id), { status: 201 });
  }
  if ((g = m(/^\/api\/posts\/(\d+)\/comments\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleCommentDelete(req, env, g[2]));
  }

  // 새 창구 — 글이든 칼럼이든 여기 하나로.
  if (p === "/api/comments") {
    if (req.method === "GET") {
      const targetType = url.searchParams.get("targetType") || "";
      const targetId = url.searchParams.get("targetId") || "";
      if (!targetId) throw new HttpError(400, "대상을 지정해 주세요.");
      return json(await handleCommentsList(req, env, targetType, targetId));
    }
    if (req.method === "POST") {
      const b = await req.clone().json().catch(() => ({}));
      if (!b.targetId) throw new HttpError(400, "대상을 지정해 주세요.");
      return json(await handleCommentsCreate(req, env, b.targetType || "", String(b.targetId)), { status: 201 });
    }
  }
  // v00.307.000 — 댓글 공감 토글. ⚠ 아래 삭제 라우트보다 **먼저** 와야 한다.
  if ((g = m(/^\/api\/comments\/([\w-]+)\/like$/))) {
    if (req.method === "POST") return json(await handleCommentLike(req, env, g[1]));
  }
  if ((g = m(/^\/api\/comments\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleCommentDelete(req, env, g[1]));
  }

  if (req.method === "GET" && p === "/api/books") {
    const resp = json(await handleBooksList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if (req.method === "POST" && p === "/api/books") return json(await handleBookCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/books\/([\w-]+)$/))) {
    const id = g[1];
    if (req.method === "GET") return json(await handleBookGet(req, env, id));
    if (req.method === "PATCH") return json(await handleBookPatch(req, env, id));
    if (req.method === "DELETE") return json(await handleBookDelete(req, env, id));
  }

  if (req.method === "POST" && p === "/api/media/upload") return json(await handleMediaUpload(req, env));
  if ((g = m(/^\/api\/media\/(.+)$/))) {
    if (req.method === "GET") return await handleMediaGet(req, env, g[1]);
  }

  // v00.148 — page-view 분석.
  if (req.method === "POST" && p === "/api/analytics/page-view") return json(await handlePageViewTrack(req, env));
  if (req.method === "GET" && p === "/api/analytics/summary") return json(await handleAnalyticsSummary(req, env));
  // v00.148 — 사용자 여정 통합 (admin).
  if ((g = m(/^\/api\/admin\/user-journey\/([\w-]+)$/))) {
    if (req.method === "GET") return json(await handleUserJourney(req, env, g[1]));
  }

  // 관리자: 회원
  if (req.method === "GET" && p === "/api/admin/users") return json(await handleAdminUsersList(req, env));
  if ((g = m(/^\/api\/admin\/users\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleAdminUserPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleAdminUserDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/admin/today") return json(await handleAdminToday(req, env));
  if (req.method === "GET" && p === "/api/admin/audit") return json(await handleAdminAuditList(req, env));
  // 관리자: 회원 metrics (v00.062) — D1 정확 계산. BGNJ_GRADE_PROMO 가 grade 자격 평가에 사용.
  if ((g = m(/^\/api\/admin\/users\/([\w-]+)\/metrics$/))) {
    if (req.method === "GET") return json(await handleAdminUserMetrics(req, env, g[1]));
  }

  // 강연
  if (req.method === "GET" && p === "/api/lectures") {
    const resp = json(await handleLecturesList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if (req.method === "POST" && p === "/api/lectures") return json(await handleLectureCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/lectures\/([\w-]+)$/))) {
    if (req.method === "GET") return json(await handleLectureGet(req, env, g[1]));
    if (req.method === "PATCH") return json(await handleLecturePatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleLectureDelete(req, env, g[1]));
  }
  if ((g = m(/^\/api\/lectures\/([\w-]+)\/register$/))) {
    if (req.method === "POST") return json(await handleLectureRegister(req, env, g[1]), { status: 201 });
  }
  if ((g = m(/^\/api\/lectures\/([\w-]+)\/reviews$/))) {
    if (req.method === "GET") return json(await handleLectureReviews(req, env, g[1]));
    if (req.method === "POST") return json(await handleLectureReviewCreate(req, env, g[1]), { status: 201 });
  }
  if ((g = m(/^\/api\/lecture-reviews\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleLectureReviewDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/me/lectures") return json(await handleMyLectures(req, env));
  if ((g = m(/^\/api\/lecture-registrations\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleLectureRegistrationCancel(req, env, g[1]));
    if (req.method === "PATCH") return json(await handleLectureRegistrationPatch(req, env, g[1]));
  }

  // 투어
  if (req.method === "GET" && p === "/api/tours") {
    const resp = json(await handleToursList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if (req.method === "POST" && p === "/api/tours") return json(await handleTourCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/tours\/([\w-]+)$/))) {
    if (req.method === "GET") return json(await handleTourGet(req, env, g[1]));
    if (req.method === "PATCH") return json(await handleTourPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleTourDelete(req, env, g[1]));
  }
  if ((g = m(/^\/api\/tours\/([\w-]+)\/reserve$/))) {
    if (req.method === "POST") return json(await handleTourReserve(req, env, g[1]), { status: 201 });
  }
  if ((g = m(/^\/api\/tours\/([\w-]+)\/reviews$/))) {
    if (req.method === "GET") return json(await handleTourReviews(req, env, g[1]));
    if (req.method === "POST") return json(await handleTourReviewCreate(req, env, g[1]), { status: 201 });
  }
  if ((g = m(/^\/api\/tour-reviews\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleTourReviewDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/me/tours") return json(await handleMyTours(req, env));
  if ((g = m(/^\/api\/tour-reservations\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleTourReservationCancel(req, env, g[1]));
    if (req.method === "PATCH") return json(await handleTourReservationPatch(req, env, g[1]));
  }

  // 책 주문
  if (req.method === "POST" && p === "/api/book-orders") return json(await handleBookOrderCreate(req, env), { status: 201 });
  if (req.method === "GET" && p === "/api/me/orders") return json(await handleMyOrders(req, env));
  if (req.method === "GET" && p === "/api/admin/book-orders") return json(await handleAdminOrdersList(req, env));
  if ((g = m(/^\/api\/book-orders\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleOrderPatch(req, env, g[1]));
    // v00.261 — admin 전용 hard delete (테스트/오발주 청소). audit_log 기록 필수.
    if (req.method === "DELETE") return json(await handleOrderDelete(req, env, g[1]));
  }

  // 책 후기
  if ((g = m(/^\/api\/books\/([\w-]+)\/reviews$/))) {
    if (req.method === "GET") return json(await handleBookReviews(req, env, g[1]));
    if (req.method === "POST") return json(await handleBookReviewCreate(req, env, g[1]), { status: 201 });
  }
  if ((g = m(/^\/api\/book-reviews\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleBookReviewDelete(req, env, g[1]));
  }

  // 사이트 콘텐츠 / FAQ / 약관 / 입금 계좌 / 카테고리 / 등급 / 감사 로그
  if (req.method === "GET" && p === "/api/site-content") {
    const resp = json(await handleSiteContentGet(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if ((g = m(/^\/api\/site-content\/([\w-]+)$/))) {
    if (req.method === "PATCH" || req.method === "PUT") return json(await handleSiteContentPatch(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/faqs") {
    const resp = json(await handleFaqList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if (req.method === "GET" && p === "/api/admin/faqs") return json(await handleFaqAdminList(req, env));
  if (req.method === "POST" && p === "/api/faqs") return json(await handleFaqCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/faqs\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleFaqPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleFaqDelete(req, env, g[1]));
  }
  if ((g = m(/^\/api\/legal\/([\w-]+)$/))) {
    if (req.method === "GET") {
      const resp = json(await handleLegalGet(req, env, g[1]));
      return _publicCacheable(req) ? _withPublicCache(resp, 300) : resp;
    }
    if (req.method === "PUT") return json(await handleLegalPut(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/bank-account") return json(await handleBankAccountGet(req, env));
  if (req.method === "PUT" && p === "/api/bank-account") return json(await handleBankAccountPut(req, env));
  // 멀티 계좌
  if (req.method === "GET" && p === "/api/bank-accounts") return json(await handleBankAccountsList(req, env));
  if (req.method === "POST" && p === "/api/bank-accounts") return json(await handleBankAccountCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/bank-accounts\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleBankAccountPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleBankAccountDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/categories") {
    const resp = json(await handleCategoriesList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 300) : resp;
  }
  if (req.method === "POST" && p === "/api/categories") return json(await handleCategoryCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/categories\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleCategoryPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleCategoryDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/grades") {
    const resp = json(await handleGradesList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 300) : resp;
  }
  if ((g = m(/^\/api\/grades\/([\w-]+)$/))) {
    if (req.method === "PUT") return json(await handleGradeUpsert(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleGradeDelete(req, env, g[1]));
  }
  if (req.method === "POST" && p === "/api/admin/audit") return json(await handleAuditCreate(req, env), { status: 201 });

  // 에러 로그 — 클라이언트의 모든 오류 기록 (POST 는 인증 불요).
  if (req.method === "POST" && p === "/api/error-log") return json(await handleErrorLogCreate(req, env), { status: 201 });
  if (req.method === "GET" && p === "/api/admin/error-log") return json(await handleErrorLogList(req, env));
  if (req.method === "DELETE" && p === "/api/admin/error-log") return json(await handleErrorLogClear(req, env));

  // 사용자 칼럼
  if (req.method === "GET" && p === "/api/columns") {
    const resp = json(await handleColumnsList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 60) : resp;
  }
  if (req.method === "POST" && p === "/api/columns") return json(await handleColumnCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/columns\/([\w-]+)$/))) {
    if (req.method === "GET") return json(await handleColumnGet(req, env, g[1]));
    if (req.method === "PATCH") return json(await handleColumnPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleColumnDelete(req, env, g[1]));
  }
  if ((g = m(/^\/api\/columns\/([\w-]+)\/like$/))) {
    if (req.method === "POST") return json(await handleColumnLike(req, env, g[1]));
  }
  if ((g = m(/^\/api\/columns\/([\w-]+)\/view$/))) {
    if (req.method === "POST") return json(await handleColumnView(req, env, g[1]));
  }

  // 회원 활동 집계 (관리자)
  if ((g = m(/^\/api\/admin\/users\/([\w-]+)\/activity$/))) {
    if (req.method === "GET") return json(await handleUserActivity(req, env, g[1]));
  }
  // 강연·투어별 신청 목록 (관리자)
  if ((g = m(/^\/api\/lectures\/([\w-]+)\/registrations$/))) {
    if (req.method === "GET") return json(await handleLectureRegList(req, env, g[1]));
  }
  if ((g = m(/^\/api\/tours\/([\w-]+)\/reservations$/))) {
    if (req.method === "GET") return json(await handleTourResvList(req, env, g[1]));
  }

  // 알림
  if (req.method === "GET" && p === "/api/notifications") return json(await handleNotificationsList(req, env));
  // v00.183 — 내부 인원 알람 (admin → admin/특정 사용자 broadcast).
  if (req.method === "POST" && p === "/api/admin/internal-alarm") return json(await handleInternalAlarmSend(req, env), { status: 201 });
  if ((g = m(/^\/api\/notifications\/([\w-]+)\/read$/))) {
    if (req.method === "POST") return json(await handleNotificationsMarkRead(req, env, g[1]));
  }

  // 좋아요 / 북마크
  if ((g = m(/^\/api\/posts\/(\d+)\/likes$/))) {
    if (req.method === "GET") return json(await handleLikesList(req, env, Number(g[1])));
    if (req.method === "POST") return json(await handleLikeToggle(req, env, Number(g[1])));
  }
  if ((g = m(/^\/api\/posts\/(\d+)\/bookmark$/))) {
    if (req.method === "POST") return json(await handleBookmarkToggle(req, env, Number(g[1])));
  }
  if (req.method === "GET" && p === "/api/me/bookmarks") return json(await handleBookmarksMine(req, env));

  // 신고
  if (req.method === "POST" && p === "/api/reports") return json(await handleReportCreate(req, env), { status: 201 });
  if (req.method === "GET" && p === "/api/admin/reports") return json(await handleReportsList(req, env));
  if ((g = m(/^\/api\/admin\/reports\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleReportPatch(req, env, g[1]));
  }

  // ── 한켠(숙소) 예약 PMS (v00.267) ──
  if (req.method === "GET" && p === "/api/hangyeon/room-types") {
    const resp = json(await handleHkRoomTypesList(req, env));
    return _publicCacheable(req) ? _withPublicCache(resp, 30) : resp;
  }
  if (req.method === "POST" && p === "/api/hangyeon/room-types") return json(await handleHkRoomTypeCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/hangyeon\/room-types\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleHkRoomTypePatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleHkRoomTypeDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/hangyeon/availability") return json(await handleHkAvailability(req, env));
  if (req.method === "GET" && p === "/api/hangyeon/slots") return json(await handleHkSlots(req, env));
  if (req.method === "GET" && p === "/api/hangyeon/day") return json(await handleHkDay(req, env));
  if (req.method === "PUT" && p === "/api/hangyeon/availability") return json(await handleHkAvailabilitySet(req, env));
  if (req.method === "POST" && p === "/api/hangyeon/quote") return json(await handleHkQuote(req, env));
  if (req.method === "POST" && p === "/api/hangyeon/bookings") return json(await handleHkBookingCreate(req, env), { status: 201 });
  if (req.method === "GET" && p === "/api/hangyeon/bookings") return json(await handleHkBookingsList(req, env));
  if (req.method === "GET" && p === "/api/me/hangyeon-bookings") return json(await handleHkMyBookings(req, env));
  if ((g = m(/^\/api\/hangyeon\/bookings\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleHkBookingPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleHkBookingCancel(req, env, g[1]));
  }
  if ((g = m(/^\/api\/hangyeon\/bookings\/([\w-]+)\/log$/))) {
    if (req.method === "GET") return json(await handleHkBookingLog(req, env, g[1]));
  }
  if ((g = m(/^\/api\/hangyeon\/bookings\/([\w-]+)\/payments$/))) {
    if (req.method === "GET") return json(await handleHkPaymentsList(req, env, g[1]));
    if (req.method === "POST") return json(await handleHkPaymentAdd(req, env, g[1]), { status: 201 });
  }
  if (req.method === "GET" && p === "/api/hangyeon/rate-rules") return json(await handleHkRateRulesList(req, env));
  if (req.method === "POST" && p === "/api/hangyeon/rate-rules") return json(await handleHkRateRuleCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/hangyeon\/rate-rules\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleHkRateRulePatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleHkRateRuleDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/hangyeon/coupons") return json(await handleHkCouponsList(req, env));
  if (req.method === "POST" && p === "/api/hangyeon/coupons") return json(await handleHkCouponUpsert(req, env), { status: 201 });
  if ((g = m(/^\/api\/hangyeon\/coupons\/([\w-]+)$/))) {
    if (req.method === "DELETE") return json(await handleHkCouponDelete(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/hangyeon/guests") return json(await handleHkGuestsList(req, env));
  if ((g = m(/^\/api\/hangyeon\/guests\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleHkGuestPatch(req, env, g[1]));
  }
  if (req.method === "GET" && p === "/api/hangyeon/room-units") return json(await handleHkUnitsList(req, env));
  if (req.method === "POST" && p === "/api/hangyeon/room-units") return json(await handleHkUnitCreate(req, env), { status: 201 });
  if ((g = m(/^\/api\/hangyeon\/room-units\/([\w-]+)$/))) {
    if (req.method === "PATCH") return json(await handleHkUnitPatch(req, env, g[1]));
    if (req.method === "DELETE") return json(await handleHkUnitDelete(req, env, g[1]));
  }

  return json({ error: "Not found" }, { status: 404 });
};

// ──────── 진입점 ──────────────────────────────────────────

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    // 2026-12-02 — 옛 workers.dev 호스트(LEGACY_HOSTS): 본문 161건이 아직 그 주소의 이미지를 가리킨다.
    //   미디어 GET 만 api.bgnj.net 으로 301, 그 밖의 API 는 410 — 옛 주소로는 로그인·쓰기가 더는 안 된다.
    const url = new URL(req.url);
    const legacyHosts = String(env.LEGACY_HOSTS || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (legacyHosts.includes(url.host)) {
      if (req.method === "GET" && url.pathname.startsWith("/api/media/")) {
        return Response.redirect(`https://api.bgnj.net${url.pathname}${url.search}`, 301);
      }
      return json({ error: "이 주소는 종료되었습니다. https://api.bgnj.net 을 사용해 주세요." }, { status: 410 });
    }
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }
    try {
      assertWriteAllowed(req, env, url.pathname);
      const resp = await route(req, env);
      return withCors(resp, origin, env);
    } catch (err) {
      // v00.306.006 — 예전엔 어떤 오류든 err.message 를 그대로 돌려줬다.
      //   HttpError 는 우리가 쓴 문장이라 안전하지만, 예상 못 한 오류는 D1 내부 메시지가
      //   그대로 나간다 — "no such column: post_id" · "UNIQUE constraint failed: users.email" 처럼
      //   **테이블·컬럼 구조가 바깥으로 새고**, 사용자에게는 아무 뜻도 없는 문장이 뜬다.
      //   우리 문장만 내보내고, 진짜 원인은 로그로 남긴다.
      const known = err instanceof HttpError;
      const status = known ? err.status : 500;
      const message = known
        ? (err.message || "요청을 처리하지 못했습니다.")
        : "서버에서 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
      if (!known) {
        try { console.error("[bgnj:500]", req.method, new URL(req.url).pathname, err?.message || err); }
        catch (e) { console.error("[bgnj:500]", err?.message || err); }
      }
      return withCors(json({ error: message }, { status }), origin, env);
    }
  },
};
