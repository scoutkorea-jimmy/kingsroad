// 뱅기노자 mock data

// === 사이트 버전 (수정 시 footer에 노출) ===
window.BGNJ_VERSION = {
  version: "00.322.001",
  build: "2026.12.02",
  channel: "preview",
};

// 로딩 직후 콘솔에 버전 표식 — '내가 어떤 코드를 보고 있는지' 즉시 확인용.
// 강제 새로고침이 필요한 사용자도 콘솔로 빠르게 진단 가능.
try {
  console.log(
    `%c[BGNJ] v${window.BGNJ_VERSION.version} · build ${window.BGNJ_VERSION.build}`,
    'background:#92400E;color:#F5D548;padding:3px 8px;border-radius:3px;font-weight:600;'
  );
} catch (_e) { console.warn('[bgnj] data.js:17 오류(무시하고 진행)', _e); }

// === 공통 가드 유틸 (BGNJ_GUARD) =========================================
// 페이지/컴포넌트에서 헬퍼 호출이 throw 하거나 비-배열을 반환해도 화면이 안 깨지도록
// 표준 가드 패턴을 한 곳에 모아둔다. 모든 페이지가 동일 시그니처로 호출.
//
//   BGNJ_GUARD.arr(() => window.BGNJ_X.listFoo())          // []
//   BGNJ_GUARD.arr(() => ..., fallback)                    // fallback
//   BGNJ_GUARD.call(() => window.BGNJ_X.foo(), 0)          // 단일 값. fallback 기본 undefined.
//   BGNJ_GUARD.num(() => window.BGNJ_X.count(), 0)         // 정수 환산. NaN/Infinity 도 0.
//   BGNJ_GUARD.str(() => window.BGNJ_X.name(), '')         // 문자열로. null/undefined 는 fallback.
window.BGNJ_GUARD = {
  arr(fn, fallback) {
    try { const v = fn(); return Array.isArray(v) ? v : (fallback ?? []); }
    catch { return fallback ?? []; }
  },
  call(fn, fallback) {
    try { return fn(); } catch { return fallback; }
  },
  num(fn, fallback = 0) {
    try { const v = Number(fn()); return Number.isFinite(v) ? v : fallback; }
    catch { return fallback; }
  },
  str(fn, fallback = '') {
    try { const v = fn(); return v == null ? fallback : String(v); }
    catch { return fallback; }
  },
};

// === 임시저장 (BGNJ_DRAFTS · v00.067) ====================================
// 글 작성 모달이 외부 클릭/ESC/뒤로가기 시 즉시 닫지 않고 사용자에게 임시저장 prompt.
// localStorage 'bgnj_drafts' 에 [{id, kind, title, body, savedAt}] 저장.
// 정책: 최대 10 개 + 7 일 보관. 초과/만료 자동 제거.
window.BGNJ_DRAFTS = {
  KEY: 'bgnj_drafts',
  // v00.263.003 — 사용자 요청: 임시저장 글은 최대 5개. (이전 10)
  MAX_COUNT: 5,
  MAX_AGE_DAYS: 7,
  _read() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || '[]') || []; } catch { return []; }
  },
  // v00.294.009 — 실패를 삼키면 '임시저장 됐겠지' 하고 창을 닫아 글을 잃는다.
  // 성공 여부를 돌려주고, 호출부가 사용자에게 알릴 수 있게 한다.
  _write(arr) {
    try { localStorage.setItem(this.KEY, JSON.stringify(arr)); return true; }
    catch (err) { console.warn('[BGNJ_DRAFTS] 임시저장 목록 저장 실패 (저장 공간 부족 가능):', err); return false; }
  },
  // 만료/초과 정리. 호출 시점에 lazy 정리.
  purge() {
    const now = Date.now();
    const ageMs = this.MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    let arr = this._read().filter((d) => d && d.savedAt && (now - new Date(d.savedAt).getTime()) < ageMs);
    arr.sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
    if (arr.length > this.MAX_COUNT) arr = arr.slice(0, this.MAX_COUNT);
    this._write(arr);
    return arr;
  },
  list(kind) {
    const all = this.purge();
    return kind ? all.filter((d) => d.kind === kind) : all;
  },
  save(payload) {
    // payload: { id?, kind, title, body, ... }. id 없으면 자동 생성.
    const arr = this.purge();
    const id = payload.id || `draft-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
    const draft = { ...payload, id, savedAt: new Date().toISOString() };
    const idx = arr.findIndex((d) => d.id === id);
    if (idx >= 0) arr[idx] = draft; else arr.unshift(draft);
    if (arr.length > this.MAX_COUNT) arr.length = this.MAX_COUNT;
    // v00.294.009 — 저장에 실패하면 던진다. 호출부가 조용히 성공으로 넘기지 못하게.
    if (!this._write(arr)) {
      const e = new Error('임시저장 공간이 가득 찼습니다.');
      e.name = 'QuotaExceededError';
      throw e;
    }
    try { window.dispatchEvent(new CustomEvent('bgnj-drafts-change')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:92)', _e); }
    return draft;
  },
  remove(id) {
    const arr = this._read().filter((d) => d.id !== id);
    this._write(arr);
    try { window.dispatchEvent(new CustomEvent('bgnj-drafts-change')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:98)', _e); }
  },
  get(id) { return this._read().find((d) => d.id === id) || null; },
};
try { window.BGNJ_DRAFTS.purge(); } catch (_e) { console.warn('[bgnj] data.js:102 오류(무시하고 진행)', _e); }

// === 테마 헬퍼 (BGNJ_THEME · v00.052) ====================================
// localStorage(bgnj_theme) ∈ {auto, light, dark}. auto 면 prefers-color-scheme 에 위임.
// <head> 의 인라인 부트 스크립트가 React mount 전에 data-theme 을 미리 적용 → FOUC 차단.
// Shell.jsx Footer 의 토글 버튼이 cycle() 호출 → light→dark→auto→light 순환.
window.BGNJ_THEME = {
  KEY: 'bgnj_theme',
  get() { try { return localStorage.getItem(this.KEY) || 'auto'; } catch { return 'auto'; } },
  set(value) {
    const v = (value === 'light' || value === 'dark') ? value : 'auto';
    try { localStorage.setItem(this.KEY, v); } catch (_e) { console.warn('[bgnj] data.js:113 오류(무시하고 진행)', _e); }
    this.apply();
    return v;
  },
  cycle() {
    const next = ({ auto: 'light', light: 'dark', dark: 'auto' })[this.get()] || 'auto';
    return this.set(next);
  },
  effective() {
    const v = this.get();
    if (v === 'auto') {
      try { return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'; }
      catch { return 'light'; }
    }
    return v;
  },
  apply() {
    try {
      const eff = this.effective();
      document.documentElement.setAttribute('data-theme', eff);
      document.documentElement.style.colorScheme = eff;
    } catch (_e) { console.warn('[bgnj] data.js:134 오류(무시하고 진행)', _e); }
    try { window.dispatchEvent(new CustomEvent('bgnj-theme-change', { detail: { mode: this.get(), effective: this.effective() } })); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:135)', _e); }
  },
};
try { window.BGNJ_THEME.apply(); } catch (_e) { console.warn('[bgnj] data.js:138 오류(무시하고 진행)', _e); }
try {
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
  if (mq) {
    const onChange = () => { if (window.BGNJ_THEME.get() === 'auto') window.BGNJ_THEME.apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
} catch (_e) { console.warn('[bgnj] 브라우저 기능 감지 (data.js:146)', _e); }

// 진단용 헬스체크 헬퍼 — 콘솔에서 BGNJ_DIAG.run() 으로 즉시 실행 가능.
window.BGNJ_DIAG = {
  async run() {
    const result = { version: window.BGNJ_VERSION, origin: location.origin, time: new Date().toISOString() };
    try {
      const t0 = performance.now();
      const health = await window.BGNJ_API.health();
      result.health = { ok: true, latencyMs: Math.round(performance.now() - t0), ...health };
    } catch (err) {
      result.health = { ok: false, code: err?.code, status: err?.status, message: err?.message, url: err?.url };
    }
    try {
      const me = await window.BGNJ_API.me();
      result.session = { ok: true, user: me?.user || null };
    } catch (err) {
      result.session = { ok: false, code: err?.code, status: err?.status, message: err?.message };
    }
    console.log('[BGNJ_DIAG]', result);
    return result;
  },
};

// === wsd_* → bgnj_* 일회성 마이그레이션 ===
// 기존 사용자의 localStorage 키 이름이 'wsd_'로 시작했었으므로,
// 대상 'bgnj_' 키가 비어있고 원본 'wsd_' 키가 있으면 한 번만 복사한다.
// 원본은 보존(롤백 안전). 마커가 설정되면 다시 실행되지 않는다.
(function migrateWsdToBgnj() {
  try {
    if (localStorage.getItem('bgnj_migration_v1') === 'done') return;
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('wsd_')) keys.push(k);
    }
    keys.forEach((oldKey) => {
      const newKey = 'bgnj_' + oldKey.slice(4);
      if (localStorage.getItem(newKey) == null) {
        const v = localStorage.getItem(oldKey);
        if (v != null) localStorage.setItem(newKey, v);
      }
    });
    // sessionStorage도 같은 방식
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('wsd_')) {
        const newKey = 'bgnj_' + k.slice(4);
        if (sessionStorage.getItem(newKey) == null) {
          sessionStorage.setItem(newKey, sessionStorage.getItem(k));
        }
      }
    }
    localStorage.setItem('bgnj_migration_v1', 'done');
  } catch (_e) { console.warn('[bgnj] 저장소 읽기 — 실패 시 기본값 (data.js:200)', _e); }
})();

// === v33 정리 — D1 로 이전된 엔티티의 localStorage 잔재 일괄 삭제 ===
// 다음 키들은 이제 모두 D1 source of truth. 클라이언트 localStorage 에 남아있는 옛 데이터는
// 캐시 충돌/오해를 일으키므로 한 번 비운다. UI 상태(카트/세션캐시/쿠키동의/임시저장/라우트) 는 보존.
(function cleanupV33() {
  try {
    if (localStorage.getItem('bgnj_cleanup_v33') === 'done') return;
    const KEEP_PREFIXES = ['bgnj_post_draft_'];
    const KEEP_EXACT = new Set([
      'bgnj_session_user',  // FCP 캐시
      'bgnj_route',         // 마지막 라우트
      'bgnj_cart',          // 장바구니 (UI 상태)
      'bgnj_cookie_consent',// 쿠키 동의 결정
      'bgnj_migration_v1',  // 마이그레이션 마커 (보존)
      'bgnj_cleanup_v33',   // 본 마이그레이션 마커
    ]);
    // 마이그레이션된 엔티티 — 명시적 삭제.
    const PURGE = [
      'bgnj_book_orders', 'bgnj_book_reviews', 'bgnj_books',
      'bgnj_lecture_overrides', 'bgnj_lecture_registrations', 'bgnj_lecture_reviews',
      'bgnj_tour_overrides', 'bgnj_tour_reservations', 'bgnj_tour_reviews',
      'bgnj_user_columns', 'bgnj_column_engagement',
      'bgnj_audit_log', 'bgnj_legal_docs', 'bgnj_faqs',
      'bgnj_bank_account', 'bgnj_site_content',
      'bgnj_users', 'bgnj_session',
      'bgnj_bookmarks', 'bgnj_reports', 'bgnj_notifications',
      'bgnj_grades', 'bgnj_categories',
      'bgnj_community_posts', 'bgnj_user_posts', 'bgnj_comments',
    ];
    const removed = [];
    PURGE.forEach((k) => { if (localStorage.getItem(k) !== null) { localStorage.removeItem(k); removed.push(k); } });
    // 또 wsd_* 잔재도 같이 정리(마이그레이션 후 더는 사용 안 함).
    const wsdKeys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('wsd_')) wsdKeys.push(k);
    }
    wsdKeys.forEach((k) => { localStorage.removeItem(k); removed.push(k); });
    localStorage.setItem('bgnj_cleanup_v33', 'done');
    if (removed.length) console.log('[BGNJ] v33 cleanup — removed localStorage keys:', removed);
  } catch (_e) { console.warn('[bgnj] 저장소 읽기 — 실패 시 기본값 (data.js:242)', _e); }
})();

// === BGNJ_SAFE_HTML — XSS 방어 sanitizer (v00.109, v00.112 hardening) =====
// 모든 dangerouslySetInnerHTML 호출은 이 헬퍼를 거쳐야 함 — Tiptap / 약관 / 칼럼 본문 등.
// DOMPurify (CDN, SRI 검증) 로 화이트리스트 기반 sanitize.
// DOMPurify 미로드 시 빈 문자열 반환 (보안 fail-closed) — 라이브 영향 가시화.
//
// v00.112 hardening:
//   ① data: URI 는 data:image/* 만 허용 (data:text/html XSS 차단).
//   ② iframe src 는 YouTube/Vimeo 도메인만 허용 (DOMPurify uponSanitizeElement hook).
//   ③ a[target=_blank] 자동 rel="noopener noreferrer" 강제 (tabnabbing 차단).
(function () {
  const SAFE_IFRAME_HOSTS = /^(www\.)?(youtube(-nocookie)?\.com|youtu\.be|player\.vimeo\.com)$/i;
  const DATA_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp|svg\+xml|avif);/i;

  // DOMPurify hook 1회 등록 — iframe 도메인 화이트리스트 + a[target=_blank] noopener 강제 + data: 제한.
  let _hooksInstalled = false;
  const installHooks = () => {
    if (_hooksInstalled || !window.DOMPurify || !window.DOMPurify.addHook) return;
    window.DOMPurify.addHook('uponSanitizeElement', (node, data) => {
      if (data.tagName === 'iframe') {
        const src = node.getAttribute('src') || '';
        try {
          const u = new URL(src, location.href);
          if (u.protocol !== 'https:' || !SAFE_IFRAME_HOSTS.test(u.host)) {
            node.parentNode?.removeChild(node);
          }
        } catch {
          node.parentNode?.removeChild(node);
        }
      }
    });
    window.DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
      // a[target=_blank] 자동 noopener noreferrer.
      if (node.tagName === 'A' && data.attrName === 'target' && /_blank/i.test(data.attrValue)) {
        node.setAttribute('rel', 'noopener noreferrer');
      }
      // img/audio/video 등의 src 가 data: 면 image MIME 만 허용.
      if (data.attrName === 'src' && /^data:/i.test(data.attrValue) && !DATA_IMAGE_RE.test(data.attrValue)) {
        data.keepAttr = false;
      }
      // href 가 data: 면 차단 (data:text/html 다운로드 트릭).
      if (data.attrName === 'href' && /^data:/i.test(data.attrValue)) {
        data.keepAttr = false;
      }
    });
    _hooksInstalled = true;
  };

  window.BGNJ_SAFE_HTML = function (html) {
    if (!window.DOMPurify) {
      try { console.warn('[BGNJ_SAFE_HTML] DOMPurify 미로드 — sanitize 실패. CDN 차단 또는 SRI 미스매치 의심.'); } catch (_e) { console.warn('[bgnj] data.js:294 오류(무시하고 진행)', _e); }
      return '';
    }
    installHooks();
    return window.DOMPurify.sanitize(String(html || ''), {
      // Tiptap 무료 extension 출력에 필요한 태그 + 일반 본문.
      ALLOWED_TAGS: [
        'p', 'br', 'span', 'div',
        'strong', 'em', 'u', 's', 'mark', 'sub', 'sup', 'small',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li',
        'a', 'blockquote',
        'code', 'pre',
        'img',
        'table', 'thead', 'tbody', 'tr', 'td', 'th',
        'iframe', // YouTube/Vimeo 임베드 — hook 으로 도메인 검증.
        'hr',
      ],
      ALLOWED_ATTR: [
        'href', 'rel', 'target',
        'src', 'alt', 'title',
        'class', 'style', // class/style 은 Tiptap 인라인 스타일 (text-align 등) 위해 필요
        'data-type', 'data-checked', 'data-youtube-video',
        'allow', 'allowfullscreen', 'frameborder', 'width', 'height',
        'colspan', 'rowspan',
      ],
      // 허용 URI scheme — javascript:/vbscript: 차단. data: 는 hook 이 image MIME 만 통과.
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|data):|\/|#)/i,
    });
  };
})();

// === BGNJ_BROADCAST — admin 작업 후 다른 탭/창 자동 새로고침 (v00.129) ====
// 사용자 요청 '삭제 버튼을 누르면 홈페이지를 자동으로 페이지 캐시 퍼지해서 새롭게 보이게'.
// admin 이 lectures/tours/columns/posts/books 등을 수정하면 publish('domain') 호출 →
// 같은 origin 의 다른 탭(/홈 / 강연 / 투어 등) 이 자동으로 데이터 refresh.
// BroadcastChannel 미지원 환경(구 IE) 은 storage event 로 폴백.
window.BGNJ_BROADCAST = (() => {
  const CHANNEL = 'bgnj-data-purge';
  let ch = null;
  try { if (typeof BroadcastChannel !== 'undefined') ch = new BroadcastChannel(CHANNEL); } catch (_e) { console.warn('[bgnj] data.js:334 오류(무시하고 진행)', _e); }
  // 'tours' / 'lectures' / 'columns' / 'posts' / 'books' / 'site-content' 등.
  const publish = (domain) => {
    const msg = { domain, at: Date.now() };
    try { ch?.postMessage(msg); } catch (_e) { console.warn('[bgnj] data.js:338 오류(무시하고 진행)', _e); }
    // storage event fallback — 같은 origin 의 다른 탭에 fire.
    try { localStorage.setItem('bgnj_purge_signal', JSON.stringify(msg)); } catch (_e) { console.warn('[bgnj] data.js:340 오류(무시하고 진행)', _e); }
  };
  const subscribe = (fn) => {
    const handler = (e) => { try { fn(e?.data || JSON.parse(e?.newValue || '{}')); } catch (_e) { console.warn('[bgnj] data.js:343 오류(무시하고 진행)', _e); } };
    try { ch?.addEventListener?.('message', handler); } catch (_e) { console.warn('[bgnj] data.js:344 오류(무시하고 진행)', _e); }
    const onStorage = (e) => { if (e.key === 'bgnj_purge_signal' && e.newValue) handler(e); };
    try { window.addEventListener('storage', onStorage); } catch (_e) { console.warn('[bgnj] data.js:346 오류(무시하고 진행)', _e); }
    return () => {
      try { ch?.removeEventListener?.('message', handler); } catch (_e) { console.warn('[bgnj] 리스너 해제 (data.js:348)', _e); }
      try { window.removeEventListener('storage', onStorage); } catch (_e) { console.warn('[bgnj] 리스너 해제 (data.js:349)', _e); }
    };
  };
  return { publish, subscribe };
})();

// === BGNJ_ANALYTICS — page-view 익명 트래킹 (v00.148) ====================
// 사용: BGNJ_ANALYTICS.track(route) — boot.jsx 의 route 변경 시 호출.
// sessionId 는 sessionStorage 에 1회 생성 (탭 단위). userId 는 로그인 시 채움.
// sendBeacon 우선 — fetch 실패해도 silent (분석은 사용자 영향 없음).
window.BGNJ_ANALYTICS = (() => {
  const SESSION_KEY = 'bgnj_session_id';
  let sessionId = null;
  try {
    sessionId = sessionStorage.getItem(SESSION_KEY);
    if (!sessionId) {
      sessionId = 'sess-' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      sessionStorage.setItem(SESSION_KEY, sessionId);
    }
  } catch (_e) { console.warn('[bgnj] 저장소 읽기 — 실패 시 기본값 (data.js:368)', _e); }
  let lastTracked = null;
  const track = (route) => {
    // route 가 같으면 dedupe (React StrictMode 또는 setRoute 중복 호출 방지).
    if (route === lastTracked) return;
    lastTracked = route;
    // v00.308.000 — `currentUser()` 는 **존재한 적이 없는 함수**였다. 코드 전체에서 여기 한 줄뿐이었고,
    //   옵셔널 체이닝이라 조용히 undefined 로 떨어져 1,789건 전부 user_id 가 비어 있었다.
    //   → 로그인한 사람이 누군지 한 번도 기록되지 않았다. 진짜 이름은 getSessionUser() 다.
    //   ⚠ 옵셔널 체이닝은 오타를 오류가 아니라 '값 없음' 으로 바꾼다. 이름은 실제로 있는지 확인하고 쓸 것.
    const userId = (window.BGNJ_AUTH?.getSessionUser?.()?.id) || null;
    const payload = {
      route: String(route || 'unknown'),
      sessionId,
      userId,
      referrer: (document.referrer || ''),
    };
    try {
      // sendBeacon 우선 — 페이지 unload 시점 안전.
      const apiBase = window.BGNJ_API_BASE || '';
      const url = apiBase + '/analytics/page-view';
      if (navigator.sendBeacon && apiBase) {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const ok = navigator.sendBeacon(url, blob);
        if (ok) return;
      }
      // 폴백 — fetch (silent, no await).
      window.BGNJ_API?.analytics?.track?.(payload)?.catch?.(() => {});
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
  };
  return { track, sessionId: () => sessionId };
})();

// === BGNJ_FMT — KST 기반 날짜·시간 포맷 헬퍼 (v00.107) ====================
// 뱅기노자 사이트는 한국 사용자 대상 → 모든 시간 표시는 KST 기준.
// 사용:
//   BGNJ_FMT.kstDateTime('2026-05-01T08:23:45Z') → '2026-05-01 17:23:45 KST'
//   BGNJ_FMT.kstShort(iso) → '2026.05.01 17:23'
window.BGNJ_FMT = {
  // v00.108 — Intl.DateTimeFormat.formatToParts 사용 (정확한 KST 조합).
  // 이전 toLocaleString + 정규식 방식은 출력 정합 깨짐 (예: '2026-05-01-17:30:00').
  _kstParts(iso, opts) {
    const d = iso instanceof Date ? iso : new Date(iso);
    if (isNaN(d.getTime())) return null;
    try {
      const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, ...opts }).formatToParts(d);
      const m = {};
      for (const p of parts) m[p.type] = p.value;
      return m;
    } catch { return null; }
  },
  // 'YYYY-MM-DD HH:MM:SS KST' (예: '2026-05-01 17:30:00 KST')
  kstDateTime(iso) {
    const m = this._kstParts(iso, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    if (!m) return '';
    return `${m.year}-${m.month}-${m.day} ${m.hour}:${m.minute}:${m.second} KST`;
  },
  // 'YYYY.MM.DD HH:MM' (사이드 카드 등 좁은 영역)
  kstShort(iso) {
    const m = this._kstParts(iso, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
    if (!m) return '';
    return `${m.year}.${m.month}.${m.day} ${m.hour}:${m.minute}`;
  },
  // 'YYYY-MM-DD' (날짜만)
  kstDate(iso) {
    const m = this._kstParts(iso, { year: 'numeric', month: '2-digit', day: '2-digit' });
    if (!m) return '';
    return `${m.year}-${m.month}-${m.day}`;
  },
  // v00.261 — '방금 전 / N분 전 / N시간 전 / N일 전 / YYYY-MM-DD' 상대 시간.
  // 관리자 회원 탭 '마지막 접속' 등. 30일 초과 시 절대 날짜로 폴백 — 휴면 식별 가독성.
  kstRelative(iso) {
    if (!iso) return '';
    const t = Date.parse(iso);
    if (!isFinite(t)) return '';
    const diff = Date.now() - t;
    if (diff < 60_000)             return '방금 전';
    if (diff < 3_600_000)          return `${Math.floor(diff/60_000)}분 전`;
    if (diff < 86_400_000)         return `${Math.floor(diff/3_600_000)}시간 전`;
    if (diff < 30 * 86_400_000)    return `${Math.floor(diff/86_400_000)}일 전`;
    return this.kstDate(iso);
  },
  // 'M.DD (요일) HH:MM' — 사용자 facing 짧은 형식
  kstFriendly(iso) {
    const m = this._kstParts(iso, {
      month: 'numeric', day: '2-digit', weekday: 'short',
      hour: '2-digit', minute: '2-digit',
    });
    if (!m) return '';
    return `${m.month}.${m.day} (${m.weekday}) ${m.hour}:${m.minute}`;
  },
  // v00.117 — 한국 통화 포맷 (천 단위 콤마). 사용자 브라우저 locale 무관 ko-KR 강제.
  // currency(10000) → '10,000' / currency(0) → '0' / currency(null|NaN) → '0'.
  currency(n) {
    const num = Number(n);
    if (!isFinite(num)) return '0';
    return num.toLocaleString('ko-KR');
  },
  // 'XXX원' 단축 — currency() + '원' 조합. price/total 표시 일관화.
  won(n) { return `${this.currency(n)}원` },
  // v00.120 — 페이지 별 중복 formatPrice 헬퍼 통합. 0 / null / undefined / "무료" 모두 처리.
  priceOrFree(n) {
    if (n === 0 || n == null) return '무료';
    return this.won(n);
  },
};

// v00.312 — 서버 행의 *_json 을 읽을 때는 반드시 이걸 거친다.
//   왜: 목록 응답을 `rows.map(...)` 로 훑는 도중 JSON.parse 가 터지면 **목록 전체**가
//   실패로 떨어진다. 회원 한 사람의 profile_json 이 깨졌을 뿐인데 관리자 화면에는
//   회원이 한 명도 안 보이고, catch 는 "기존 캐시 유지" 라고만 적는다 —
//   운영자는 왜 안 보이는지 알 길이 없다. 깨진 행 하나만 버리고 나머지는 살린다.
const _safeJson = (raw, fallback, ctx = '') => {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    const v = JSON.parse(raw);
    return v == null ? fallback : v;
  } catch (_e) {
    console.warn('[bgnj:_safeJson]', ctx, '깨진 JSON — 기본값으로 넘어간다:', String(raw).slice(0, 120));
    return fallback;
  }
};

// v00.314 — 서버에 쓰는 동작의 공통 관문. **관리자와 사용자 화면이 같은 것을 쓴다.**
//   v00.313 에서 관리자 쪽만 고쳤는데, 사용자 화면에도 같은 모양이 13곳 남아 있었다.
//   구현을 두 벌 두면 반드시 한쪽이 낡는다 — 여기 하나만 둔다(AdminShared 는 이걸 부른다).
//   하는 일: 끝날 때까지 기다리고 · 성공은 끝난 뒤에만 말하고 · 실패는 사람의 말로 알리고
//   · 성공 여부를 돌려준다(호출부가 화면을 되돌릴 수 있게).
window.BGNJ_SAVE_GUARD = async (work, { ok, fail = '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.', onOk } = {}) => {
  try {
    const r = typeof work === 'function' ? await work() : await work;
    if (ok) window.BGNJ_TOAST?.success?.(ok);
    onOk?.(r);
    return true;
  } catch (err) {
    console.error('[BGNJ_SAVE_GUARD]', err);
    window.BGNJ_TOAST?.error?.(`${fail}${err?.message ? ` (${err.message})` : ''}`);
    return false;
  }
};

// === 회원 등급/카테고리/해시태그 저장소 (localStorage 연동) ===
const _lsGet = (k, fallback) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : fallback;
  } catch { return fallback; }
};
// v00.294.009 — 캐시 저장의 공통 경로. 실패해도 서버가 진실이라 화면은 살지만,
// 완전히 조용하면 '왜 매번 다시 불러오지' 를 진단할 방법이 없다. 최소 1회 경고.
let _lsSetWarned = false;
const _lsSet = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); }
  catch (err) {
    if (!_lsSetWarned) {
      _lsSetWarned = true;
      console.warn(`[BGNJ] 로컬 캐시 저장 실패 (key=${k}) — 저장 공간 부족일 수 있습니다. 서버 데이터는 영향 없음:`, err);
    }
  }
};
const _asArray = (value, fallback = []) => Array.isArray(value) ? value : fallback;
const _asRecord = (value, fallback = {}) => (
  value && typeof value === "object" && !Array.isArray(value) ? value : fallback
);

const BGNJ_STORAGE_VERSION = "v6-comments-dead";

// 마이그레이션 — storage version 기준 누적.
//   v2-server-first (v00.046): 시드 박힌 bgnj_community_posts 정리.
//   v3-no-overrides (v00.049): dead 4 키(lectureOverrides/lectureRegistrations/tourOverrides/tourReservations) + bgnj_users 시드 정리.
//   v4-bookmarks-dead (v00.051): bgnj_bookmarks 정리 — BGNJ_COMMUNITY._bookmarks 서버 캐시만 사용.
//   v5-reports-dead (v00.063): bgnj_reports 정리 — BGNJ_COMMUNITY._reports(서버 fetch) + 서버 metrics endpoint 가 source.
//   v6-comments-dead (v00.079): bgnj_comments 정리 — 댓글은 서버가 source.
//     (v00.306.004 — 캐시는 window.BGNJ_COMMENTS._cache 로 옮겼다.)
//     모든 케이스에서 사용자 임시 글(bgnj_user_posts)은 보존.
try {
  const prevVer = localStorage.getItem('bgnj_storage_version');
  if (prevVer !== BGNJ_STORAGE_VERSION) {
    // v2 부터 — 시드가 박혀있던 키.
    localStorage.removeItem('bgnj_community_posts');
    // v3 — dead 키들 + users 시드(DEFAULT_USERS) 정리.
    localStorage.removeItem('bgnj_lecture_overrides');
    localStorage.removeItem('bgnj_lecture_registrations');
    localStorage.removeItem('bgnj_tour_overrides');
    localStorage.removeItem('bgnj_tour_reservations');
    localStorage.removeItem('bgnj_users');  // BGNJ_AUTH 가 서버에서 다시 로드. 좀비 시드 사용자 제거.
    // v4 — bookmarks 캐시는 BGNJ_COMMUNITY._bookmarks (서버 캐시) 만 사용. localStorage 잔재 정리.
    localStorage.removeItem('bgnj_bookmarks');
    // v5 — reports 캐시는 BGNJ_COMMUNITY._reports (서버 fetch) 만 사용. localStorage 잔재 정리.
    localStorage.removeItem('bgnj_reports');
    // v6 — 댓글 캐시는 BGNJ_COMMENTS._cache (서버 fetch) 만 사용. localStorage 잔재 정리.
    localStorage.removeItem('bgnj_comments');
    localStorage.setItem('bgnj_storage_version', BGNJ_STORAGE_VERSION);
  }
} catch (_e) { console.warn('[bgnj] 저장소 읽기 — 실패 시 기본값 (data.js:529)', _e); }
const hashPassword = (input) => {
  const value = String(input || "");
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) - hash) + value.charCodeAt(i);
    hash |= 0;
  }
  return `bgnj_${Math.abs(hash).toString(16)}`;
};

// 회원 등급 — 번호가 낮을수록 권한 낮음. admin > …
// 색상은 사이트 Sunny Gold 팔레트(--gold ~ --gold-ink)와 일관성 있게 단계적으로 진해진다.
// v00.302 — 등급 이름을 사관(史官) 체계로. 사용자 요청.
//   이 배열은 **서버(D1.grades_kv)가 비어 있을 때만** 쓰이는 폴백이다.
//   서버 값과 어긋나 있으면 첫 진입자에게만 옛 이름이 잠깐 보인다 — 실제로 어긋나 있었다
//   (여기는 '방문객·입문·독자·사관·왕사남', 서버는 '길손·여정자·개척자·길잡이·기록자').
//   서버를 바꿀 때 여기도 함께 맞춘다.
const DEFAULT_GRADES = [
  { id: "guest",    label: "길손",     level: 0,  color: "#A8A29E", desc: "아직 머무르지 않은 채 스쳐 지나가지만, 낯선 방향에 잠시 시선을 두는 사람." },
  { id: "member",   label: "동행",     level: 10, color: "#FCD34D", desc: "앞서 걷는 이를 따라 함께 길에 오른 사람. 아직 적지는 않지만, 곁에서 본다." },
  { id: "reader",   label: "사초지기", level: 30, color: "#F5D548", desc: "본 것을 잊지 않으려 적어 두기 시작한 사람. 사초(史草)는 다듬기 전의 날것 그대로의 기록이다." },
  { id: "scholar",  label: "기사관",   level: 60, color: "#F59E0B", desc: "그 자리에 있었던 일을 맡아 남기는 사람. 남긴 기록이 다음 사람의 출발점이 된다." },
  { id: "wangsanam",label: "편수관",   level: 90, color: "#D97706", desc: "흩어진 기록을 모아 엮는 사람. 한 사람의 기록이 여럿의 역사가 되는 자리." },
  { id: "admin",    label: "뱅기노자 관리팀", level: 100, color: "#92400E", desc: "뱅기노자 관리팀" },
];

// 기존 localStorage에 남아있는 (legacy) 등급 색상을 새 Sunny Gold 팔레트로 마이그레이션.
// id 기준 매칭 — 사용자가 직접 색을 바꿨으면 건드리지 않음.
// 한 사용자가 두 차례에 걸쳐 거쳐온 팔레트(노란/금 → 블루 → Sunny Gold) 모두 잡아낸다.
const LEGACY_GRADE_COLORS = {
  guest:     ["#78716a", "#64748B"],
  member:    ["#b8b1a1", "#94A3B8"],
  reader:    ["#E8C547", "#93C5FD"],
  scholar:   ["#D4AF37", "#3B82F6"],
  wangsanam: ["#F5E6A8", "#2563EB"],
  admin:     ["#F5E6A8", "#1E3A8A"],
};
const migrateLegacyGradeColors = (grades) => {
  if (!Array.isArray(grades)) return grades;
  const byId = Object.fromEntries(DEFAULT_GRADES.map((g) => [g.id, g.color]));
  return grades.map((g) => {
    if (!g || !g.id) return g;
    const legacy = LEGACY_GRADE_COLORS[g.id];
    if (!legacy || !byId[g.id]) return g;
    const cur = (g.color || "").toLowerCase();
    const hit = legacy.some((c) => c.toLowerCase() === cur);
    return hit ? { ...g, color: byId[g.id] } : g;
  });
};

// 다양한 책 카탈로그 — 관리자 페이지에서 추가/편집. 표지(PNG)와 본문 미리보기(PDF)는
// dataURI(base64)로 localStorage에 저장. 책마다 소개/목차/저자/리뷰가 독립적으로 따라간다.
// v00.303 — 이 시드는 **서버(D1.books)가 비어 있을 때만** 쓰인다.
//   그런데 여기 적힌 두 권은 **실제로 존재하지 않는 책**이다(서버에는 왕의 길 등 6권).
//   서버가 잠깐 응답하지 않으면 없는 책이 화면에 뜬다. 화면 뼈대 확인용으로만 남기고,
//   실제 판매 정보(가격·ISBN)는 절대 여기서 읽지 않는다 — BGNJ_BOOKS 가 서버 값을 덮어쓴다.
const DEFAULT_BOOKS = [
  {
    id: "wang",
    slug: "wang",
    title: "왕의길",
    subtitle: "다섯 봉우리 아래 읽는 조선",
    author: "뱅기노자",
    publisher: "뱅기노자 프레스",
    pages: 412,
    isbn: "979-11-000-0000-0",
    priceKR: 28000,
    priceEN: 35000,
    desc: "왕의 자리에 선 자는 누구인가. 그 자리에서 무엇을 보았으며, 어떤 질문을 견뎠는가. 뱅기노자가 15년간 쌓아올린 궁궐 답사와 실록 독해의 결실을 한 권으로 엮는다. 왕의 자리가 아니라 왕이 바라본 길을 따라가는 책.",
    intro: "<p>왕의 자리에 선 자는 누구인가. 이 책은 그 자리에서 무엇을 보았는지를 묻는다.</p><p>저자 뱅기노자는 15년간 실록과 궁궐을 오가며 쌓아올린 기록을 한 권으로 엮었다. 왕의 자리가 아니라 왕이 바라본 길 — 그 시선의 각도를 오늘의 언어로 재구성한다.</p><p>총 5부 22장. 조선 27명의 왕 중 11명을 깊이 있게 다룬다.</p>",
    chapters: [
      "1부 · 다섯 봉우리의 설계",
      "2부 · 어좌 뒤에서 바라본 것",
      "3부 · 측근과 거리의 정치",
      "4부 · 길이라는 말의 무게",
      "5부 · 현대의 군주는 누구인가",
    ],
    authorBio: "뱅기노자. 커뮤니티 창립자. 15년간 조선왕조실록과 궁궐을 오갔다. 답사와 강연을 통해 조선의 왕들을 오늘의 자리에 소환한다. 『왕의길』은 그의 첫 단독 저서다.",
    coverDataUri: "",
    pdfPreviewDataUri: "",
    badges: ["출간"],
    status: "published",
    publishedAt: "2026-04-01",
    primary: true,
    order: 0,
    reviews: [],
  },
];

// 사이트 콘텐츠 — 관리자 페이지에서 직접 편집되는 메뉴 라벨, 히어로 텍스트, 푸터 문구.
// 각 섹션은 기본값 위에 사용자 편집값을 얕은 병합으로 덮어쓴다.
const DEFAULT_SITE_CONTENT = {
  nav: {
    home: "홈",
    eat: "먹고 놀자",
    sleep: "자고 놀자",
    shop: "사고 놀자",
    tour: "투어 프로그램",
    lectures: "강연",
    column: "뱅기노자 칼럼",
    community: "광장",
    book: "뱅기노자 도서",
  },
  brand: { name: "뱅기노자", sub: "BANGINOJA" },
  // v00.294.004 — 코드 기본값을 **운영 중인 실제 문구(D1)** 와 일치시킨다.
  // 사용자 보고 '아주 짧게 옛 문구가 스쳤다 사라진다'. 서버 응답 전 첫 렌더에
  // 옛 기본값('한국을 / 직접 걷고 / 천천히 읽다')이 보였다가 교체되던 것.
  // 값이 같으면 교체가 눈에 띄지 않는다.
  hero: {
    eyebrow: "BANGINOJA · 먹고 자고 놀자 와 인문학 여행",
    title1: "뱅기타고",
    title2: "한국을",
    title3: "느끼다",
    subtitle: "의식주(衣食住) 생활의 3요소에 행문(行文)이 결합되는 여정.\n먹고·자고·놀고·배우는 한국을, 뱅기노자와 함께 걷고 느낍니다.",
    ctaPrimary: "광장 참여하기 →",
    ctaSecondary: "투어 프로그램 보기",
    mapHint: "지도를 클릭해 여행지를 탐색하세요",
    // 히어로 하단 통계 카드 — value 는 동적이지만 label/sub/valueFallback 은 편집 가능.
    stats: [
      { label: '여행지',   sub: '주요 답사지 운영',   valueFallback: '전국'    },
      { label: '투어',     sub: '직접 기획 프로그램', valueFallback: '준비 중' },
      { label: '광장', sub: '함께 만드는 여행',   valueFallback: '운영 중' },
    ],
  },
  footer: {
    description: "뱅기타고 노자. 뱅기노자는 한국의 역사·문화·자연을 함께 걷고 느끼며 나누는 여행 광장입니다. 궁궐 답사부터 지역 여행까지, 함께 만들어가는 여행.",
    signature: "뱅기타고 노자 · DESIGNED IN SEOUL",
    // v00.073 — 푸터 잔존 하드코드 추출. 비면 코드 default.
    copyright: "© 2026 뱅기노자 BANGINOJA — ALL RIGHTS RESERVED",
    headingContent: "콘텐츠",
    headingInfo: "정보",
    headingContact: "연락",
  },
  // 이미지는 dataURI(base64)로 저장한다. 비워두면 기본 SVG/이모지 마크가 사용된다.
  branding: { logoDataUri: "", faviconDataUri: "" },
  og: {
    title: "뱅기노자 — 뱅기 타고 한국을 느끼다",
    description: "뱅기노자 — 뱅기 타고 한국을 느끼다. 궁궐 답사부터 지역 여행까지, 한국의 역사·문화·자연을 함께 여행하는 커뮤니티.",
    imageDataUri: "",
  },
  // 로그인/회원가입 페이지 좌측 영역 — 관리자에서 이미지/문구 직접 편집 가능.
  auth: {
    imageDataUri: "",
    eyebrow: "BANGINOJA",
    title: "뱅기 타고\n뱅기노자가 되다",
    description: "뱅기노자는 단순 여행 정보 사이트가 아닙니다. 함께 떠나고, 함께 걷고, 함께 이야기하는 여행자들의 광장입니다. 매달 새로운 답사와 칼럼이 이어집니다.",
  },
  // 푸터 연락 정보 — 관리자에서 직접 편집. 빈 값이면 해당 줄 미노출.
  // v00.144 — 사업자등록증 기준 회사 정보 추가. 전화번호 제거.
  contact: {
    email: "contact@bgnj.net",
    address: "서울특별시 서초구 서초대로73길 40, 7층 13호 (서초동, 강남오피스텔)",
    // 사업자 정보 (이용약관 부합).
    companyName: "주식회사 뱅기노자",
    ceo: "백승기",
    bizRegNo: "551-86-02188",     // 사업자등록번호
    corpRegNo: "110111-7817690",  // 법인등록번호
    founded: "2021-04-01",        // 개업일
  },
  // 뱅기노자 추천 여행지 — 관리자가 직접 추가/편집 (KMS 사이트 콘텐츠 패널). 빈 배열이면 홈에 섹션 미노출.
  // 각 항목: { id, region, name, subtitle, desc, tags(string|array), imageDataUri }
  recommendations: [],
  // v00.257 — 사이트 상단 공지/배너 (admin 관리). 메뉴 위쪽 sitewide.
  // enabled: false 면 미노출 (boot.jsx 가 가드). tone: 'info' | 'warning' | 'success' | 'danger'.
  // v00.294.013 — 사용자 요청으로 오픈 안내 배너를 내렸다.
  // 문구는 지우지 않고 남긴다 — 관리자 → 사이트 콘텐츠에서 enabled 만 켜면 그대로 돌아온다.
  // 서버(site_content_kv)에 banner 섹션이 없어 이 코드 기본값이 곧 운영 값이다.
  banner: {
    enabled: false,
    tone: 'info',
    emoji: '🌱',
    title: '홈페이지를 오픈한 지 얼마 되지 않았습니다.',
    body: '이용에 불편하신 점이 있다면 왕사들 오픈톡방에 알려주세요 — 계속 업데이트해 나가겠습니다. 현재 PC 버전 최적화로 제작되어 있습니다.',
    dismissible: false,
  },
  // 회원등급 자동승급 룰 오버라이드 — 관리자가 GradePromotionPanel 에서 편집. 빈 객체면 코드 default(BGNJ_GRADE_RULES) 사용.
  // 형태: { reader: { posts, comments, ... }, scholar: {...} }. 일부 필드만 오버라이드 가능 (default 위에 머지).
  gradeRules: {},
  // 히어로 스타일 트윗 — 관리자 '히어로' 탭에서 편집. 빈 그룹이면 코드 default(아래 BGNJ_HERO_STYLE_DEFAULT) 사용.
  // 형태: { eyebrow: {...}, title: {...}, subtitle: {...}, cta: {...}, stats: { label, value, sub } }. 일부만 오버라이드 가능.
  heroStyle: {},
  // 투어 페이지 답사 일정 — 관리자에서 항목별 편집. 빈 배열이면 페이지에서 미노출.
  // 각 항목: { t: '시간 라벨 (예: 0h 30m)', l: '내용 (예: 주요 공간 답사)' }.
  // v00.105 — 시드 비움. "비우면 미노출" 약속 준수. 운영자가 글로벌 default 채우면 모든 투어에 적용.
  tourSchedule: [],
  // 투어 페이지 준비물 — 관리자에서 항목별 편집. 빈 배열이면 페이지에서 미노출.
  // 각 항목: 문자열. v00.105 — 시드 비움.
  tourPrep: [],
  // 투어별 override (v00.066) — { [tourId]: { schedule: [{t,l}], prep: [str], templateId?: string, coverDataUri?: string } }.
  // per-tour 차별화. 키 누락 또는 빈 배열이면 위 글로벌(tourSchedule/tourPrep) fallback.
  // templateId 가 있으면 그 템플릿의 schedule/prep 사용 (직접 편집한 schedule/prep 보다 우선순위 낮음).
  // coverDataUri (v00.070) — 투어 상세 페이지 좌측 커버 이미지. 비면 placeholder.
  tourPages: {},
  // 투어 페이지 상단 인트로 (v00.070) — 답사 리스트 페이지 hero. 비면 코드 default.
  tourIntro: {
    eyebrow: 'TOUR · 답사',
    titlePrefix: '발로 읽는 ',
    titleAccent: '조선',
    subtitle: '뱅기노자와 왕사남이 직접 운영하는 프로그램. 회원 전용 신청 · 무통장 입금 결제.',
  },
  // 후기 게이팅/익명 안내 (v00.070) — TourReviewsSection 의 안내 문구. 비면 코드 default.
  tourReviewsGate: {
    gate: '후기는 참가 확정된 회원만 작성할 수 있습니다. 아직 신청 전이라면 사이드바에서 답사를 신청하고 운영자 입금 확인을 받은 뒤 다시 와 주세요.',
    anonymous: '후기 작성은 회원 전용입니다.',
    empty: '아직 등록된 후기가 없습니다. 첫 번째 후기를 남겨 주세요.',
  },
  // 글로벌 환불정책 (v00.106) — per-tour refundPolicy 가 비면 fallback. 비우면 페이지에 미노출.
  tourRefundPolicy: '',
  // === v00.073 — 전 페이지 hero/intro admin 편집화 ===========================
  // 모두 { eyebrow, titlePrefix, titleAccent, subtitle } 패턴 (tourIntro 와 동일).
  // 비우면 코드 default. SiteContentAdminPanel 에서 SectionForm 으로 편집.
  lectureIntro: {
    eyebrow: 'LECTURE · 왕사남 강연',
    titlePrefix: '왕사남 ',
    titleAccent: '강연 일정',
    subtitle: '공개 / 심화 / 현장 강연. 회원 전용 신청 · 무통장 입금 결제.',
  },
  // 강연 페이지 후기 게이팅 (v00.075) — LectureReviewsSection 안내 문구. tourReviewsGate 와 동일 구조.
  lectureReviewsGate: {
    gate: '후기는 참가 확정된 회원만 작성할 수 있습니다. 아직 신청 전이라면 사이드바에서 강연을 신청하고 운영자 입금 확인을 받은 뒤 다시 와 주세요.',
    anonymous: '후기 작성은 회원 전용입니다.',
    empty: '아직 등록된 후기가 없습니다. 첫 번째 후기를 남겨 주세요.',
  },
  // 강연 페이지 진행 흐름 (v00.075) — global default. lecturePages[id].schedule 가 있으면 override.
  // 각 항목: { t: '시간 라벨', l: '내용' }. v00.105 — 시드 비움 (비우면 미노출).
  lectureSchedule: [],
  // 강연 페이지 '참고' 안내 리스트 (v00.075). 각 항목: 문자열. v00.105 — 시드 비움.
  lectureNotes: [],
  // 강연별 override (v00.075) — { [lectureId]: { schedule: [{t,l}], notes: [str], coverDataUri?: string, templateId?: string } }.
  // 키 누락 또는 빈 배열이면 글로벌 (lectureSchedule / lectureNotes) fallback. tourPages 와 동일 패턴.
  lecturePages: {},
  // 강연 진행/참고 템플릿 모음 (v00.083) — 운영자가 자주 쓰는 패턴 저장.
  // 각 항목: { id, name, schedule: [{t,l}], notes: [str] }. tourTemplates 와 동일 구조.
  lectureTemplates: [],
  // HomePage 추천 여행지 섹션 헤딩 (v00.083) — v00.073 sweep 잔재 처리.
  recommendationsHeading: {
    eyebrow: '운영자가 다녀온 곳',
    titlePrefix: '요즘 ',
    titleAccent: '눈에 들어온',
    titleSuffix: ' 장소',
    subtitle: '직접 걷고 먹어본 뒤 다시 꺼내 보고 싶은 곳만 골랐습니다.',
  },
  // v00.163 — HomePage 전용 노출 문구. 관리자 '홈 텍스트' 탭에서 좌측 편집 + 우측 반응형 미리보기.
  // 동적 데이터(투어 제목/글 제목/책 제목 등)는 각 콘텐츠 관리자에서 관리하고, 여기서는 홈 표면의 고정 라벨/헤딩/빈 상태만 관리.
  homeText: {
    recEyebrow: '운영자가 다녀온 곳',
    recTitlePrefix: '요즘 ',
    recTitleAccent: '눈에 들어온',
    recTitleSuffix: ' 장소',
    recSubtitle: '직접 걷고 먹어본 뒤 다시 꺼내 보고 싶은 곳만 골랐습니다.',
    recAction: '전체 일정 →',
    tourEyebrow: '답사 일정',
    tourTitle: '이번에 함께 걸을 길',
    tourSubtitle: '큰 버스보다 작은 걸음에 맞춘 답사입니다. 장소의 내력과 오늘의 표정을 같이 봅니다.',
    tourAction: '전체 일정 →',
    tourNextLabel: '다음 일정',
    tourPriceLabel: '참가비',
    communityEyebrow: '광장',
    communityTitle: '다녀온 사람들의 기록',
    communitySubtitle: '좋았던 식당, 애매했던 동선, 다시 가고 싶은 골목까지 편하게 남겨주세요.',
    communityAction: '광장 가기 →',
    communityReplyLabel: '댓글',
    communityEmptyTitle: '첫 번째 여행 이야기를 써주세요',
    communityEmptySubtitle: '광장에 여행 경험을 나누면 더 많은 여행자들이 모여듭니다.',
    communityEmptyCta: '글 작성하기 →',
    columnEyebrow: '읽을거리',
    columnTitle: '길 위에서 이어지는 생각',
    columnSubtitle: '답사에서 시작해 책상 위로 돌아온 이야기들입니다.',
    columnAction: '칼럼 전체 보기 →',
    columnReadMore: '더 읽기 →',
    columnEmpty: '다음 칼럼 준비 중입니다.',
    lecturesEyebrow: '강연',
    lecturesTitle: '앉아서 먼저 떠나는 시간',
    lecturesAction: '전체 강연 보기 →',
    lectureBadge: '강연',
    heroRecentLectureLabel: '최근 강연',
    heroNextLectureLabel: '다음 강연',
    heroNextTourLabel: '다음 답사',
    heroNoLectureText: '예정된 강연이 아직 없습니다.',
    heroNoLectureCta: '전체 강연 보기 →',
    heroNoTourText: '예정된 답사가 아직 없습니다.',
    heroNoTourCta: '전체 답사 보기 →',
    venueFallback: '장소 미정',
    emptyFallback: '—',
    bookEyebrowPrefix: '뱅기노자 출판',
    bookBuyCta: '구매하기 →',
    bookKrLabel: '국문판',
    bookEnLabel: '영문판',
    bookAuthorSuffix: '지음',
  },
  communityIntro: {
    eyebrow: 'COMMUNITY · 광장',
    titlePrefix: '다섯 봉우리 ',
    titleAccent: '광장',
    subtitle: '뱅기노자이 모여 나누는 이야기. 질문도 답도 환영합니다.',
  },
  columnIntro: {
    eyebrow: 'COLUMN · 뱅기노자의 글',
    titlePrefix: '',
    titleAccent: '뱅기노자',
    titleSuffix: '가 쓰다',
    subtitle: '커뮤니티장 뱅기노자의 정기 칼럼. 조선의 왕들을 경유해 오늘을 묻는다.',
  },
  // v00.129 — 칼럼 카테고리 동적 관리. 관리자 페이지의 '뱅기노자 칼럼' 탭에서 추가/삭제 가능.
  // BGNJ_SITE_CONTENT.get().columnCategories 배열로 저장. 빈 배열이면 'all' 만 표시.
  columnCategories: ['왕의 미학', '군주의 언어', '공간의 철학', '현대의 독법'],
  bookCheckoutIntro: {
    eyebrow: 'CHECKOUT · 결제',
    titlePrefix: '주문 / ',
    titleAccent: '결제',
    subtitle: '',
  },
  // v00.295 — 도서 세일. 사용자 요청 '책은 모두 10% 세일 · 택배비는 책값에 포함'.
  //   정가(price_kr)는 건드리지 않는다. enabled:false 로 끄면 원래 가격이 그대로 돌아온다.
  //   excludeIds — 인터넷북(전자책)은 할인 불가. 제목에 '전자책' 이 들어가면 자동 제외되므로
  //   보통은 비워 둬도 된다. 특정 책만 빼고 싶을 때 쓰는 칸.
  bookSale: {
    enabled: true,
    percent: 10,
    excludeIds: [],
    shippingIncluded: true,
    note: '택배비 포함',
  },
  // v00.162 — BookPage hero. 칼럼 페이지 패턴과 동일.
  bookIntro: {
    eyebrow: 'BOOKS · 뱅기노자 도서',
    titlePrefix: '',
    titleAccent: '뱅기노자',
    titleSuffix: '가 짓다',
    subtitle: '한국의 역사와 풍경을, 책으로.',
  },
  faqIntro: {
    eyebrow: 'FAQ · 자주 묻는 질문',
    titlePrefix: '',
    titleAccent: '자주 묻는',
    titleSuffix: ' 질문',
    subtitle: '가입·결제·강연·답사·책 주문에 관해 자주 들어오는 질문을 정리했습니다.',
  },
  myPageIntro: {
    eyebrow: 'MY PAGE · 회원 정보',
    // {name} 토큰은 사용자 이름으로 치환. 한국어 자연스러움 위해 prefix 비고 toggleAccent 만 {name}.
    titlePrefix: '',
    titleAccent: '{name}',
    titleSuffix: ' 님의 서재',
    subtitle: '뱅기노자에서의 계정 상태, 예정된 프로그램, 최근 활동을 한 곳에서 확인합니다.',
  },
  // EatSleepShop 3 페이지 — { eyebrow, title, sub, desc, accent, categories } 구조.
  // v00.105 — categories 도 admin 편집 가능 (이전엔 코드 default).
  eatIntro: {
    eyebrow: 'EAT · 먹고 놀자',
    title: '먹고 놀자',
    sub: '한국의 맛, 한 끼의 인문학',
    desc: '식(食) — 지역의 식재료와 손맛을 따라가는 여정. 뱅기노자와 함께 검증된 식당과 종가 음식을 만납니다.',
    accent: '#E8A540',
    categories: ['전통 한정식', '향토 음식', '시장 먹거리', '제철 식재', '주안상·발효'],
  },
  sleepIntro: {
    eyebrow: 'STAY · 자고 놀자',
    title: '자고 놀자',
    sub: '머무는 곳에서 시작되는 여행',
    desc: '주(住) — 한옥·전통 게스트하우스·고택 스테이까지. 머무는 시간이 곧 풍경이 되는 숙박을 큐레이션합니다.',
    accent: '#5A8FBF',
    categories: ['한옥 스테이', '고택 / 종가', '게스트하우스', '템플 스테이', '농가 체험'],
  },
  shopIntro: {
    eyebrow: 'SHOP · 사고 놀자',
    title: '사고 놀자',
    sub: '집으로 가져오는 한국의 손길',
    desc: '의(衣) + 토산 — 지역 장인의 공예와 토산물을 한자리에. 손에 닿는 한국을 가져갑니다.',
    accent: '#9C6FB3',
    categories: ['전통 공예', '지역 토산물', '의류·전통 직물', '도자·금속', '보존·발효 식품'],
  },
  // v00.106 — 놀자 시리즈 콘텐츠 (파트너 가게 / 추천 숙소 / 특산품 등). 각 항목:
  //   { id, name, region, address, category, desc, imageUrl, link, tags }
  // 비면 페이지에서 콘텐츠 섹션 미노출 (인트로만 표시).
  eatItems: [],
  sleepItems: [],
  shopItems: [],
  // 답사 일정/준비물 템플릿 모음 (v00.066) — 운영자가 자주 쓰는 패턴 저장.
  // 각 항목: { id, name, schedule: [{t,l}], prep: [str] }.
  // 투어편집 시 드롭다운에서 선택 → 자동 채움. 직접 편집도 동시 가능.
  tourTemplates: [],
  // 푸터 스타일 트윗 — 관리자 '사이트 콘텐츠' 푸터 섹션에서 편집. 빈 그룹이면 코드 default(BGNJ_FOOTER_STYLE_DEFAULT).
  // 형태: { description: {...}, signature: {...}, heading: {...} }.
  footerStyle: {},
};

window.BGNJ_HOME_TEXT_DEFAULT = { ...(DEFAULT_SITE_CONTENT.homeText || {}) };

// 히어로 스타일 default — saveSection('heroStyle', value) 가 비면 이 값을 사용.
// HomePage Hero 가 BGNJ_HERO_STYLE() 헬퍼로 읽어 인라인 스타일에 적용.
window.BGNJ_HERO_STYLE_DEFAULT = {
  eyebrow:  { fontSize: 13, fontWeight: 600, letterSpacing: 0.02, color: '--ink-2', textTransform: 'none' },
  // v00.289 — accentColor 를 --primary(옐로우)에서 --secondary(Caramel Ink)로.
  // 히어로 둘째 줄 전체가 옐로우라 "옐로우는 인터랙션 상태에만, 5% 면적" 자체 원칙을 히어로가 어기고 있었다.
  // 대형 노란 글자는 값싸 보이는 가장 빠른 길이기도 하다. 옐로우는 CTA 버튼 하나에만 남긴다.
  title:    { fontSize: 58, fontWeight: 800, lineHeight: 1.1, letterSpacing: 0, color: '--ink', accentColor: '--secondary', textAlign: 'left' },
  subtitle: { fontSize: 16, fontWeight: 500, lineHeight: 1.85, color: '--ink-2', maxWidth: 560, textAlign: 'left' },
  cta:      { fontWeight: 700, textTransform: 'none' },
  stats:    {
    label: { fontSize: 10, fontWeight: 600, letterSpacing: 0.22, color: '--ink-2', textTransform: 'uppercase' },
    value: { fontSize: 22, fontWeight: 600, color: '--ink' },
    sub:   { fontSize: 12, color: '--ink-3' },
  },
  // 모바일 별도 트윗 (v00.058) — 일부 필드만 오버라이드 가능.
  // ≤600px (matchMedia) 에서 데스크탑 위에 머지. 비어있으면 데스크탑 그대로.
  mobile: {
    title:    { fontSize: 36, lineHeight: 1.15 },
    subtitle: { fontSize: 14, lineHeight: 1.7, maxWidth: 360 },
    stats:    { value: { fontSize: 18 }, label: { fontSize: 9 }, sub: { fontSize: 11 } },
  },
};
// 머지된 effective 스타일 (override + default).
// force ∈ {'desktop', 'mobile'} 또는 undefined(자동 — matchMedia ≤600px).
window.BGNJ_HERO_STYLE = function (force) {
  try {
    const sc = window.BGNJ_SITE_CONTENT?.get?.() || {};
    const o = (sc.heroStyle && typeof sc.heroStyle === 'object') ? sc.heroStyle : {};
    const d = window.BGNJ_HERO_STYLE_DEFAULT;
    const isMobile = force === 'mobile' || (force == null && (window.matchMedia && window.matchMedia('(max-width: 600px)').matches));
    const mob = isMobile ? { ...(d.mobile || {}), ...(o.mobile || {}) } : {};
    const mergeWithMobile = (group, defaultMobile) => {
      const desktop = { ...d[group], ...(o[group] || {}) };
      const mobileGroup = isMobile ? { ...(defaultMobile || {}), ...(mob[group] || {}) } : {};
      return { ...desktop, ...mobileGroup };
    };
    const mergeStats = () => {
      const result = { label: {}, value: {}, sub: {} };
      for (const k of ['label', 'value', 'sub']) {
        const desktop = { ...d.stats[k], ...(o.stats?.[k] || {}) };
        const mobileK = isMobile ? { ...(d.mobile?.stats?.[k] || {}), ...(mob.stats?.[k] || {}) } : {};
        result[k] = { ...desktop, ...mobileK };
      }
      return result;
    };
    return {
      eyebrow:  mergeWithMobile('eyebrow',  d.mobile?.eyebrow),
      title:    mergeWithMobile('title',    d.mobile?.title),
      subtitle: mergeWithMobile('subtitle', d.mobile?.subtitle),
      cta:      mergeWithMobile('cta',      d.mobile?.cta),
      stats:    mergeStats(),
    };
  } catch { return window.BGNJ_HERO_STYLE_DEFAULT; }
};

// === 푸터 스타일 (v00.056) ============================================
// site_content_kv.footerStyle 오버라이드 + 코드 default 머지. Shell.jsx Footer 가 BGNJ_FOOTER_STYLE() 적용.
window.BGNJ_FOOTER_STYLE_DEFAULT = {
  description: { fontSize: 13, fontWeight: 400, lineHeight: 1.7, color: '--ink-2', maxWidth: 360 },
  signature:   { fontSize: 11, fontWeight: 600, letterSpacing: 0.18, color: '--ink-3', textTransform: 'uppercase' },
  heading:     { fontSize: 12, fontWeight: 700, letterSpacing: 0.12, color: '--ink' },
};
window.BGNJ_FOOTER_STYLE = function () {
  try {
    const sc = window.BGNJ_SITE_CONTENT?.get?.() || {};
    const o = (sc.footerStyle && typeof sc.footerStyle === 'object') ? sc.footerStyle : {};
    const d = window.BGNJ_FOOTER_STYLE_DEFAULT;
    return {
      description: { ...d.description, ...(o.description || {}) },
      signature:   { ...d.signature,   ...(o.signature   || {}) },
      heading:     { ...d.heading,     ...(o.heading     || {}) },
    };
  } catch { return window.BGNJ_FOOTER_STYLE_DEFAULT; }
};

// 게시판 분류 — 각 카테고리에 최소 등급(minLevel) 지정 시 접근 제한
const DEFAULT_CATEGORIES = [
  { id: "notice",   label: "공지",  boardType: "community", minLevel: 0,  postMinLevel: 100, desc: "운영진 공지 (읽기: 누구나 · 쓰기: 관리자)" },
  { id: "free",     label: "자유",  boardType: "community", minLevel: 10, postMinLevel: 10,  desc: "자유 게시판 (쓰기: 회원)" },
  // v00.294 — 질문(0건) → 여행 감상문 게시판으로 교체, 정보(0건) 폐쇄.
  // v00.295 — 사용자 요청으로 이름 정리. id 는 그대로 둔다(글·첨부 참조가 전부 따라와야 하므로).
  //   '걸어서독립운동속으로' → '신지식 청년사관' · 폐쇄했던 정보 자리에 '국민사학자' 신설.
  // v00.304 — 말머리(prefixes) 기본값. 서버(categories_kv.prefixes_json)와 같은 값을 둔다.
  //   여기가 비어 있으면 서버가 잠깐 느린 사이 글쓰기 화면의 말머리 칸이 통째로 사라진다
  //   (boardPrefixes.length > 0 일 때만 그리므로). 서버 말머리를 고치면 여기도 함께 고칠 것.
  { id: "walk-independence",  label: "신지식 청년사관", boardType: "community", minLevel: 0, postMinLevel: 10, prefixes: ["걸어서 독립운동 속으로"], desc: "걸어서 만나는 독립운동의 자취 — 여행 감상문 (읽기: 누구나 · 쓰기: 로그인 회원)" },
  { id: "national-historian", label: "국민사학자",      boardType: "community", minLevel: 0, postMinLevel: 10, desc: "" },
  // v00.303 — 서버(D1.categories_kv)와 일치시킨다.
  //   전에는 `press`(언론보도)·`hangyeon-forum`(한켠역사문화포럼)이 **여기에 없었다.**
  //   서버가 잠깐이라도 응답하지 않으면 그 두 게시판이 통째로 안 보인다.
  //   반대로 `column`(칼럼)은 **코드에만 있는 유령**이었다 — 서버에 그런 행이 없고,
  //   칼럼은 `user_columns` 로 따로 관리된다. 지운다.
  { id: "press",          label: "언론보도",        boardType: "community", minLevel: 0, postMinLevel: 10, desc: "" },
  { id: "hangyeon-forum", label: "한켠역사문화포럼", boardType: "community", minLevel: 0, postMinLevel: 10, desc: "한켠에서 열리는 역사·문화 포럼의 기록과 논의 (읽기: 누구나 · 쓰기: 로그인 회원)" },
];

const DEFAULT_COMMUNITY_POSTS = [
  { id: 1, categoryId: "free", category: "자유", title: "첫 답사 후기 — 창덕궁 후원 야간 프로그램", author: "돌담아래", replies: 24, views: 512, date: "2026.04.17", hot: true },
  { id: 4, categoryId: "free", category: "자유", title: "뱅기노자 선생님 강연 들은 후기 (긴 글 주의)", author: "봄밤의자", replies: 33, views: 876, date: "2026.04.14" },
  { id: 7, categoryId: "free", category: "자유", title: "어좌 뒤 병풍 — 왜 하필 다섯 봉우리일까", author: "고요한아침", replies: 27, views: 453, date: "2026.04.11" },
];

const DEFAULT_USERS = [
  {
    id: "user-admin",
    name: "관리자",
    email: "admin@admin.admin",
    passwordHash: hashPassword("admin"),
    isAdmin: true,
    gradeId: "admin",
    profile: null,
    consents: { terms: true, marketing: false, thirdParty: false },
    joinedAt: "2026-04-25T00:00:00.000Z",
  },
];

// v00.049: 시드(DEFAULT_USERS) 자동 주입 폐지. BGNJ_AUTH._usersCache(서버 D1.users) 가 진실.
// localStorage.bgnj_users 는 빈 배열로 초기화되며, 호환을 위해 키만 유지.
const ensureUsersSeeded = (users) => {
  return Array.isArray(users) ? users.slice() : [];
};

const normalizeCommunityPost = (post) => {
  const categoryId = post.categoryId
    || ({ "공지": "notice", "자유": "free", "신지식 청년사관": "walk-independence", "국민사학자": "national-historian",
          "걸어서독립운동속으로": "walk-independence" }[post.category])
    || "free";
  const category = post.category
    || (DEFAULT_CATEGORIES.find((item) => item.id === categoryId)?.label || "자유");
  return {
    ...post,
    categoryId,
    category,
    replies: post.replies ?? 0,
    views: post.views ?? 0,
  };
};

// v00.046: 커뮤니티 게시글 seed 주입 폐지 — 모든 게시글은 서버(D1) source-of-truth.
// localStorage 의 bgnj_community_posts 는 더 이상 시드를 채우지 않고, 사용자가 직접 작성했으나
// 서버 동기화 전인 임시 저장본만 보관 (legacyUserPosts merge 로직은 유지).
const ensureCommunityPostsSeeded = (posts, legacyUserPosts) => {
  const stored = Array.isArray(posts) ? posts.map(normalizeCommunityPost) : [];
  const next = stored.slice();
  (Array.isArray(legacyUserPosts) ? legacyUserPosts : []).map(normalizeCommunityPost).forEach((post) => {
    if (!next.find((item) => String(item.id) === String(post.id))) {
      next.unshift(post);
    }
  });
  return next;
};

// === BGNJ_STORES — 클라이언트 측 데이터 저장소 ===========================
// 각 키의 운영 의미 (v00.048 정리):
//   🌐 server-backed   : 서버(D1) source-of-truth. 여기는 캐시/임시 머지용일 뿐, 화면 콘텐츠는 BGNJ_* 헬퍼 경유로 노출. (정합성 OK)
//   💾 local intentional: 사용자 임시 상태 (drafts/session/cart) — 의도적으로 로컬 보관.
//   ⚠ legacy            : 과거 로컬-퍼스트 시절 잔재. 마이그레이션 진행 중. 새 코드는 BGNJ_* 헬퍼만 사용.
//   💀 dead             : 더 이상 어떤 화면도 읽지 않음. 다음 사이클에 제거 예정.
//
//   grades                🌐 server-backed (App init 에서 BGNJ_API.grades.list 로 덮어씀, 미정의면 시드)
//   categories            🌐 server-backed (App init 에서 BGNJ_API.categories.list 로 덮어씀)
//   communityPosts        ⚠ legacy — listPosts 가 _serverPosts merge 시 localOnly 필터로만 사용. v00.046 시드 주입 폐지
//   userPosts             💾 local intentional — 사용자 작성 임시본 (서버 동기화 전)
//   (v00.079 제거: comments — 서버가 source. v00.306.004 부터 BGNJ_COMMENTS._cache)
//   userColumns           ⚠ legacy — BGNJ_COLUMNS._columns 가 서버 source. 호환 잔재
//   users                 ⚠ legacy — 인증은 BGNJ_AUTH/D1.users 가 진실. 시드(DEFAULT_USERS) 잔재
//   session               💾 local intentional — 세션 토큰 캐시 (서버 검증 후 보관)
//   (v00.051 제거: bookmarks — BGNJ_COMMUNITY._bookmarks 서버 캐시가 단독 source)
//   reports               ⚠ legacy — D1.reports 로 마이그레이션 (admin Report 패널)
//   notifications         🌐 server-backed (캐시 — refreshNotifications 가 서버에서 채움)
//   columnEngagement      🌐 server-backed (likes/views — BGNJ_API.columns.like/view)
//   bankAccount           🌐 server-backed (D1.bank_account)
//   bookOrders            ⚠ legacy — BGNJ_BOOK_ORDERS 가 서버 source
//   bookReviews           ⚠ legacy — BGNJ_BOOKS.refreshReviews 사용
//   tourReviews           ⚠ legacy — BGNJ_TOURS.listReviews 가 _reviewsByTour 사용
//   (v00.049 제거된 dead 키: lectureOverrides / lectureRegistrations / tourOverrides / tourReservations)
//   legalDocs             🌐 server-backed (BGNJ_LEGAL.refresh)
//   lectureReviews        ⚠ legacy
//   auditLog              🌐 server-backed (D1.audit_log)
//   siteContent           🌐 server-backed (BGNJ_SITE_CONTENT)
//   books                 🌐 server-backed (BGNJ_BOOKS)
//   faqs                  🌐 server-backed (BGNJ_FAQ)
window.BGNJ_STORES = {
  storageVersion: BGNJ_STORAGE_VERSION,
  grades: (() => {
    const raw = _asArray(_lsGet('bgnj_grades', DEFAULT_GRADES), DEFAULT_GRADES.slice());
    const migrated = migrateLegacyGradeColors(raw);
    // 색상이 실제로 바뀐 경우에만 캐시 업데이트(한 번만 발생)
    if (raw.some((g, i) => g && migrated[i] && g.color !== migrated[i].color)) {
      try { _lsSet('bgnj_grades', migrated); } catch (_e) { console.warn('[bgnj] data.js:1073 오류(무시하고 진행)', _e); }
    }
    return migrated;
  })(),
  categories: _asArray(_lsGet('bgnj_categories', DEFAULT_CATEGORIES), DEFAULT_CATEGORIES.slice()),
  communityPosts: ensureCommunityPostsSeeded(_lsGet('bgnj_community_posts', []), _lsGet('bgnj_user_posts', [])),
  userPosts: _asArray(_lsGet('bgnj_user_posts', [])),
  // v00.079: comments 키 제거. BGNJ_COMMENTS._cache(서버 fetch) 가 단독 source. D1 이 진실.
  userColumns: _asArray(_lsGet('bgnj_user_columns', [])),
  users: ensureUsersSeeded(_lsGet('bgnj_users', [])),
  session: _asRecord(_lsGet('bgnj_session', null), null),
  // v00.051: bookmarks 키 제거. BGNJ_COMMUNITY._bookmarks(서버 캐시)가 단독 source.
  // v00.063: reports 키 제거. BGNJ_COMMUNITY._reports(서버 fetch 캐시) + 서버 metrics endpoint(v00.062) 가 source.
  notifications: _asRecord(_lsGet('bgnj_notifications', {})),
  columnEngagement: _asRecord(_lsGet('bgnj_column_engagement', {})),
  // v00.049: lectureOverrides / lectureRegistrations / tourOverrides / tourReservations 제거 (dead).
  bankAccount: _asRecord(_lsGet('bgnj_bank_account', { bankName: "", accountNumber: "", holder: "", memo: "입금자명에 강연 신청자 본명 + 강연번호를 남겨 주세요." }), { bankName: "", accountNumber: "", holder: "", memo: "입금자명에 강연 신청자 본명 + 강연번호를 남겨 주세요." }),
  // v00.186 — bookOrders/bookReviews/tourReviews/lectureReviews 4 dead store 제거.
  // 실제 데이터는 BGNJ_BOOK_ORDERS._orders / BGNJ_BOOKS.* / BGNJ_TOURS._reviews / BGNJ_LECTURES._reviews 에서 D1 fetch.
  // 위 4 STORES 슬롯은 어디서도 읽기/쓰기 안 됨 (purgeLegacyStorage 가 키도 제거).
  legalDocs: _asRecord(_lsGet('bgnj_legal_docs', {
    // v00.261 — '접속 기록' 항목 추가 (GDPR Art 13 / 한국 PIPA 투명성 의무).
    // last_login_at 컬럼을 신설하면서 수집 사실을 처방침에 명시. 본 default 는 fallback —
    // 실제 D1 legal_docs.privacy 가 우선. 관리자 페이지에서 동일 내용으로 갱신 필요.
    privacy: {
      title: "개인정보 처리방침",
      body:
        "<p>뱅기노자 사이트는 회원 가입과 운영을 위해 최소한의 개인정보를 수집·이용합니다.</p>"
        + "<h4>수집 항목</h4>"
        + "<ul>"
        + "<li>필수: 이메일, 이름, 비밀번호(단방향 해시 저장)</li>"
        + "<li>자동 수집(접속 기록): <strong>마지막 접속 일시</strong> — 휴면 계정 식별, 보안 모니터링, 서비스 운영 목적</li>"
        + "</ul>"
        + "<p>접속 기록은 IP/단말 정보를 저장하지 않으며, 단일 timestamp 만 덮어쓰기 방식으로 보관합니다. 계정 탈퇴 시 모든 개인정보와 함께 즉시 파기됩니다.</p>"
        + "<p>이 문서는 관리자 페이지에서 직접 수정할 수 있습니다.</p>",
      updatedAt: null,
    },
    terms:   { title: "이용약관",          body: "<p>뱅기노자 사이트의 이용약관입니다.</p><p>이 문서는 관리자 페이지에서 직접 수정할 수 있습니다.</p>", updatedAt: null },
  })),
  // v00.186 — lectureReviews 도 dead. 위 주석 참고.
  auditLog: _asArray(_lsGet('bgnj_audit_log', [])),
  siteContent: _asRecord(_lsGet('bgnj_site_content', {}), {}),
  books: _asArray(_lsGet('bgnj_books', DEFAULT_BOOKS), DEFAULT_BOOKS.slice()),
  faqs: _asArray(_lsGet('bgnj_faqs', [
    { id: 'faq-1', question: "회원가입은 어떻게 하나요?", answer: "상단 로그인 화면에서 '회원가입' 탭을 눌러 이메일과 비밀번호를 등록하면 즉시 가입됩니다.", category: '계정', order: 0 },
    { id: 'faq-2', question: "강연·답사 결제는 어떻게 진행되나요?", answer: "현재는 무통장 입금만 지원합니다. 신청 → 안내 계좌로 입금 → 운영자 입금 확인 → 참가 확정 순으로 진행됩니다.", category: '결제', order: 1 },
    { id: 'faq-3', question: "주문 취소 / 환불은 가능한가요?", answer: "마이페이지에서 입금 확인 전 단계의 주문은 직접 취소할 수 있습니다. 환불 처리는 운영자에게 문의해 주세요.", category: '결제', order: 2 },
  ])),
};
// v00.181 audit — BGNJ_SAVE.* 는 모두 **localStorage cache writeback** 용도.
// 사용자 룰 (feedback_server_first_storage.md): admin 편집은 무조건 D1. localStorage 단독 저장 금지.
// 따라서 모든 BGNJ_SAVE.* 호출은 BGNJ_API.<domain>.* D1 호출 직후에만 사용해야 함.
//
// 항목별 server 매핑 상태:
//   ✅ grades        — D1 grades_kv (BGNJ_API.grades.upsert/remove)
//   ✅ categories    — D1 categories_kv (BGNJ_API.categories.create/update/remove)
//   ✅ communityPosts — D1 posts (BGNJ_API.posts.*)
//   ✅ userColumns   — D1 user_columns (BGNJ_API.columns.*)
//   ✅ users         — D1 users (BGNJ_API.admin.users.*)
//   ✅ session       — D1 sessions (BGNJ_API.auth.*) — _SESSION_KEY FCP 캐시 별개
//   ✅ notifications — D1 notifications (BGNJ_API.notifications.*)
//   ✅ bankAccount   — D1 bank_accounts (BGNJ_API.admin.bankAccounts.*)
//   ✅ legalDocs     — D1 legal_docs (BGNJ_API.legal.*)
//   ✅ faqs          — D1 faqs (BGNJ_API.faqs.*)
//   ✅ siteContent   — D1 site_content_kv (BGNJ_API.siteContent.*)
//   ✅ books         — D1 books (BGNJ_API.books.*)
//   ✅ auditLog      — D1 audit_log (BGNJ_API.auditLog.*)
//   💾 userPosts     — local intentional (사용자 임시 글, §2.9)
//   💾 columnEngagement — local intentional (좋아요·읽음 자동 기록 — D1 column_engagement 마이그 후보)
//
// v00.186 — bookOrders/bookReviews/tourReviews/lectureReviews 4 항목은 dead 였음 (D1 backed via
// BGNJ_BOOK_ORDERS / BGNJ_BOOKS / BGNJ_TOURS / BGNJ_LECTURES 의 _orders/_reviews 캐시).
// BGNJ_STORES + BGNJ_SAVE 슬롯에서 제거됨. legacy 마커 4개 → 0.
//
// resetGrades / resetCategories 는 default 값으로 BGNJ_STORES + localStorage 만 reset.
// 진짜 reset 은 호출자가 BGNJ_API 로 D1 도 갱신해야 함 (예: AdminGradePanel.resetAll v00.181).
window.BGNJ_SAVE = {
  grades: () => _lsSet('bgnj_grades', window.BGNJ_STORES.grades),
  categories: () => _lsSet('bgnj_categories', window.BGNJ_STORES.categories),
  communityPosts: () => _lsSet('bgnj_community_posts', window.BGNJ_STORES.communityPosts),
  userPosts: () => _lsSet('bgnj_user_posts', window.BGNJ_STORES.userPosts),
  // v00.079: comments save 핸들러 제거 — BGNJ_COMMENTS._cache(서버 fetch) 가 source.
  userColumns: () => _lsSet('bgnj_user_columns', window.BGNJ_STORES.userColumns),
  users: () => _lsSet('bgnj_users', window.BGNJ_STORES.users),
  session: () => _lsSet('bgnj_session', window.BGNJ_STORES.session),
  // v00.051: bookmarks save 핸들러 제거 — BGNJ_COMMUNITY._bookmarks(서버 캐시) 가 source.
  // v00.063: reports save 핸들러 제거 — BGNJ_COMMUNITY._reports(서버 fetch) 가 source.
  notifications: () => _lsSet('bgnj_notifications', window.BGNJ_STORES.notifications),
  columnEngagement: () => _lsSet('bgnj_column_engagement', window.BGNJ_STORES.columnEngagement),
  // v00.049: lectureOverrides / lectureRegistrations / tourOverrides / tourReservations save 핸들러 제거.
  bankAccount: () => _lsSet('bgnj_bank_account', window.BGNJ_STORES.bankAccount),
  // v00.186 — 4 dead BGNJ_SAVE.* 제거 (bookOrders/bookReviews/tourReviews/lectureReviews) — 호출처 0건 검증.
  legalDocs: () => _lsSet('bgnj_legal_docs', window.BGNJ_STORES.legalDocs),
  faqs: () => _lsSet('bgnj_faqs', window.BGNJ_STORES.faqs),
  siteContent: () => _lsSet('bgnj_site_content', window.BGNJ_STORES.siteContent),
  books: () => _lsSet('bgnj_books', window.BGNJ_STORES.books),
  auditLog: () => _lsSet('bgnj_audit_log', window.BGNJ_STORES.auditLog),
  resetGrades: () => { window.BGNJ_STORES.grades = DEFAULT_GRADES.slice(); _lsSet('bgnj_grades', window.BGNJ_STORES.grades); },
  resetCategories: () => { window.BGNJ_STORES.categories = DEFAULT_CATEGORIES.slice(); _lsSet('bgnj_categories', window.BGNJ_STORES.categories); try { window.dispatchEvent(new CustomEvent('bgnj-categories-refresh')); } catch (_e) { console.warn('[bgnj] data.js:1171 오류(무시하고 진행)', _e); } },
};

window.BGNJ_DB = {
  version: BGNJ_STORAGE_VERSION,
  mode: "local-first",
  entities: ["users", "session", "communityPosts", "comments", "userColumns", "grades", "categories", "reports", "notifications", "columnEngagement", "bankAccount", "bookOrders", "bookReviews", "tourReviews", "lectureReviews", "auditLog", "legalDocs", "faqs"],
  note: "현재는 GitHub Pages 정적 배포 환경에 맞춘 local-first 저장 구조입니다. 이후 외부 DB로 교체할 때도 동일한 엔티티 구조를 유지하는 것을 기본 원칙으로 합니다.",
};

// 인증은 Cloudflare Worker(BGNJ_API)에 위임된다.
// 세션 쿠키(bgnj_session, HttpOnly)는 서버가 관리하고, 클라이언트는 사용자 메타를
// localStorage('bgnj_session_user')에 캐시해 첫 페인트 속도를 확보한다.
// API 호출 실패 시에는 캐시를 유지(네트워크 단절 시 사용자 경험 보존).
window.BGNJ_AUTH = {
  hashPassword, // legacy — 외부 코드 호환용. 신규 비밀번호 검증에는 사용되지 않음.
  _SESSION_KEY: 'bgnj_session_user',
  // v00.161 — PII sanitize (P1-2). localStorage 캐시에서 phone/birthdate/address 제거.
  // in-memory state 는 그대로 — 호출자가 받은 user 객체는 unchange.
  // 다음 페이지 reload 시 캐시는 PII 빈 상태 → boot.jsx 의 refreshSession 이 server 에서 full user 가져와 setUser → 정상.
  _PII_PROFILE_KEYS: ['phone', 'birthdate', 'address', 'addressDetail', 'zip'],
  _sanitizeForCache(user) {
    if (!user) return null;
    const { profile, ...rest } = user;
    if (!profile) return rest;
    const cleanProfile = { ...profile };
    for (const k of this._PII_PROFILE_KEYS) delete cleanProfile[k];
    return { ...rest, profile: cleanProfile };
  },
  _readCache() {
    try { const raw = localStorage.getItem(this._SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
  },
  _writeCache(user) {
    try {
      if (user) localStorage.setItem(this._SESSION_KEY, JSON.stringify(this._sanitizeForCache(user)));
      else localStorage.removeItem(this._SESSION_KEY);
    } catch (_e) { console.warn('[bgnj] 저장소 정리 (data.js:1207)', _e); }
  },
  getSessionUser() {
    return this._readCache();
  },
  // v00.049: users 키 서버 일원화. 시드(DEFAULT_USERS) 폴백 폐지. _usersCache(서버) 만 사용.
  // 관리자 패널은 mount 시 refreshUsers() 를 await 로 호출하는 것이 권장됨.
  listUsers() {
    return (this._usersCache || []).slice();
  },
  // 페이지 진입 시 1회 호출 — 서버 쿠키로 진짜 세션 검증 후 캐시 갱신.
  // 401(세션 없음) 이면 좀비 캐시를 즉시 비워 클라이언트가 잘못된 사용자로 보이지 않도록 한다.
  // 그 외 네트워크 단절은 캐시를 유지(오프라인 UX 보존).
  async refreshSession() {
    try {
      const { user } = await window.BGNJ_API.me();
      this._writeCache(user || null);
      return user || null;
    } catch (err) {
      if (err?.status === 401) {
        this._writeCache(null);
        return null;
      }
      return this._readCache();
    }
  },
  // 인증 흐름의 에러를 구조화해 UI 가 코드/원인/가이드를 분리해 노출할 수 있게 한다.
  _classifyAuthError(err, fallback) {
    const kind = err?.kind || 'unknown';
    const code = err?.code || (err?.status ? `HTTP_${err.status}` : 'UNKNOWN');
    const status = err?.status || null;
    const serverMsg = err?.body?.error || null;
    let message = serverMsg || err?.message || fallback;
    let hint = '';
    if (kind === 'network') {
      hint = '인터넷 연결 또는 서버 도달이 차단됐습니다. 네트워크/방화벽/광고차단/CORS 설정을 확인해 주세요. (요청 주소: ' + (err?.url || '?') + ')';
    } else if (status === 401) {
      hint = '이메일 또는 비밀번호가 올바르지 않습니다. 다시 확인해 주세요.';
    } else if (status === 403) {
      hint = '계정이 정지됐거나 접근 권한이 없습니다. 운영자에게 문의해 주세요.';
    } else if (status === 409) {
      hint = '이미 가입된 이메일입니다. 로그인 탭으로 이동해 주세요.';
    } else if (status === 400) {
      hint = '입력값이 올바르지 않습니다. 안내 메시지를 확인해 주세요.';
    } else if (status >= 500) {
      hint = '서버 일시 오류입니다. 잠시 후 다시 시도해 주세요. 반복되면 운영자에게 문의해 주세요.';
    } else if (kind === 'parse') {
      hint = '서버 응답을 해석할 수 없습니다. 운영자에게 문의해 주세요.';
    }
    return { ok: false, code, status, kind, message, hint, url: err?.url || null };
  },
  async signIn({ email, password }) {
    try {
      const res = await window.BGNJ_API.login({ email, password });
      // 2026-12-02 D4 — TOTP 를 등록한 관리자: 세션은 아직 없고 6자리 코드가 필요하다.
      if (res?.totpRequired) return { ok: false, totpRequired: true, pending: res.pending };
      const { user } = res;
      this._writeCache(user);
      return { ok: true, user };
    } catch (err) {
      return this._classifyAuthError(err, '로그인 중 오류가 발생했습니다.');
    }
  },
  async signInTotp({ pending, code }) {
    try {
      const { user } = await window.BGNJ_API.loginTotp({ pending, code });
      this._writeCache(user);
      return { ok: true, user };
    } catch (err) {
      return this._classifyAuthError(err, '인증 코드 확인 중 오류가 발생했습니다.');
    }
  },
  async signUp(payload) {
    try {
      const { user } = await window.BGNJ_API.signup({
        email: payload.email,
        name: payload.name,
        password: payload.password,
        profile: payload.profile || null,
        consents: payload.consents,
      });
      this._writeCache(user);
      return { ok: true, user };
    } catch (err) {
      return this._classifyAuthError(err, '회원가입 중 오류가 발생했습니다.');
    }
  },
  async signOut() {
    // v00.294.009 — 서버 로그아웃 실패를 삼키던 자리. 로컬 세션은 어차피 지우므로
    // 화면상 로그아웃은 되지만 **서버 세션은 살아 있다** — 공용 PC 라면 그대로 위험이다.
    // 로컬 정리는 무조건 하되(로그아웃 자체를 막으면 더 나쁘다), 사실은 알린다.
    let serverOk = true;
    try {
      await window.BGNJ_API.logout();
    } catch (err) {
      serverOk = false;
      console.warn('[BGNJ_AUTH.signOut] 서버 로그아웃 실패 — 서버 세션이 남아 있을 수 있음:', err);
    }
    this._writeCache(null);
    if (!serverOk) {
      try {
        window.BGNJ_TOAST?.error?.('이 기기에서는 로그아웃됐지만 서버 연결에 실패했습니다. 공용 PC 라면 네트워크 연결 후 다시 로그아웃해 주세요.');
      } catch (_e) { console.warn('[bgnj] 토스트가 없어도 로그아웃 자체는 끝내야 한다 (data.js:1297)', _e); }
    }
    return null;
  },

  // v00.131 — 본인 프로필 수정 (마이페이지). 워커 PATCH /api/me 위임.
  // payload = { name?, profile?: { phone, birthdate, address, addressDetail, interest, ... } }
  async updateProfile(payload) {
    try {
      const { user } = await window.BGNJ_API.updateProfile(payload);
      this._writeCache(user || null);
      try { window.dispatchEvent(new CustomEvent('bgnj-session-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1308)', _e); }
      return { ok: true, user };
    } catch (err) {
      return this._classifyAuthError(err, '프로필 수정 실패');
    }
  },

  // ── 관리자 운영 (서버 source of truth) ─────────────────────
  // 모든 회원 변경은 PATCH /api/admin/users/:id 또는 DELETE 로 D1 에 영속.
  // 호출 측은 await 으로 사용. listUsers() 는 _usersCache 를 쓰는데, 변경 후 refreshUsers() 호출 권장.
  _usersCache: [],
  async refreshUsers({ q } = {}) {
    try {
      const { users } = await window.BGNJ_API.admin.users.list({ q });
      // v00.231 — 비-배열 응답(null/undefined/object) 으로 캐시가 빈 배열 덮어쓰던 데이터-사라짐 버그 방어.
      if (!Array.isArray(users)) { try { console.warn('[BGNJ_AUTH.refreshUsers] non-array response — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:1323 오류(무시하고 진행)', _e); } return this._usersCache.slice(); }
      this._usersCache = users.map((u) => ({
        id: u.id, email: u.email, name: u.name,
        isAdmin: !!u.is_admin, gradeId: u.grade_id,
        suspended: !!u.suspended,
        suspendedReason: u.suspended_reason || '',
        joinedAt: u.created_at,
        // v00.261 — 마지막 접속일 (관리자 회원 탭). schema-v10 미적용 시 null.
        lastLoginAt: u.last_login_at || null,
        profile: _safeJson(u.profile_json, null, 'users.profile_json'),
        consents: _safeJson(u.consents_json, null, 'users.consents_json'),
      }));
      try { window.dispatchEvent(new CustomEvent('bgnj-users-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1335)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._usersCache.slice();
  },
  async setGrade(userId, gradeId) {
    await window.BGNJ_API.admin.users.update(userId, { gradeId });
    await this.refreshUsers();
    if (window.BGNJ_STORES.session?.id === userId) {
      window.BGNJ_STORES.session = { ...window.BGNJ_STORES.session, gradeId };
      window.BGNJ_SAVE.session();
    }
    return this._usersCache.find((u) => u.id === userId) || null;
  },
  async suspendUser(userId, reason) {
    await window.BGNJ_API.admin.users.update(userId, { suspended: true, suspendedReason: reason || '' });
    await this.refreshUsers();
    if (window.BGNJ_STORES.session?.id === userId) {
      window.BGNJ_STORES.session = null;
      window.BGNJ_SAVE.session();
    }
    return this._usersCache.find((u) => u.id === userId) || null;
  },
  async unsuspendUser(userId) {
    await window.BGNJ_API.admin.users.update(userId, { suspended: false });
    await this.refreshUsers();
    return this._usersCache.find((u) => u.id === userId) || null;
  },
  async removeUser(userId) {
    await window.BGNJ_API.admin.users.remove(userId);
    await this.refreshUsers();
    if (window.BGNJ_STORES.session?.id === userId) {
      window.BGNJ_STORES.session = null;
      window.BGNJ_SAVE.session();
    }
  },
  async toggleAdmin(userId) {
    const before = this._usersCache.find((u) => u.id === userId);
    if (!before) return null;
    await window.BGNJ_API.admin.users.update(userId, { isAdmin: !before.isAdmin });
    await this.refreshUsers();
    const next = this._usersCache.find((u) => u.id === userId) || null;
    if (window.BGNJ_STORES.session?.id === userId && next) {
      window.BGNJ_STORES.session = { ...window.BGNJ_STORES.session, isAdmin: next.isAdmin };
      window.BGNJ_SAVE.session();
    }
    return next;
  },
  // 회원 활동 — 서버 집계(GET /api/admin/users/:id/activity) 캐시.
  _activityCache: {},
  async fetchActivity(userId) {
    if (!userId) return null;
    try {
      const res = await window.BGNJ_API.admin.users.activity(userId);
      const a = res?.activity || res || {};
      const result = {
        postCount: a.postCount || 0,
        commentCount: a.commentCount || 0,
        bookmarkCount: a.bookmarkCount || 0,
        bookOrders: Array.isArray(a.bookOrders) ? a.bookOrders : Array.from({ length: a.orderCount || 0 }),
        lectures: Array.isArray(a.lectures) ? a.lectures : Array.from({ length: a.lectureCount || 0 }),
        tours: Array.isArray(a.tours) ? a.tours : Array.from({ length: a.tourCount || 0 }),
        notifications: Array.isArray(a.notifications) ? a.notifications : Array.from({ length: a.notificationCount || 0 }),
        posts: Array.isArray(a.posts) ? a.posts : [],
      };
      this._activityCache[userId] = result;
      return result;
    } catch {
      return this.getActivity(userId);
    }
  },
  getActivity(userId) {
    if (!userId) return null;
    if (this._activityCache[userId]) return this._activityCache[userId];
    const posts = (window.BGNJ_COMMUNITY?.listPosts?.() || []).filter((p) => p.authorId === userId);
    // v00.079 — 서버 metrics endpoint(v00.062) 가 권위. fetchActivity 호출이 서버 commentCount 를 채움.
    // 동기 path 의 폴백은 0 (서버 응답 도착 후 다시 set). 이전 BGNJ_STORES.comments 합산 폐지.
    const comments = 0;
    const bookOrders = (window.BGNJ_BOOK_ORDERS?.listMine?.(userId) || []);
    const lectures = (window.BGNJ_LECTURES?.listMyRegistrations?.(userId) || []);
    const tours = (window.BGNJ_TOURS?.listMyReservations?.(userId) || []);
    const bookmarks = (window.BGNJ_COMMUNITY?.getBookmarks?.(userId) || []);
    const notifications = (window.BGNJ_COMMUNITY?.listNotifications?.(userId) || []);
    return {
      postCount: posts.length,
      posts,
      commentCount: comments,
      bookOrders,
      lectures,
      tours,
      bookmarkCount: bookmarks.length,
      notifications,
    };
  },
  // (제거됨) 레거시 로컬 signUp — 위쪽의 async signUp(=Cloudflare Worker 호출) 을 덮어써서
  // 모든 가입이 localStorage 에만 저장되고 D1 에 도달하지 못했던 버그의 원인. 위쪽 정의만 사용.
};

// 서버(D1) 게시글을 UI 형식으로 매핑.
// v00.130 — body 를 {html, text} 객체 형태로 정규화. PostDetail 의 `post.body?.html` 체크 호환.
// 이전엔 raw string 만 반환 → PostDetail 이 placeholder 로 fallback 하던 데이터 손상 버그.
// "[object Object]" 로 손상된 옛 row 는 안내 텍스트로 대체 (사용자에게 가시화).
const _normalizePostBody = (raw) => {
  if (raw == null || raw === '') return { html: '', text: '' };
  if (typeof raw === 'object') {
    const html = String(raw.html || '');
    const text = String(raw.text || '');
    return { html: html || text, text: text || html };
  }
  const s = String(raw);
  if (s === '[object Object]') {
    // v00.130 이전 버전이 저장한 손상 데이터 — admin 이 글 수정으로 정상화 가능.
    const msg = '⚠ 본문 데이터 손상 (v00.129 이하 작성 글). 작성자가 글을 수정 후 다시 저장하면 정상 표시됩니다.';
    return { html: `<p><em>${msg}</em></p>`, text: msg };
  }
  return { html: s, text: s };
};

const _serverPostToUi = (p) => ({
  id: p.id,
  categoryId: p.category_id || p.categoryId,
  category: p.category,
  prefix: p.prefix || null,
  title: p.title,
  body: _normalizePostBody(p.body),
  author: p.author,
  authorId: p.author_id || p.authorId,
  views: Number(p.views || 0),
  replies: Number(p.replies || 0),
  date: (p.created_at || p.createdAt || '').slice(0, 10).replace(/-/g, '.'),
  createdAt: p.created_at || p.createdAt,
  // v00.305 — 수정 시각·횟수. 지금까지 아예 안 받고 있었다(목록 SELECT 에도 없었다).
  //   관리자 화면이 '언제 몇 번 고쳤는지' 를 볼 수 있어야 해서 끝단까지 연결한다.
  //   구버전 워커 응답에는 없으므로 폴백을 둔다 — 없으면 0 회로 보인다.
  updatedAt: p.updated_at || p.updatedAt || null,
  editCount: Number(p.edit_count ?? p.editCount ?? 0) || 0,
  // v00.294.008 — 첨부·이미지·태그. 서버(schema-v11)가 정식 컬럼으로 돌려주기 전에는
  // 아예 오지 않던 값이라 새로고침하면 사라졌다. 구버전 응답 호환으로 Array.isArray 가드.
  images: Array.isArray(p.images) ? p.images : [],
  attachments: Array.isArray(p.attachments) ? p.attachments : [],
  tags: Array.isArray(p.tags) ? p.tags : [],
  // v00.296.002 — 목록 응답은 본문 대신 발췌만 온다(전송량 1,365KB → 약 60KB).
  //   상세로 들어가면 _hydratePostBody 가 /api/posts/{id} 로 전문을 채운다.
  //   발췌는 목록 검색이 조용히 제목 검색으로 쪼그라들지 않게 하려고 남긴다.
  excerpt: typeof p.excerpt === 'string' ? p.excerpt : '',
  _remote: true,
});

// === 말머리 정의 (v00.305) ==============================================
// 게시판의 `prefixes` 는 두 가지 모양을 오간다.
//   옛 형태: ["걸어서 독립운동 속으로"]                      (v00.304 까지)
//   새 형태: [{ name: "걸어서 독립운동 속으로", tags: [...] }]  (v00.305 —)
// 워커는 prefixes_json 을 그대로 stringify/parse 만 하므로 서버 코드를 고칠 필요가 없다.
// 대신 **읽는 쪽이 반드시 이 함수를 거쳐야 한다** — 안 그러면 옛 데이터에서 이름 자리에
// 객체가 들어가 화면에 [object Object] 가 뜬다.
window.BGNJ_PREFIX_DEFS = (board) => {
  const raw = Array.isArray(board?.prefixes) ? board.prefixes : [];
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const name = item.trim();
      if (name) out.push({ name, tags: [] });
    } else if (item && typeof item === 'object' && item.name) {
      const name = String(item.name).trim();
      if (name) out.push({ name, tags: Array.isArray(item.tags) ? item.tags.filter(Boolean).map(String) : [] });
    }
  }
  return out;
};
// 입력한 글자와 가장 잘 맞는 말머리를 고른다 (v00.305.001).
//   글쓰기 화면에서 말머리를 직접 칠 수 있게 하되, **없는 말머리가 새로 생기지는 않게** 하려는 장치다.
//   회원은 이 함수가 찾아 준 것 중에서만 고를 수 있고, 새로 만드는 건 관리자만 한다.
//
//   점수는 '얼마나 확실한 단서인가' 순이다. 억지로 끼워 맞추지 않는다 —
//   임계값에 못 미치면 null 을 돌려주고, 화면은 "맞는 말머리가 없다" 고 말한다.
//   (아무거나 골라 주면 엉뚱한 말머리가 조용히 붙는다. 그게 더 나쁘다.)
window.BGNJ_PREFIX_MATCH = (defs, input) => {
  const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, '');
  const q = norm(input);
  if (!q || !Array.isArray(defs) || !defs.length) return null;
  // 가장 긴 공통 연속 구간 — '독립운동' 처럼 가운데 토막만 쳤을 때를 잡는다.
  const longestCommon = (a, b) => {
    let best = 0;
    for (let i = 0; i < a.length; i++) {
      for (let j = 0; j < b.length; j++) {
        let k = 0;
        while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
        if (k > best) best = k;
      }
    }
    return best;
  };
  let winner = null, winnerScore = 0;
  for (const def of defs) {
    const c = norm(def?.name);
    if (!c) continue;
    let score = 0;
    if (c === q) score = 1000;
    // 앞글자 검색은 한 글자도 받는다 — '걸' → '걸어서…' 는 사람이 기대하는 동작이다.
    else if (c.startsWith(q)) score = 800 + (q.length / c.length) * 100;
    // 가운데가 걸리는 건 두 글자부터. 한국어에서 한 글자는 우연히 자주 겹친다
    // ('서' 하나로 '걸어서 독립운동 속으로' 가 잡히면 안 된다).
    else if (q.length >= 2 && c.includes(q)) score = 600 + (q.length / c.length) * 100;
    else if (c.length >= 2 && q.includes(c)) score = 500 + (c.length / q.length) * 100;
    else {
      const lcs = longestCommon(c, q);
      // 한 글자만 겹치는 건 단서가 아니다 — 한국어에서 조사·어미가 흔히 겹친다.
      if (lcs >= 2) score = 200 + (lcs / Math.max(c.length, q.length)) * 100;
    }
    if (score > winnerScore) { winnerScore = score; winner = def; }
  }
  return winnerScore >= 200 ? winner : null;
};

// 말머리 이름 → 딸린 태그. 못 찾으면 빈 배열.
window.BGNJ_PREFIX_TAGS = (board, prefixName) => {
  const name = String(prefixName || '').trim();
  if (!name) return [];
  return window.BGNJ_PREFIX_DEFS(board).find((d) => d.name === name)?.tags || [];
};

// === 게시판 이름 (v00.306) ===============================================
// 글 행에는 게시판이 **두 벌**로 저장된다 — `categoryId`(진짜)와 `category`(글 쓸 때 박아 넣은 이름).
// 이름 쪽은 파생값이라 늘 뒤처진다:
//   · 게시판 이름을 바꾸면 옛 글에 옛 이름이 남는다 (v00.295 에 홈에서 한 번 겪었다)
//   · **게시판을 이동시켜도 이름은 그대로 남는다** — 워커 PATCH 가 category_id 만 고쳤다.
//     그래서 관리자 목록에서 "이동이 안 된 것처럼" 보였다 (2026-08-24 사용자 보고).
// 화면은 언제나 id 로 현재 이름을 찾고, 못 찾을 때만 저장된 이름으로 떨어진다.
window.BGNJ_BOARD_LABEL = (postOrId, fallback) => {
  const id = (postOrId && typeof postOrId === 'object') ? postOrId.categoryId : postOrId;
  const saved = (postOrId && typeof postOrId === 'object') ? postOrId.category : fallback;
  if (id) {
    const cats = Array.isArray(window.BGNJ_STORES?.categories) ? window.BGNJ_STORES.categories : [];
    const found = cats.find((c) => c && c.id === id);
    if (found?.label) return found.label;
  }
  return saved || fallback || '';
};

// === 태그 제안 (v00.306) =================================================
// 태그를 자유 입력으로만 두면 같은 뜻이 '독립운동' · '독립운동사' · '독립 운동' 으로 갈린다.
// 이미 쓰이는 태그를 **쳐서 찾아 고를 수 있게** 한다. 말머리 쳐서 찾기(BGNJ_PREFIX_MATCH)와
// 같은 결이지만, 여기서는 하나만 고르는 게 아니라 **후보 목록**을 준다.
//
// 후보의 출처 둘 — 실제 글에 붙은 태그 + 말머리에 등록된 자동 태그.
// 정렬은 쓰인 횟수 내림차순 → 이름순. 많이 쓰인 것이 위로 와야 표기가 모인다.
window.BGNJ_TAG_INDEX = () => {
  const count = new Map();
  const bump = (raw) => {
    const t = String(raw || '').trim().replace(/^#+/, '');
    if (!t) return;
    count.set(t, (count.get(t) || 0) + 1);
  };
  try {
    for (const p of (window.BGNJ_COMMUNITY?.listPosts?.() || [])) {
      if (Array.isArray(p?.tags)) for (const t of p.tags) bump(t);
    }
  } catch (e) { console.warn('[BGNJ_TAG_INDEX] 글 태그 수집 실패 — 말머리 태그만 쓴다:', e?.message || e); }
  try {
    const cats = Array.isArray(window.BGNJ_STORES?.categories) ? window.BGNJ_STORES.categories : [];
    for (const c of cats) {
      for (const d of window.BGNJ_PREFIX_DEFS(c)) for (const t of d.tags) bump(t);
    }
  } catch (e) { console.warn('[BGNJ_TAG_INDEX] 말머리 태그 수집 실패:', e?.message || e); }
  return Array.from(count, ([name, uses]) => ({ name, uses }))
    .sort((a, b) => (b.uses - a.uses) || a.name.localeCompare(b.name, 'ko'));
};

// 쿼리로 걸러 준다. 빈 쿼리면 **많이 쓰인 순서 그대로** — 뭘 쳐야 할지 모르는 사람에게 필요한 건
// 검색이 아니라 목록이다. `exclude` 는 이미 고른 태그(다시 보여줄 이유가 없다).
window.BGNJ_TAG_SUGGEST = (query, opts) => {
  const o = opts || {};
  const limit = Number.isFinite(o.limit) ? o.limit : 8;
  const skip = new Set((Array.isArray(o.exclude) ? o.exclude : []).map((t) => String(t || '').trim()));
  const q = String(query || '').trim().replace(/^#+/, '').replace(/\s+/g, '').toLowerCase();
  const all = window.BGNJ_TAG_INDEX().filter((t) => !skip.has(t.name));
  if (!q) return all.slice(0, limit);
  const scored = [];
  for (const t of all) {
    const flat = t.name.replace(/\s+/g, '').toLowerCase();
    // 앞글자 일치가 가운데 토막보다 늘 위. 한 글자도 앞글자면 받는다(말머리 규칙과 같다).
    let score = 0;
    if (flat === q) score = 300;
    else if (flat.startsWith(q)) score = 200;
    else if (q.length >= 2 && flat.includes(q)) score = 100;
    if (score) scored.push({ ...t, _s: score });
  }
  return scored
    .sort((a, b) => (b._s - a._s) || (b.uses - a.uses) || a.name.localeCompare(b.name, 'ko'))
    .slice(0, limit)
    .map(({ _s, ...rest }) => rest);
};

// === 댓글 — 창구 하나 =====================================================
// v00.306.004 — 댓글 코드가 두 벌이었다. 게시글 쪽은 BGNJ_COMMUNITY 안에,
//   칼럼 쪽은 그것을 `col-{id}` 키로 재사용하는 껍데기였는데 — **서버로 가는 길이 없었다.**
//   `getPost('col-5')` 가 null 이라 원격 분기를 타지 못하고, 그 자리에서 사라졌다.
//
// 이제 대상을 (type, id) 로 가리키고 한 벌만 쓴다. 글이든 칼럼이든 같은 코드다.
//
// ⚠ 이름을 한 벌로 못 박는다 — 2026-08-25 사고의 원인이 `text` ↔ `body` 어긋남이었다.
//   **화면이 읽는 모양은 여기서 정해진다**: { id, targetType, targetId, parentId,
//   text, author, authorId, createdAt, date }. `body` 는 서버와 말하는 순간에만 쓴다.
window.BGNJ_COMMENTS = {
  _cache: {},          // 'post:128' | 'column:col-xxxx' → 배열
  _key(type, id) { return `${type}:${id}`; },

  // 서버 행 → 화면이 읽는 모양. 이 함수 하나만 서버 필드 이름을 안다.
  _toUi(row) {
    return {
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      parentId: row.parent_id,
      text: row.body,
      author: row.author,
      authorId: row.author_id,
      createdAt: row.created_at,
      date: window.BGNJ_FMT ? window.BGNJ_FMT.kstShort(row.created_at) : String(row.created_at || ''),
      // v00.307.000 — 공감. 옛 워커(필드 없음)를 물고 있어도 0 / false 로 떨어져 화면은 멀쩡하다.
      likeCount: Number(row.like_count || 0),
      liked: !!row.liked,
    };
  },

  _emit(type, id) {
    try { window.dispatchEvent(new CustomEvent('bgnj-comments-refresh', { detail: { targetType: type, targetId: id } })); }
    catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (BGNJ_COMMENTS)', _e); }
  },

  list(type, id) { return (this._cache[this._key(type, id)] || []).slice(); },

  async refresh(type, id) {
    const key = this._key(type, id);
    try {
      const { comments } = await window.BGNJ_API.comments.list(type, id);
      // v00.231 — 비-배열 응답으로 캐시를 덮어쓰던 데이터-사라짐 사고 방어.
      if (!Array.isArray(comments)) {
        console.warn('[BGNJ_COMMENTS.refresh] non-array — 기존 캐시 유지', key);
        return this.list(type, id);
      }
      this._cache[key] = comments.map((c) => this._toUi(c));
      this._emit(type, id);
    } catch (e) {
      console.warn('[BGNJ_COMMENTS] 서버 조회 실패 — 기존 캐시 유지:', e?.message || e);
    }
    return this.list(type, id);
  },

  // 낙관적 표시 — 서버 응답을 기다리지 않고 먼저 그린다. 실패하면 **반드시 걷어낸다**.
  //   그냥 두면 화면에만 남아 '저장된 척' 을 한다(2026-08-25 사고의 두 번째 얼굴).
  add(type, id, payload) {
    const key = this._key(type, id);
    const text = String(payload?.text ?? payload?.body ?? '').trim();
    if (!text) return this.list(type, id);
    const optimistic = {
      id: `tmp-${Date.now()}`,
      targetType: type, targetId: String(id),
      parentId: payload.parentId ?? null,
      text,
      author: payload.author, authorId: payload.authorId,
      createdAt: new Date().toISOString(),
      date: payload.date || (window.BGNJ_FMT ? window.BGNJ_FMT.kstShort(new Date().toISOString()) : ''),
      likeCount: 0,
      liked: false,
      _pending: true,
    };
    this._cache[key] = [...(this._cache[key] || []), optimistic];
    this._emit(type, id);

    window.BGNJ_API.comments.create(type, String(id), { body: text, parentId: payload.parentId || null })
      .then(() => this.refresh(type, id))
      .catch((e) => {
        const cur = this._cache[key] || [];
        this._cache[key] = cur.filter((c) => String(c.id) !== String(optimistic.id));
        try { window.BGNJ_TOAST?.error?.(`댓글 저장 실패: ${e?.message || '알 수 없는 오류'}`); }
        catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
        this._emit(type, id);
      });
    return this.list(type, id);
  },

  remove(type, id, commentId) {
    const key = this._key(type, id);
    const before = this._cache[key] || [];
    // 답글도 함께 사라진다 — 서버가 그렇게 지우므로 화면도 같은 모양이어야 한다.
    this._cache[key] = before.filter((c) =>
      String(c.id) !== String(commentId) && String(c.parentId ?? '') !== String(commentId));
    this._emit(type, id);
    if (!String(commentId).startsWith('tmp-')) {
      window.BGNJ_API.comments.remove(commentId)
        .then(() => this.refresh(type, id))
        .catch((e) => {
          this._cache[key] = before;   // 원복 — 시작 시점 값으로
          try { window.BGNJ_TOAST?.error?.(`댓글 삭제 실패: ${e?.message || '알 수 없는 오류'}`); }
          catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
          this._emit(type, id);
        });
    }
    return this.list(type, id);
  },

  // v00.307.000 — 댓글 공감 토글.
  //   낙관적으로 먼저 그리고, 서버가 돌려준 진짜 숫자로 덮는다. 실패하면 **시작 시점 값으로 원복**한다
  //   (`''`·0 이 아니라 원래 값 — 그냥 두면 화면이 '눌린 척' 을 한다).
  toggleLike(type, id, commentId) {
    const key = this._key(type, id);
    const before = this._cache[key] || [];
    const target = before.find((c) => String(c.id) === String(commentId));
    if (!target) return this.list(type, id);
    // 아직 서버에 안 올라간 댓글에는 누를 수 없다 — 붙일 곳이 없다.
    if (String(commentId).startsWith('tmp-')) {
      try { window.BGNJ_TOAST?.error?.('저장 중인 댓글에는 잠시 뒤에 공감할 수 있습니다.'); }
      catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
      return this.list(type, id);
    }
    const nextLiked = !target.liked;
    const patch = (c) => ({
      ...c,
      liked: nextLiked,
      likeCount: Math.max(0, Number(c.likeCount || 0) + (nextLiked ? 1 : -1)),
    });
    this._cache[key] = before.map((c) => (String(c.id) === String(commentId) ? patch(c) : c));
    this._emit(type, id);

    window.BGNJ_API.comments.like(commentId)
      .then((r) => {
        // 서버가 센 값이 진실이다 — 낙관적 숫자를 덮어쓴다.
        const cur = this._cache[key] || [];
        this._cache[key] = cur.map((c) => (String(c.id) === String(commentId)
          ? { ...c, liked: !!r?.liked, likeCount: Number(r?.count || 0) }
          : c));
        this._emit(type, id);
      })
      .catch((e) => {
        this._cache[key] = before;   // 원복 — 시작 시점 값으로
        try { window.BGNJ_TOAST?.error?.(`공감 실패: ${e?.message || '알 수 없는 오류'}`); }
        catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
        this._emit(type, id);
      });
    return this.list(type, id);
  },

  // 관리자 대시보드용 — 화면에 실린 캐시가 아니라 서버가 센 값을 쓴다.
  total() {
    return Object.values(this._cache).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);
  },
};

window.BGNJ_COMMUNITY = {
  // 서버에서 받은 게시글 캐시. refreshPosts()가 채운다.
  // v00.046: 서버 미로드 시 로컬 시드 폴백 폐지 — 빈 배열 반환. 'D1 source-of-truth' 정책 정합.
  _serverPosts: [],
  _serverLoaded: false,

  listPosts() {
    if (this._serverLoaded) {
      // 서버 게시글 + 로컬에만 있는(아직 동기화 못 한) 사용자 임시 글 merge.
      const serverIds = new Set(this._serverPosts.map((p) => String(p.id)));
      const localOnly = (window.BGNJ_STORES.communityPosts || [])
        .filter((p) => !serverIds.has(String(p.id)));
      return [...this._serverPosts, ...localOnly]
        .slice()
        .sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
    }
    // 서버 아직 미로드 — 빈 배열. (이전엔 BGNJ_STORES.communityPosts 시드 반환했으나 깡통 데이터로 분류돼 폐지.)
    return [];
  },
  getPost(postId) {
    return this.listPosts().find((post) => String(post.id) === String(postId)) || null;
  },
  // 서버에서 게시글 목록을 갱신해 캐시에 저장하고 'bgnj-posts-refresh' 이벤트를 발화한다.
  // CommunityPage가 useEffect로 구독해 재렌더한다.
  // v00.194 — 사용자 보고 '커뮤니티 게시글 안 불러짐 / 가끔 홈페이지 기능 작동 안 함'.
  // root cause: 빈 catch 로 인한 silent fail + 재시도 없음 + 워커 cold-start race.
  // 1회 자동 재시도 (exponential backoff) + 실패 시 _lastError 노출 + 'bgnj-posts-refresh-error' 이벤트.
  _lastError: null,
  // v00.306.007 — 실측: 광장에 들어가면 `/api/posts?limit=1000` 이 **두 번** 나갔다
  //   (boot 의 일괄 동기화 + CommunityPage 의 진입 동기화). 가장 느린 요청을 두 번 하고 있었다.
  //   호출부 하나를 고치는 대신 **여기서 합친다** — 그래야 다음에 누가 또 불러도 같은 낭비가 안 난다.
  //   같은 옵션으로 이미 날아간 요청이 있으면 그 약속을 그대로 돌려준다.
  _inFlight: null,
  _inFlightKey: '',
  // v00.312 — 옵션이 다르면 요청이 겹칠 수 있다(합쳐지는 건 '같은 옵션' 뿐이다).
  //   그때 **먼저 떠난 요청이 나중에 도착하면** 옛 목록이 새 목록을 덮어쓴다.
  //   재시도가 600ms 씩 기다렸다 다시 묻기 때문에 실제로 자주 뒤집힌다.
  //   글을 쓰고 목록을 새로 받는 순간 이게 걸리면 **방금 쓴 글이 사라진 것처럼 보인다.**
  //   → 요청마다 번호를 매기고, 적용 직전에 '내가 아직 가장 최신인가' 를 묻는다.
  _applySeq: 0,
  _nextSeq() { this._applySeq += 1; return this._applySeq; },
  refreshPosts(opts = {}) {
    const key = JSON.stringify(opts || {});
    if (this._inFlight && this._inFlightKey === key) return this._inFlight;
    this._inFlightKey = key;
    const seq = this._nextSeq();
    this._inFlight = this._refreshPostsOnce(opts, seq).finally(() => {
      this._inFlight = null;
      this._inFlightKey = '';
    });
    return this._inFlight;
  },
  // seq 가 없으면(직접 호출) 늘 최신으로 친다 — 옛 호출부를 깨뜨리지 않는다.
  _isStale(seq) { return typeof seq === 'number' && seq < this._applySeq; },
  async _refreshPostsOnce(opts = {}, seq) {
    // v00.306.008 — index.html 이 번들보다 먼저 던져 둔 목록이 있으면 그것을 쓴다.
    //   한 번만 쓰고 버린다 — 두 번째 호출은 '지금' 을 물어야 한다(오래된 답을 재활용하면 안 된다).
    const pre = window.__BGNJ_PRELOAD;
    if (pre && pre.posts && !Object.keys(opts || {}).length) {
      window.__BGNJ_PRELOAD = null;
      try {
        // 너무 오래된 것은 버린다. 탭을 열어 두고 한참 뒤에 들어온 경우.
        const fresh = (Date.now() - Number(pre.at || 0)) < 30_000;
        const data = await pre.posts;
        const posts = fresh && data && Array.isArray(data.posts) ? data.posts : null;
        if (posts && this._isStale(seq)) return this._serverPosts;
        if (posts) {
          this._serverPosts = posts.map(_serverPostToUi);
          this._serverLoaded = true;
          this._lastError = null;
          try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다', _e); }
          return this._serverPosts;
        }
      } catch (_e) { console.warn('[bgnj] 미리 받아 둔 목록을 못 썼다 — 다시 묻는다', _e); }
    }
    const maxAttempts = 2;
    let lastErr = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 600 * attempt));
        // v00.279 — limit 미지정 시 워커 기본(50)으로 최신 50개만 와서 6페이지 이후 글이
        // '삭제된 것처럼' 안 보이던 버그. 넉넉히 요청 (opts 가 명시하면 그쪽 우선).
        const { posts } = await window.BGNJ_API.posts.list({ limit: 1000, ...opts });
        // v00.231 — 비-배열 응답으로 캐시가 빈 배열 덮어쓰던 데이터-사라짐 버그 방어.
        if (!Array.isArray(posts)) {
          // v00.306.002 — 여기서 그냥 돌아가면 _serverLoaded 가 false 인 채로 남아
          //   화면은 영원히 '불러오는 중' 이고 오류도 안 뜬다. 실패로 취급해 알린다.
          try { console.warn('[BGNJ_COMMUNITY.refreshPosts] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:1511 오류(무시하고 진행)', _e); }
          lastErr = new Error('서버 응답 형식이 올바르지 않습니다.');
          continue;
        }
        // 나보다 나중에 떠난 요청이 이미 있다면 내 결과는 낡은 것이다 — 덮어쓰지 않는다.
        if (this._isStale(seq)) return this._serverPosts;
        this._serverPosts = posts.map(_serverPostToUi);
        this._serverLoaded = true;
        this._lastError = null;
        try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1515)', _e); }
        return this._serverPosts;
      } catch (err) {
        lastErr = err;
      }
    }
    // 낡은 요청의 실패로 새 요청의 성공을 지우지 않는다 — 화면에 유령 오류가 뜬다.
    if (this._isStale(seq)) return this._serverPosts;
    this._lastError = lastErr?.message || 'refresh failed';
    try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh-error', { detail: { message: this._lastError } })); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1522)', _e); }
    return this._serverPosts;
  },
  savePosts(posts) {
    window.BGNJ_STORES.communityPosts = posts.map(normalizeCommunityPost);
    window.BGNJ_SAVE.communityPosts();
  },
  // 동기 createPost — 호환용. 가능하면 createPostRemote 사용 권장.
  // v00.117 — payload.createdAt 명시 시 보존 (admin 시간 오버라이드 + 서버 폴백 일관성).
  createPost(payload) {
    const createdAt = payload.createdAt || new Date().toISOString();
    const nextPost = normalizeCommunityPost({
      ...payload,
      id: `post-${Date.now()}`,
      createdAt,
      _userCreated: true,
      _new: true,
    });
    this.savePosts([nextPost, ...this.listPosts().filter((p) => !p._remote)]);
    if (payload.authorId) {
      // v00.150 — auto-trigger 비활성. 등급 변경은 admin 의 [재산정] 버튼만.
      if (!window.BGNJ_AUTO_GRADE_DISABLED) { try { window.BGNJ_GRADE_PROMO?.maybePromote(payload.authorId); } catch (_e) { console.warn('[bgnj] data.js:1543 오류(무시하고 진행)', _e); } }
    }
    return nextPost;
  },
  // 비동기 — 서버에 INSERT 후 캐시 갱신.
  // v00.115 — admin 이면 createdAt 오버라이드 가능 (워커가 검증).
  // v00.130 — body 가 {html, text} 객체로 들어오면 html 문자열만 추출해서 보냄.
  // 이전엔 객체 그대로 보내서 워커에서 String({...}) = "[object Object]" 로 저장됨 → 본문이 placeholder 로 표시되던 데이터 손상 버그.
  // 사용자 보고 '커뮤니티에 글을 썼는데 글의 내용이 정상적으로 안보이고 다른 내용이 보이네'.
  _bodyHtmlFromPayload(b) {
    if (b == null) return '';
    if (typeof b === 'string') return b;
    if (typeof b === 'object') return b.html || b.text || '';
    return String(b);
  },
  async createPostRemote(payload) {
    const reqBody = {
      categoryId: payload.categoryId,
      title: payload.title,
      body: this._bodyHtmlFromPayload(payload.body),
      prefix: payload.prefix || null,
      // v00.294.008 — 지금까지 안 보내고 있었다(=워커도 안 받았다). 첨부파일이
      // R2 에만 남고 글에는 안 붙던 원인. 서버가 개수·총량을 최종 검증한다.
      images: Array.isArray(payload.images) ? payload.images : [],
      attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
      tags: Array.isArray(payload.tags) ? payload.tags : [],
    };
    if (payload.createdAt) reqBody.createdAt = payload.createdAt;
    const { id } = await window.BGNJ_API.posts.create(reqBody);
    await this.refreshPosts();
    // v00.170 — 워커 list endpoint 가 body 컬럼을 SELECT 하지 않는 구버전 배포 환경 보호용.
    // 단일 post 조회로 body 를 받아 캐시 항목 덮어쓰기 → 작성 직후 detail 점프 시 본문 정상 표시.
    await this._hydratePostBody(id);
    return this.getPost(id);
  },
  // v00.305 — 말머리에 딸린 태그를 그 말머리 글에 붙인다.
  //   **더하기만 한다.** 작성자가 직접 넣은 태그를 지우지 않기 위해서다
  //   (관리자가 태그 목록에서 뺀다고 이미 붙은 글에서 사라지지도 않는다 — 지우는 건 사람이 판단할 일).
  //   순차로 도는 이유: updatePost 를 14번 동시에 부르면 각자 목록을 다시 받아
  //   늦게 끝난 응답이 먼저 끝난 갱신을 덮어쓴다. 느려도 한 건씩 보낸다.
  async applyPrefixTags(categoryId, prefixName, tags) {
    const name = String(prefixName || '').trim();
    const add = (Array.isArray(tags) ? tags : []).map((t) => String(t || '').trim()).filter(Boolean);
    if (!name || !add.length) return { total: 0, changed: 0, failed: 0 };
    const targets = this.listPosts().filter((p) =>
      p.categoryId === categoryId && String(p.prefix || '').trim() === name);
    let changed = 0, failed = 0;
    for (const post of targets) {
      const cur = Array.isArray(post.tags) ? post.tags : [];
      const next = cur.slice();
      for (const t of add) if (!next.includes(t)) next.push(t);
      if (next.length === cur.length) continue;   // 이미 다 붙어 있으면 건드리지 않는다
      try {
        await window.BGNJ_API.posts.update(post.id, { tags: next });
        changed += 1;
      } catch (e) {
        failed += 1;
        console.warn('[BGNJ_COMMUNITY.applyPrefixTags] 실패:', post.id, e?.message || e);
      }
    }
    if (changed) await this.refreshPosts();
    return { total: targets.length, changed, failed };
  },
  // v00.306 — 관리자 일괄 작업(게시판 이동 · 말머리 적용) 전용.
  //   전에는 `selectedIds.forEach(updatePost)` 로 **한꺼번에 쏘고 결과를 안 봤다.**
  //   updatePost 는 fire-and-forget 이라 실패해도 조용하고, 각 건이 끝나면서 저마다
  //   refreshPosts() 를 부르기 때문에 늦게 돌아온 응답이 먼저 끝난 갱신을 덮어쓴다
  //   (applyPrefixTags 에서 이미 겪은 것과 같은 문제 — v00.305 주석 참조).
  //   한 건씩 보내고, 몇 건이 됐는지 돌려준다. 느린 대신 **거짓말을 하지 않는다.**
  async bulkUpdatePosts(ids, patch) {
    const list = Array.from(ids || []);
    // 목록 새로고침은 **맨 끝에 한 번**. 건마다 부르면 그 자체가 위 경합을 만든다.
    const apiPatch = {};
    if ('categoryId' in patch) apiPatch.category_id = patch.categoryId;
    if ('prefix' in patch) apiPatch.prefix = patch.prefix;
    if ('tags' in patch) apiPatch.tags = Array.isArray(patch.tags) ? patch.tags : [];
    let changed = 0, failed = 0;
    for (const id of list) {
      const isRemote = this._serverPosts.some((p) => String(p.id) === String(id));
      try {
        if (isRemote) await window.BGNJ_API.posts.update(id, apiPatch);
        else this.updatePost(id, patch);   // 아직 서버에 못 올린 로컬 글
        changed += 1;
      } catch (e) {
        failed += 1;
        console.warn('[BGNJ_COMMUNITY.bulkUpdatePosts] 실패:', id, e?.message || e);
      }
    }
    if (changed) await this.refreshPosts();
    return { total: list.length, changed, failed };
  },
  async deletePostRemote(postId) {
    await window.BGNJ_API.posts.remove(postId);
    await this.refreshPosts();
  },
  async updatePostRemote(postId, patch) {
    const apiPatch = {};
    if ('title' in patch) apiPatch.title = patch.title;
    if ('body' in patch) apiPatch.body = this._bodyHtmlFromPayload(patch.body);
    if ('prefix' in patch) apiPatch.prefix = patch.prefix;
    if ('categoryId' in patch) apiPatch.category_id = patch.categoryId;
    // v00.294.008 — 보낸 경우에만 담는다. 안 보냈는데 빈 배열을 실으면 기존 첨부가 지워진다.
    if ('images' in patch) apiPatch.images = Array.isArray(patch.images) ? patch.images : [];
    if ('attachments' in patch) apiPatch.attachments = Array.isArray(patch.attachments) ? patch.attachments : [];
    if ('tags' in patch) apiPatch.tags = Array.isArray(patch.tags) ? patch.tags : [];
    // v00.116 — admin 만 createdAt 수정 가능 (워커가 검증). admin 외 보내도 무시됨.
    if ('createdAt' in patch && patch.createdAt) apiPatch.createdAt = patch.createdAt;
    await window.BGNJ_API.posts.update(postId, apiPatch);
    await this.refreshPosts();
    // v00.170 — body 누락 list 응답 보호용 단일 fetch.
    await this._hydratePostBody(postId);
    return this.getPost(postId);
  },
  // v00.170 — list 응답에서 body 가 누락된 경우(구버전 워커) 단일 post 조회로 캐시 보강.
  async _hydratePostBody(postId) {
    try {
      const cached = this._serverPosts.find((p) => String(p.id) === String(postId));
      // 이미 body 가 있으면 skip — 새 워커는 list 에서 body 옴.
      if (cached && cached.body && (cached.body.html || cached.body.text)) return;
      // v00.296.006 — 서버는 { post: {...} } 로 감싸서 준다. 그걸 통째로 글 객체로 취급하면
      //   id 가 undefined 인 껍데기가 만들어지고, 아래 map 이 **목록의 그 글을 그 껍데기로 갈아치운다.**
      //   그러면 글을 클릭했을 때 find 가 실패해 '해당 게시글을 찾을 수 없습니다' 가 뜬다.
      //   이 결함은 v00.170 부터 있었지만 목록에 body 가 실려 있어 위 early-return 에 늘 걸렸다.
      //   v00.296.002 에서 목록에서 body 를 빼면서 잠자던 버그가 깨어났다.
      const res = await window.BGNJ_API.posts.get(postId);
      const row = res?.post || res;
      if (!row || row.id == null) return;   // 못 받았으면 캐시를 건드리지 않는다. 지우는 것보다 낫다.
      const ui = _serverPostToUi(row);
      if (ui.id == null) return;
      this._serverPosts = this._serverPosts.map((p) =>
        String(p.id) === String(postId) ? ui : p
      );
      // 새 post 가 list 에 아직 없을 수 있음 → push.
      if (!this._serverPosts.some((p) => String(p.id) === String(postId))) {
        this._serverPosts = [ui, ...this._serverPosts];
      }
      try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1616)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
  },
  updatePost(postId, patch) {
    // v00.306.006 — 예전엔 .catch(() => {}) 였다. 저장이 실패해도 화면은
    //   `{...serverPost, ...patch}` 를 돌려줘 **고쳐진 것처럼** 보였고, 새로고침하면 원래대로였다.
    //   오늘 아침 댓글 사고와 **똑같은 모양**이다 — 조용한 실패는 사용자에게 거짓말을 한다.
    const serverPost = this._serverPosts.find((p) => String(p.id) === String(postId));
    if (serverPost) {
      this.updatePostRemote(postId, patch).catch((e) => {
        try { window.BGNJ_TOAST?.error?.(`수정 저장 실패: ${e?.message || '알 수 없는 오류'}`); }
        catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
        // 서버에서 다시 읽어 화면을 **사실** 로 되돌린다.
        this.refreshPosts().catch(() => {});
      });
      return { ...serverPost, ...patch };
    }
    const posts = this.listPosts().map((post) => (
      String(post.id) === String(postId)
        ? normalizeCommunityPost({ ...post, ...patch, updatedAt: new Date().toISOString() })
        : post
    ));
    this.savePosts(posts.filter((p) => !p._remote));
    return this.getPost(postId);
  },
  deletePost(postId) {
    const targetPost = this.getPost(postId);
    const authorId = targetPost?.authorId || null;
    const serverPost = this._serverPosts.find((p) => String(p.id) === String(postId));
    if (serverPost) {
      // v00.306.006 — 삭제가 실패해도 화면에서는 지워진 것처럼 보였다.
      //   새로고침하면 글이 되살아난다 — 지운 줄 알았던 사람에게는 사고다.
      this.deletePostRemote(postId).catch((e) => {
        try { window.BGNJ_TOAST?.error?.(`삭제 실패: ${e?.message || '알 수 없는 오류'}`); }
        catch (_e) { console.warn('[bgnj] 알림 표시 실패', _e); }
        // 지운 척했던 글을 되돌려 놓는다.
        if (!this._serverPosts.some((p) => String(p.id) === String(postId))) {
          this._serverPosts = [serverPost, ...this._serverPosts];
        }
        try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다', _e); }
        this.refreshPosts().catch(() => {});
      });
      this._serverPosts = this._serverPosts.filter((p) => String(p.id) !== String(postId));
      try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1641)', _e); }
      // v00.150 — auto-trigger 비활성.
      if (authorId && !window.BGNJ_AUTO_GRADE_DISABLED) { try { window.BGNJ_GRADE_PROMO?.maybeDemote(authorId); } catch (_e) { console.warn('[bgnj] data.js:1643 오류(무시하고 진행)', _e); } }
      return;
    }
    const nextPosts = this.listPosts().filter((post) => String(post.id) !== String(postId));
    this.savePosts(nextPosts.filter((p) => !p._remote));
    // v00.079 — comments 는 서버 D1 의 ON DELETE CASCADE 또는 댓글 endpoint 가 처리. 로컬 정리 불필요.
    // v00.150 — auto-trigger 비활성.
    if (authorId && !window.BGNJ_AUTO_GRADE_DISABLED) { try { window.BGNJ_GRADE_PROMO?.maybeDemote(authorId); } catch (_e) { console.warn('[bgnj] data.js:1650 오류(무시하고 진행)', _e); } }
  },
  // v00.244 — root cause fix. 이전엔 updatePost({views}) → updatePostRemote 의
  // apiPatch 화이트리스트가 views 누락 → 서버 도달 X. 워커 측에도 dedicated endpoint
  // 부재로 영구 0 고정. 본 사이클: BGNJ_API.posts.view(id) (POST /api/posts/:id/view)
  // + 폴백 (워커 미배포 시 404 → 로컬 optimistic). 칼럼(BGNJ_COLUMNS.incrementViews) 동일 패턴.
  async incrementViews(postId) {
    try {
      const { views } = await window.BGNJ_API.posts.view(postId);
      const idx = this._serverPosts.findIndex((p) => String(p.id) === String(postId));
      if (idx >= 0 && typeof views === 'number') {
        this._serverPosts[idx] = { ...this._serverPosts[idx], views };
        try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1662)', _e); }
      }
      return views || 0;
    } catch (err) {
      // 폴백 — 워커 미배포(404) 또는 네트워크 실패. 로컬 캐시만 optimistic ++.
      const idx = this._serverPosts.findIndex((p) => String(p.id) === String(postId));
      if (idx >= 0) {
        const cur = Number(this._serverPosts[idx].views || 0);
        this._serverPosts[idx] = { ...this._serverPosts[idx], views: cur + 1 };
        try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1671)', _e); }
        return cur + 1;
      }
      // 로컬 글(_remote=false)일 때만 updatePost 폴백.
      const post = this.getPost(postId);
      if (post && !post._remote) {
        return this.updatePost(postId, { views: (post.views || 0) + 1 });
      }
      return 0;
    }
  },
  exportCsv() {
    const header = ["id", "category", "title", "author", "date", "views", "replies", "likes"];
    const rows = this.listPosts().map((post) => [
      post.id,
      post.category,
      post.title,
      post.author,
      post.date,
      post.views || 0,
      post.replies || 0,
      Array.isArray(post.likes) ? post.likes.length : 0,
    ]);
    return [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
  },

  // ── 좋아요 (per-post user list) ───────────────────────────────────
  getLikes(postId) {
    const post = this.getPost(postId);
    return Array.isArray(post?.likes) ? post.likes.slice() : [];
  },
  hasLiked(postId, userId) {
    return !!userId && this.getLikes(postId).includes(userId);
  },
  // 메모리 캐시에서만 게시글 likes 를 갱신 — localStorage 미터치.
  _patchLikesInMemory(postId, likes) {
    const sp = this._serverPosts || [];
    const idxS = sp.findIndex((p) => String(p.id) === String(postId));
    if (idxS >= 0) sp[idxS] = { ...sp[idxS], likes };
    const cp = window.BGNJ_STORES.communityPosts || [];
    const idxC = cp.findIndex((p) => String(p.id) === String(postId));
    if (idxC >= 0) cp[idxC] = { ...cp[idxC], likes };
  },
  // 좋아요 — POST /api/posts/:id/likes. 응답에 likes 배열 동봉(1회 호출).
  // 낙관적 UI 는 메모리 캐시만 갱신. 서버 응답으로 진실값 교정. localStorage 미사용.
  async toggleLike(postId, userId) {
    if (!userId) return null;
    const post = this.getPost(postId);
    const cur = Array.isArray(post?.likes) ? post.likes : [];
    const optimistic = cur.includes(userId) ? cur.filter((id) => id !== userId) : [...cur, userId];
    this._patchLikesInMemory(postId, optimistic);
    try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1800)', _e); }
    try {
      const res = await window.BGNJ_API.likes.toggle(postId);
      const arr = Array.isArray(res?.likes) ? res.likes : optimistic;
      this._patchLikesInMemory(postId, arr);
      try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1805)', _e); }
      return arr;
    } catch (err) {
      this._patchLikesInMemory(postId, cur);
      try { window.dispatchEvent(new CustomEvent('bgnj-posts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1809)', _e); }
      throw err;
    }
  },

  // ── 북마크 (서버 source of truth) ─────────────────────────────────
  // 메모리 캐시 _bookmarks 가 사용자별 postId 배열을 보관. 서버 toggle 후 갱신.
  _bookmarks: {},
  async refreshBookmarks(userId) {
    if (!userId) return [];
    try {
      const { bookmarks } = await window.BGNJ_API.bookmarks.mine();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(bookmarks)) { try { console.warn('[BGNJ_COMMUNITY.refreshBookmarks] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:1822 오류(무시하고 진행)', _e); } return this._bookmarks[userId] || []; }
      this._bookmarks[userId] = bookmarks.map((b) => b.post_id);
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._bookmarks[userId] || [];
  },
  getBookmarks(userId) {
    if (!userId) return [];
    return Array.isArray(this._bookmarks[userId]) ? this._bookmarks[userId].slice() : [];
  },
  isBookmarked(userId, postId) {
    return this.getBookmarks(userId).includes(postId);
  },
  async toggleBookmark(userId, postId) {
    if (!userId) return [];
    await window.BGNJ_API.bookmarks.toggle(postId);
    return this.refreshBookmarks(userId);
  },
  listBookmarkedPosts(userId) {
    return this.getBookmarks(userId).map((id) => this.getPost(id)).filter(Boolean);
  },

  // ── 신고 큐 (서버 source of truth) ────────────────────────────────
  _reports: [],
  async refreshReports({ status } = {}) {
    try {
      const { reports } = await window.BGNJ_API.admin.reports.list({ status });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reports)) { try { console.warn('[BGNJ_COMMUNITY.refreshReports] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:1849 오류(무시하고 진행)', _e); } return this._reports.slice(); }
      this._reports = reports;
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._reports.slice();
  },
  async addReport({ postId, postTitle, reporterId, reporterName, reason }) {
    try {
      await window.BGNJ_API.reports.create({ postId, postTitle, reporterName, reason });
    } catch (err) {
      throw err;
    }
    return { ok: true };
  },
  listReports(filter) {
    const all = this._reports.slice();
    if (!filter || filter === "all") return all;
    return all.filter((r) => r.status === filter);
  },
  async updateReportStatus(id, status) {
    await window.BGNJ_API.admin.reports.update(id, { status });
    await this.refreshReports();
    return this._reports.find((r) => r.id === id) || null;
  },
  countOpenReports() {
    return this._reports.filter((r) => r.status === "open").length;
  },

  // ── 알림 (서버 source of truth) ───────────────────────────────────
  _notifications: {},
  async refreshNotifications(userId) {
    if (!userId) return [];
    try {
      const { notifications } = await window.BGNJ_API.notifications.list();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(notifications)) { try { console.warn('[BGNJ_COMMUNITY.refreshNotifications] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:1883 오류(무시하고 진행)', _e); } return this._notifications[userId] || []; }
      this._notifications[userId] = notifications.map((n) => ({
        id: n.id, type: n.type, message: n.message,
        fromName: n.from_name, postId: n.post_id, postTitle: n.post_title,
        lectureId: n.lecture_id, tourId: n.tour_id,
        read: !!n.read, createdAt: n.created_at,
      }));
      try { window.dispatchEvent(new CustomEvent('bgnj-notifications-refresh', { detail: { userId } })); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1890)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._notifications[userId] || [];
  },
  // 알림 — 서버가 행위 시점(댓글/등록/주문 등) 에 자동 발급해야 함. 클라이언트는 발급 권한 없음.
  // 호환을 위해 no-op 으로 둠. 호출자는 서버 측 핸들러가 알림을 생성하도록 의존해야 한다.
  addNotification(_userId, _payload) {
    // intentional no-op: notifications must be created server-side as a side-effect
    // of the originating action. Returning null preserves existing call sites.
    return null;
  },
  listNotifications(userId) {
    if (!userId) return [];
    return Array.isArray(this._notifications[userId]) ? this._notifications[userId].slice() : [];
  },
  unreadNotificationCount(userId) {
    return this.listNotifications(userId).filter((n) => !n.read).length;
  },
  markNotificationRead(userId, id) {
    if (!userId) return [];
    const list = this._notifications[userId] || [];
    this._notifications[userId] = list.map((n) => (n.id === id ? { ...n, read: true } : n));
    try { window.BGNJ_API.notifications.markRead(id).catch(() => {}); } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._notifications[userId];
  },
  markAllNotificationsRead(userId) {
    if (!userId) return [];
    const list = this._notifications[userId] || [];
    this._notifications[userId] = list.map((n) => ({ ...n, read: true }));
    try { window.BGNJ_API.notifications.markAllRead().catch(() => {}); } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._notifications[userId];
  },
  clearNotifications(userId) {
    if (!userId) return [];
    this._notifications[userId] = [];
    return [];
  },
};

// === 칼럼(BGNJ_COLUMNS) helper ===========================================
// 운영 정책:
//   - userColumns 저장소가 콘텐츠(본문/메타) 단일 출처. 시드 칼럼은 BANGINOJA_DATA.columns.
//   - status: 'draft' | 'scheduled' | 'published' (시드는 항상 published).
//   - 좋아요/조회수는 columnEngagement 맵으로 분리 — 시드 칼럼도 동일하게 저장.
//   - 댓글은 BGNJ_COMMUNITY.comments 저장소를 `col-{id}` 키로 재사용.
// === 칼럼(BGNJ_COLUMNS) — 서버(D1.user_columns) source of truth =============
window.BGNJ_COLUMNS = {
  _columns: [],
  _toColumn(r) {
    return {
      id: r.id, authorId: r.author_id, author: r.author_name,
      title: r.title, excerpt: r.excerpt,
      // v00.138 — D1 의 body 는 HTML (이전엔 평문). 평문 폴백도 호환 (HTML 로 취급해도 Tiptap 문제 없음).
      body: r.body ? (typeof r.body === 'string' ? { html: r.body, text: r.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() } : r.body) : null,
      category: r.category, coverUrl: r.cover_url,
      status: r.status || 'published',
      scheduledAt: r.scheduled_at, publishAt: r.scheduled_at,
      readMinutes: r.read_minutes,
      views: r.views || 0,
      likes: _safeJson(r.likes_json, [], 'user_columns.likes_json'),
      createdAt: r.created_at, updatedAt: r.updated_at,
      // v00.127 — 외부 기고처 + 원문 링크 (schema-v6 ALTER TABLE).
      sourceCredit: r.source_credit || '', sourceUrl: r.source_url || '',
      // v00.136 — 대표이미지 출처 (schema-v7 ALTER TABLE).
      coverCredit: r.cover_credit || '',
      // v00.306.004 — 서버가 센 댓글 수. 아카이브 카드의 '댓글 0' 이 늘 0 이던 것을 고친다
      //   (지금까지는 열어 본 칼럼의 캐시만 셌다). 구버전 응답 호환으로 0 폴백.
      commentCount: Number(r.comment_count ?? 0) || 0,
    };
  },
  estimateReadTime(text) {
    const len = String(text || '').length;
    const minutes = Math.max(3, Math.ceil(len / 600));
    return `${minutes}분`;
  },
  // v00.296.003 — 목록 응답에는 본문이 오지 않는다(발췌만). 상세를 열 때 전문을 받아 캐시에 채운다.
  //   게시글의 _hydratePostBody 와 같은 장치다. 없으면 칼럼 본문이 빈 채로 보인다.
  async _hydrateColumnBody(id) {
    try {
      const cached = (this._columns || []).find((c) => String(c.id) === String(id));
      if (cached && cached.body && (cached.body.html || cached.body.text)) return cached;
      const res = await window.BGNJ_API.columns.get(id);
      const row = res?.column || res;
      if (!row) return cached || null;
      const ui = this._toColumn(row);
      this._columns = (this._columns || []).some((c) => String(c.id) === String(id))
        ? this._columns.map((c) => (String(c.id) === String(id) ? ui : c))
        : [ui, ...(this._columns || [])];
      try { window.dispatchEvent(new CustomEvent('bgnj-columns-refresh')); }
      catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js)', _e); }
      return ui;
    } catch (e) {
      console.warn('[BGNJ] 칼럼 본문 조회 실패 — 기존 캐시 유지:', e?.message || e);
      return null;
    }
  },
  // v00.306.002 — 게시글과 같은 이유로 '아직 못 불러왔다' 를 화면이 알 수 있어야 한다.
  //   이 둘이 없으면 칼럼도 '해당 칼럼을 찾을 수 없습니다' 로 단정해 버린다.
  _loaded: false,
  _lastError: null,
  // v00.312 — 게시글과 같은 이유의 경쟁 조건. 관리자 화면은 includeAll:true 로,
  //   공개 화면은 false 로 같은 저장소를 채운다. 둘이 겹치면 늦게 온 쪽이 이긴다 —
  //   관리자가 보던 미공개 칼럼이 눈앞에서 사라지거나 그 반대가 된다.
  _applySeq: 0,
  async refresh({ admin } = {}) {
    const seq = (this._applySeq += 1);
    try {
      const { columns } = await window.BGNJ_API.columns.list({ includeAll: !!admin });
      // v00.231 — 데이터-사라짐 방어 (Array.isArray 가드).
      if (!Array.isArray(columns)) { throw new Error('서버 응답 형식이 올바르지 않습니다.'); }
      if (seq < this._applySeq) return this._columns.slice();
      this._columns = columns.map((c) => this._toColumn(c));
      this._loaded = true;
      this._lastError = null;
      try { window.dispatchEvent(new CustomEvent('bgnj-columns-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1968)', _e); }
    } catch (e) {
      console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e);
      if (seq < this._applySeq) return this._columns.slice();
      this._lastError = e?.message || '칼럼을 불러오지 못했습니다.';
      try { window.dispatchEvent(new CustomEvent('bgnj-columns-refresh-error', { detail: { message: this._lastError } })); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js)', _e); }
    }
    return this._columns.slice();
  },
  getLikes(id) { return (this._columns.find((c) => String(c.id) === String(id))?.likes) || []; },
  hasLiked(id, userId) { return !!userId && this.getLikes(id).includes(userId); },
  async toggleLike(id, _userId) {
    try {
      const { likes } = await window.BGNJ_API.columns.like(id);
      const target = this._columns.find((c) => String(c.id) === String(id));
      if (target) target.likes = Array.isArray(likes) ? likes : (target.likes || []);
      try { window.dispatchEvent(new CustomEvent('bgnj-columns-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1979)', _e); }
      return target?.likes || [];
    } catch (err) {
      window.BGNJ_API?.errorLog?.report?.({ kind: 'http', code: err?.code || 'COLUMN_LIKE_FAIL', message: err?.message || '칼럼 좋아요 실패', url: err?.url });
      return null;
    }
  },
  getViews(id) { return this._columns.find((c) => String(c.id) === String(id))?.views || 0; },
  async incrementViews(id) {
    try {
      const { views } = await window.BGNJ_API.columns.view(id);
      const target = this._columns.find((c) => String(c.id) === String(id));
      if (target && typeof views === 'number') target.views = views;
      try { window.dispatchEvent(new CustomEvent('bgnj-columns-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:1992)', _e); }
      return views || 0;
    } catch { return 0; }
  },
  listAll() { return this._columns.slice(); },
  // 운영 정책: 시드(BANGINOJA_DATA.columns) 는 더 이상 listPublic 에 섞지 않는다 — 홈에 깡통 콘텐츠 노출 금지.
  // 실제 작성된 칼럼만 노출. getColumn 단건 조회는 seed 호환을 위해 폴백 유지.
  listPublic() {
    return this._columns.filter((c) => (c.status || 'published') === 'published');
  },
  // v00.219 — 칼럼 일련번호 (#001, #002...). 발행일 오름차순 stable.
  // 공유 URL 단축(#col-N)·카드/상세 헤더 표시 용도. 새 칼럼이 추가돼도 기존 번호는 유지.
  _numbered() {
    const arr = this.listPublic().slice().sort((a, b) => {
      const ka = String(a.createdAt || a.publishedAt || a.scheduledAt || a.date || '');
      const kb = String(b.createdAt || b.publishedAt || b.scheduledAt || b.date || '');
      return ka.localeCompare(kb);
    });
    return arr.map((c, i) => ({ id: String(c.id), number: i + 1 }));
  },
  numberOf(id) {
    const hit = this._numbered().find((x) => x.id === String(id));
    return hit ? hit.number : null;
  },
  idByNumber(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return null;
    const hit = this._numbered().find((x) => x.number === num);
    return hit ? hit.id : null;
  },
  getColumn(id) {
    const fromUser = this._columns.find((c) => String(c.id) === String(id));
    if (fromUser) return { ...fromUser };
    const seed = (window.BANGINOJA_DATA?.columns || []).find((c) => String(c.id) === String(id));
    return seed ? { ...seed, status: 'published' } : null;
  },
  async saveColumn(payload) {
    const exists = payload.id && this._columns.find((c) => String(c.id) === String(payload.id));
    // v00.138 — HTML 본문 저장. 이전엔 payload.body.text(평문) 만 저장 → 재편집/재발행 시 줄바꿈/포맷 전부 소실.
    // 사용자 보고 '줄바꿈이 다 사라지네'. Tiptap 의 getHTML() 결과를 BGNJ_SAFE_HTML 로 sanitize 후 D1 저장.
    const rawHtml = typeof payload.body === 'object' ? (payload.body?.html || payload.body?.text || '') : (payload.body || '');
    const safeHtml = window.BGNJ_SAFE_HTML ? window.BGNJ_SAFE_HTML(rawHtml) : rawHtml;
    const body = {
      title: payload.title, excerpt: payload.excerpt,
      body: safeHtml,
      category: payload.category, coverUrl: payload.coverUrl,
      status: payload.status, scheduledAt: payload.publishAt || payload.scheduledAt,
      readMinutes: Number(payload.readMinutes || 3),
    };
    // v00.115 — admin 이면 표시 시간(created_at) 오버라이드 가능 (워커가 검증).
    if (payload.createdAt) body.createdAt = payload.createdAt;
    // v00.127 — 외부 기고처 + 원문 링크.
    if ('sourceCredit' in payload) body.sourceCredit = payload.sourceCredit || '';
    if ('sourceUrl' in payload) body.sourceUrl = payload.sourceUrl || '';
    // v00.136 — 대표이미지 출처.
    if ('coverCredit' in payload) body.coverCredit = payload.coverCredit || '';
    if (exists) {
      await window.BGNJ_API.columns.update(payload.id, body);
    } else {
      await window.BGNJ_API.columns.create(body);
    }
    await this.refresh({ admin: true });
    return payload;
  },
  async deleteColumn(id) {
    await window.BGNJ_API.columns.remove(id);
    await this.refresh({ admin: true });
  },
  searchPublic({ query = '', category = '전체' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    return this.listPublic().filter((c) => {
      if (category !== '전체' && c.category !== category) return false;
      if (!q) return true;
      const inTitle = String(c.title || '').toLowerCase().includes(q);
      const inExcerpt = String(c.excerpt || '').toLowerCase().includes(q);
      const inBodyText = String(c.body?.text || c.body || '').toLowerCase().includes(q);
      return inTitle || inExcerpt || inBodyText;
    });
  },
  // 댓글은 BGNJ_COMMUNITY 저장소 재사용 (`col-{id}` 키)
};

// === 강연(BGNJ_LECTURES) helper — 서버(D1.lectures + lecture_registrations) source of truth ===
window.BGNJ_LECTURES = {
  _lectures: [],
  _myRegs: [],
  _registrationsByLecture: {}, // 관리자가 강연별 신청 목록을 fetch 한 결과 캐시
  _reviewsByLecture: {},
  _toLecture(r) {
    if (!r) return null;
    // v00.074 audit — 워커 lectureRow 가 보내는 createdAt / updatedAt 도 패스스루 (이전 누락).
    return {
      id: r.id, title: r.title, topic: r.topic, venue: r.venue, host: r.host,
      next: r.next,
      startsAt: r.starts_at || r.startsAt || null,
      durationMinutes: r.duration_minutes || r.durationMinutes || 0,
      capacity: r.capacity || 0,
      price: r.price || 0,
      note: r.note || '',
      hidden: !!r.hidden,
      createdAt: r.created_at || r.createdAt,
      updatedAt: r.updated_at || r.updatedAt,
    };
  },
  async refresh({ admin, includeHidden } = {}) {
    try {
      const { lectures } = await window.BGNJ_API.lectures.list({ includeHidden: !!includeHidden });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(lectures)) { try { console.warn('[BGNJ_LECTURES.refresh] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2103 오류(무시하고 진행)', _e); } return this._lectures.slice(); }
      this._lectures = lectures.map((l) => this._toLecture(l));
      try { window.dispatchEvent(new CustomEvent('bgnj-lectures-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2105)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._lectures.slice();
  },
  async refreshMine() {
    try {
      const { registrations } = await window.BGNJ_API.lectures.mineRegistrations();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(registrations)) { try { console.warn('[BGNJ_LECTURES.refreshMine] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2113 오류(무시하고 진행)', _e); } return this._myRegs.slice(); }
      this._myRegs = registrations.map((r) => ({
        id: r.id, lectureId: r.lecture_id, userId: r.user_id, name: r.user_name,
        email: r.user_email, phone: r.user_phone, status: r.status,
        paid: r.status === 'confirmed', count: 1, price: r.price || 0,
        createdAt: r.created_at, paidAt: r.paid_at, cancelledAt: r.cancelled_at,
        lecture: { id: r.lecture_id, title: r.title, topic: r.title, startsAt: r.starts_at, venue: r.venue, price: r.price },
      }));
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._myRegs.slice();
  },
  listAll(opts = {}) {
    if (opts.includeHidden) return this._lectures.slice();
    return this._lectures.filter((l) => !l.hidden);
  },
  getLecture(id) { return this._lectures.find((l) => String(l.id) === String(id)) || null; },
  async saveLecture(payload) {
    if (payload.id && this.getLecture(payload.id)) {
      await window.BGNJ_API.lectures.update(payload.id, payload);
    } else {
      await window.BGNJ_API.lectures.create(payload);
    }
    await this.refresh({ includeHidden: true });
    return this.getLecture(payload.id);
  },
  async setHidden(id, hidden) {
    await window.BGNJ_API.lectures.update(id, { hidden: !!hidden });
    await this.refresh({ includeHidden: true });
  },
  async deleteLecture(id) {
    await window.BGNJ_API.lectures.remove(id);
    await this.refresh({ includeHidden: true });
  },
  // ── 신청 (관리자) ──
  listRegistrations(lectureId) { return (this._registrationsByLecture[String(lectureId)] || []).slice(); },
  async refreshRegistrations(lectureId) {
    if (!lectureId) return [];
    try {
      const { registrations } = await window.BGNJ_API.lectures.adminRegistrations(lectureId);
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(registrations)) { try { console.warn('[BGNJ_LECTURES.refreshRegistrations] non-array — cache preserved for', lectureId); } catch (_e) { console.warn('[bgnj] data.js:2153 오류(무시하고 진행)', _e); } return this._registrationsByLecture[String(lectureId)] || []; }
      const mapped = registrations.map((r) => ({
        id: r.id, lectureId: r.lecture_id, userId: r.user_id,
        name: r.user_name, email: r.user_email, phone: r.user_phone,
        status: r.status, paid: r.status === 'confirmed',
        count: 1, price: r.price || 0,
        createdAt: r.created_at, paidAt: r.paid_at, cancelledAt: r.cancelled_at,
        attended: r.attended === null || r.attended === undefined ? null : (Number(r.attended) === 1),
      }));
      this._registrationsByLecture[String(lectureId)] = mapped;
      return mapped;
    } catch { return this._registrationsByLecture[String(lectureId)] || []; }
  },
  getSeats(lectureId) {
    const lecture = this.getLecture(lectureId);
    const cap = lecture?.capacity || 0;
    const list = this.listRegistrations(lectureId);
    const active = list.filter((r) => r.status !== 'cancelled');
    const taken = active.filter((r) => r.status !== 'waitlist').length;
    const waitlist = active.filter((r) => r.status === 'waitlist').length;
    return { capacity: cap, taken, waitlist, remaining: Math.max(0, cap - taken) };
  },
  hasUserRegistered(lectureId, userId) {
    if (!userId) return null;
    return this._myRegs.find((r) => String(r.lectureId) === String(lectureId) && r.status !== 'cancelled') || null;
  },
  async register(lectureId, payload) {
    const userId = payload.userId;
    if (!userId) return { ok: false, message: "회원 가입 후 로그인해 주세요." };
    try {
      const res = await window.BGNJ_API.lectures.register(lectureId, { phone: payload.phone || '' });
      await this.refreshMine();
      return { ok: true, registration: res };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message || '신청 실패' };
    }
  },
  async cancelRegistration(_lectureId, registrationId) {
    await window.BGNJ_API.lectures.cancelRegistration(registrationId);
    await this.refreshMine();
    return null;
  },
  // v00.299 — '입금 완료' 를 확정과 분리. 돈은 들어왔지만 아직 확정 전인 사람을 구분한다.
  //   확정 해제 / 대기자 자리 배정도 이 상태로 보낸다.
  async markPaid(_lectureId, registrationId) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'paid' });
    await this.refreshMine();
    return null;
  },
  async confirmPayment(_lectureId, registrationId) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'confirmed' });
    await this.refreshMine();
    return null;
  },
  async unconfirmPayment(_lectureId, registrationId) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'pending_payment' });
    await this.refreshMine();
  },
  async requestRefund(_lectureId, registrationId, reason) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'refund_requested', refundReason: reason });
    await this.refreshMine();
    return { ok: true };
  },
  async approveRefund(_lectureId, registrationId) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'cancelled' });
    await this.refreshMine();
  },
  async rejectRefund(_lectureId, registrationId, _adminNote) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { status: 'confirmed' });
    await this.refreshMine();
  },
  // v00.138 — 참석/노쇼 마킹. attended: true → 1, false → 0, null → 미정. 자동 승급 metrics 의 eventsAttended 는 attended=1 만 카운트.
  async markAttended(_lectureId, registrationId, attended) {
    await window.BGNJ_API.lectures.patchRegistration(registrationId, { attended: attended === null ? null : !!attended });
    await this.refreshMine();
  },
  listMyRegistrations(_userId) { return this._myRegs.slice(); },
  // ── .ics ──
  generateIcs(lecture) {
    if (!lecture?.startsAt) return null;
    const start = new Date(lecture.startsAt);
    const dur = (lecture.durationMinutes || 90) * 60 * 1000;
    const end = new Date(start.getTime() + dur);
    const fmt = (d) => {
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}${pad(d.getUTCMonth()+1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
    };
    const escape = (s) => String(s || '').replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
    return [
      'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//BANGINOJA//Lecture//KO','CALSCALE:GREGORIAN','METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:lecture-${lecture.id}@bgnj`, `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
      `SUMMARY:${escape(lecture.topic || lecture.title)}`, `LOCATION:${escape(lecture.venue || '')}`,
      `DESCRIPTION:${escape((lecture.host ? `진행: ${lecture.host}\n` : '') + (lecture.note || ''))}`,
      'END:VEVENT','END:VCALENDAR',
    ].join('\r\n');
  },
  downloadIcs(lectureId) {
    const lecture = this.getLecture(lectureId);
    const ics = this.generateIcs(lecture);
    if (!ics) return false;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `lecture-${lecture.id}.ics`; a.click();
    URL.revokeObjectURL(url);
    return true;
  },
  // ── 후기 ──
  async refreshReviews(lectureId) {
    try {
      const { reviews } = await window.BGNJ_API.lectures.reviews.list(lectureId);
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reviews)) { try { console.warn('[BGNJ_LECTURES.refreshReviews] non-array — cache preserved for', lectureId); } catch (_e) { console.warn('[bgnj] data.js:2259 오류(무시하고 진행)', _e); } return this._reviewsByLecture[String(lectureId)] || []; }
      this._reviewsByLecture[String(lectureId)] = reviews;
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._reviewsByLecture[String(lectureId)] || [];
  },
  listReviews(lectureId) { return (this._reviewsByLecture[String(lectureId)] || []).slice(); },
  canReview(lectureId, userId) {
    if (!userId) return false;
    return this._myRegs.some((r) => String(r.lectureId) === String(lectureId) && r.status === 'confirmed');
  },
  async addReview(lectureId, payload) {
    try {
      await window.BGNJ_API.lectures.reviews.create(lectureId, { rating: payload.rating, body: payload.text });
      await this.refreshReviews(lectureId);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message };
    }
  },
  async deleteReview(_lectureId, reviewId) {
    await window.BGNJ_API.lectures.reviews.remove(reviewId);
    await this.refreshReviews(_lectureId);
  },
  // ── 계좌번호 ──────────────────────────────────────────────────
  // 입금 계좌 — 서버(D1.bank_accounts) source of truth.
  _bank: null,        // 기본 계좌 (legacy 단일 호환)
  _bankAccounts: [],  // 멀티 계좌 목록
  async refreshBankAccount() {
    try {
      const { accounts } = await window.BGNJ_API.bankAccounts.list();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(accounts)) { try { console.warn('[BGNJ_BOOK_ORDERS.refreshBankAccount] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2290 오류(무시하고 진행)', _e); } return; }
      this._bankAccounts = accounts.map((a) => ({
        id: a.id, label: a.label || '계좌',
        bankName: a.bank_name || '', accountNumber: a.account_number || '',
        holder: a.holder || '', memo: a.memo || '',
        isDefault: !!a.is_default, order: a.display_order ?? 0,
      }));
      const def = this._bankAccounts.find((a) => a.isDefault) || this._bankAccounts[0];
      this._bank = def ? { ...def } : null;
      try { window.dispatchEvent(new CustomEvent('bgnj-bank-accounts-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2299)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._bank || {};
  },
  getBankAccount() { return { ...(this._bank || {}) }; },
  listBankAccounts() { return this._bankAccounts.slice(); },
  getBankAccountById(id) { return this._bankAccounts.find((a) => a.id === id) || null; },
  async saveBankAccount(payload) {
    // legacy single PUT — 첫 번째 default 계좌 갱신.
    await window.BGNJ_API.bankAccount.put(payload);
    return this.refreshBankAccount();
  },
  async createBankAccount(payload) {
    await window.BGNJ_API.bankAccounts.create(payload);
    return this.refreshBankAccount();
  },
  async updateBankAccount(id, patch) {
    await window.BGNJ_API.bankAccounts.update(id, patch);
    return this.refreshBankAccount();
  },
  async deleteBankAccount(id) {
    await window.BGNJ_API.bankAccounts.remove(id);
    return this.refreshBankAccount();
  },
};

// === 책 주문(BGNJ_BOOK_ORDERS) helper — 서버(D1.book_orders) source of truth ===
window.BGNJ_BOOK_ORDERS = {
  ORDER_STATUSES: ['pending_payment', 'paid', 'shipped', 'delivered', 'refund_requested', 'cancelled'],
  // v00.262.002 — scope 충돌 분리(B1). 이전 `_orders` 단일 캐시는 refreshMine/refreshAll
  // 양쪽이 덮어써, admin 이 본인 MyPage 들렀다 admin 패널 가면 캐시가 본인 주문만으로
  // 축소되어 빈 목록 표시. 캐시 키를 scope 별로 분리.
  _ordersAll: [],   // admin scope (전체)
  _ordersMine: [],  // user scope (본인)
  _reviews: [], // 책별 리뷰는 서버에서 책 ID 기준 fetch (BGNJ_BOOKS.refreshReviews)
  _toOrder(r) {
    return {
      id: r.id,
      orderNo: r.order_no || r.orderNo,
      bookId: r.book_id || r.bookId, // v00.074 audit — 어떤 책 주문인지 식별 (FK)
      userId: r.user_id,
      version: r.version,
      qty: r.qty,
      subtotal: r.subtotal || r.price * r.qty,
      shipping: r.shipping || 0,
      total: r.total || (r.subtotal + (r.shipping || 0)) || (r.price * r.qty),
      unit: r.price,
      recipient: r.recipient || r.buyer_name,
      phone: r.phone || r.buyer_phone,
      address: r.address,
      addressDetail: r.address_detail,
      zip: r.zip,
      memo: r.memo,
      // v00.295.002 — 세금계산서. schema-v12 이전 주문은 전부 NULL → 미신청으로 읽힌다.
      taxInvoice: !!(r.tax_invoice || r.taxInvoice),
      bizName: r.biz_name || r.bizName || '',
      bizNo: r.biz_no || r.bizNo || '',
      bizCeo: r.biz_ceo || r.bizCeo || '',
      bizEmail: r.biz_email || r.bizEmail || '',
      status: r.status,
      paid: r.status !== 'pending_payment' && r.status !== 'cancelled',
      tracking: r.tracking || r.tracking_no,
      createdAt: r.created_at,
      paidAt: r.paid_at,
      shippedAt: r.shipped_at,
      deliveredAt: r.delivered_at,
      cancelledAt: r.cancelled_at,
      refundStatus: r.refund_status,
    };
  },
  async refreshMine() {
    try {
      const { orders } = await window.BGNJ_API.bookOrders.mine();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(orders)) { try { console.warn('[BGNJ_BOOK_ORDERS.refreshMine] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2367 오류(무시하고 진행)', _e); } return this._ordersMine.slice(); }
      this._ordersMine = orders.map((o) => this._toOrder(o));
      try { window.dispatchEvent(new CustomEvent('bgnj-orders-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2369)', _e); }
    } catch (e) { try { console.warn('[BGNJ_BOOK_ORDERS.refreshMine]', e); } catch (_e) { console.warn('[bgnj] data.js:2370 오류(무시하고 진행)', _e); } }
    return this._ordersMine.slice();
  },
  async refreshAll({ status } = {}) {
    try {
      const { orders } = await window.BGNJ_API.bookOrders.adminList({ status });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(orders)) { try { console.warn('[BGNJ_BOOK_ORDERS.refreshAll] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2377 오류(무시하고 진행)', _e); } return this._ordersAll.slice(); }
      this._ordersAll = orders.map((o) => this._toOrder(o));
      try { window.dispatchEvent(new CustomEvent('bgnj-orders-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2379)', _e); }
    } catch (e) { try { console.warn('[BGNJ_BOOK_ORDERS.refreshAll]', e); } catch (_e) { console.warn('[bgnj] data.js:2380 오류(무시하고 진행)', _e); } }
    return this._ordersAll.slice();
  },
  // v00.262.002 — admin 패널은 _ordersAll, MyPage 는 _ordersMine 사용. listAll/listMine 으로 명확화.
  listAll() { return this._ordersAll.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))); },
  listByStatus(status) {
    if (!status || status === 'all') return this.listAll();
    return this.listAll().filter((o) => o.status === status);
  },
  // v00.262.002 — listMine 은 본인 캐시(_ordersMine) 우선, 비어있으면 _ordersAll 에서 필터링.
  // admin 도 본인 주문 조회 시 refreshMine() 으로 _ordersMine 채워둠.
  listMine(userId) {
    if (!userId) return [];
    if (this._ordersMine.length > 0) {
      return this._ordersMine.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }
    return this._ordersAll.filter((o) => o.userId === userId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },
  // v00.262.002 — getOrder 는 양 캐시 모두에서 검색 (admin 이 본인 주문 lookup 등).
  getOrder(id) {
    return this._ordersAll.find((o) => o.id === id)
        || this._ordersMine.find((o) => o.id === id)
        || null;
  },
  countOpenOrders() { return this._ordersAll.filter((o) => o.status === 'pending_payment').length; },
  async createOrder(payload) {
    if (!payload.userId) return { ok: false, message: "회원 가입 후 로그인해 주세요." };
    if (!payload.recipient || !payload.phone || !payload.address) {
      return { ok: false, message: "받는 분, 연락처, 주소는 필수입니다." };
    }
    // v00.154 — payload.bookId / payload.unit 필수. 호출자(BookCheckoutPage)가 BGNJ_BOOKS 에서 책 선택 + 가격 결정.
    // BANGINOJA_DATA.book 시드 폴백 제거 (v00.153 다권 정리에서 마무리).
    const bookId = payload.bookId || (window.BGNJ_BOOKS?.primary?.()?.id);
    if (!bookId) return { ok: false, message: "책을 선택해 주세요." };
    const qty = Math.max(1, Number(payload.qty) || 1);
    const version = payload.version === 'EN' ? 'EN' : 'KR';
    const unit = Number(payload.unit) > 0 ? Number(payload.unit) : 0;
    if (unit <= 0) return { ok: false, message: "가격 정보가 없습니다." };
    try {
      const { id, orderNo } = await window.BGNJ_API.bookOrders.create({
        bookId, version, qty, price: unit,
        recipient: payload.recipient, phone: payload.phone,
        address: payload.address, addressDetail: payload.addressDetail || '',
        zip: payload.zip || '', memo: payload.memo || '',
        // v00.295.002 — 세금계산서 발행 요청 (book_orders 정식 컬럼, schema-v12)
        taxInvoice: !!payload.taxInvoice,
        bizName: payload.bizName || '', bizNo: payload.bizNo || '',
        bizCeo: payload.bizCeo || '', bizEmail: payload.bizEmail || '',
      });
      await this.refreshMine();
      const order = this._ordersMine.find((o) => o.id === id);
      return { ok: true, order: order || { id, orderNo, userId: payload.userId, bookId, version, qty } };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message || '주문 생성 실패' };
    }
  },
  // v00.154 — order.bookId 로 책 제목 lookup. 구주문(bookId 없음)은 primary().title 폴백.
  getOrderBookTitle(order) {
    if (!order) return '책';
    const id = order.bookId;
    const book = id ? window.BGNJ_BOOKS?.get?.(id) : null;
    return book?.title || window.BGNJ_BOOKS?.primary?.()?.title || '책';
  },
  async _patch(id, body) {
    await window.BGNJ_API.bookOrders.update(id, body);
    await this.refreshAll();
    return this.getOrder(id);
  },
  async confirmPayment(id) { return this._patch(id, { status: 'paid' }); },
  async unconfirmPayment(id) { return this._patch(id, { status: 'pending_payment' }); },
  async markShipped(id, tracking) { return this._patch(id, { status: 'shipped', tracking: tracking || '' }); },
  async markDelivered(id) { return this._patch(id, { status: 'delivered' }); },
  async cancelOrder(id) { return this._patch(id, { status: 'cancelled' }); },
  async requestRefund(id, reason) {
    const order = this.getOrder(id);
    if (!order) return { ok: false, message: '주문을 찾을 수 없습니다.' };
    if (!['paid', 'shipped'].includes(order.status)) return { ok: false, message: '입금 확인 또는 배송 중 단계에서만 환불 신청이 가능합니다.' };
    await window.BGNJ_API.bookOrders.update(id, { status: 'refund_requested', refundReason: String(reason || '').trim() });
    await this.refreshMine();
    return { ok: true, order: this.getOrder(id) };
  },
  async approveRefund(id) { return this._patch(id, { status: 'cancelled' }); },
  async rejectRefund(id, adminNote) { return this._patch(id, { status: 'paid', refundAdminNote: String(adminNote || '').trim() }); },
  // v00.261 — admin 전용 영구 삭제 (테스트 주문 청소). 서버 audit_log 자동 기록.
  // 호출 측은 BGNJ_CONFIRM 으로 destructive confirm 후에만 호출할 것.
  async adminDeleteOrder(id) {
    try {
      await window.BGNJ_API.bookOrders.adminDelete(id);
      // 캐시 양쪽에서 즉시 제거 후 refreshAll 로 정합.
      this._ordersAll = this._ordersAll.filter((o) => o.id !== id);
      this._ordersMine = this._ordersMine.filter((o) => o.id !== id);
      try { window.dispatchEvent(new CustomEvent('bgnj-book-orders-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2468)', _e); }
      await this.refreshAll();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message || '주문 삭제 실패' };
    }
  },

  generateReceipt(id) {
    const order = this.getOrder(id);
    if (!order) return null;
    const bank = (window.BGNJ_LECTURES?.getBankAccount?.()) || {};
    const formatPrice = (p) => window.BGNJ_FMT.won(p);
    const lines = [
      '╔════════════════════════════════════════════╗',
      '║         뱅기노자 · BANGINOJA 주문 영수증     ║',
      '╚════════════════════════════════════════════╝',
      '',
      `주문번호      ${order.orderNo}`,
      `주문 일시     ${window.BGNJ_FMT.kstDateTime(order.createdAt)}`,
      `상태          ${ ({pending_payment:'입금 대기', paid:'입금 확인', shipped:'배송중', delivered:'배송 완료', cancelled:'취소'})[order.status] || order.status }`,
      order.tracking ? `송장번호      ${order.tracking}` : '',
      '',
      '--- 주문 상품 ----------------------------',
      `『${this.getOrderBookTitle(order)}』 ${order.version === 'KR' ? '국문판' : '영문판'} × ${order.qty}    ${formatPrice(order.subtotal)}`,
      `배송비                                ${order.shipping === 0 ? '책값에 포함' : formatPrice(order.shipping)}`,
      ...(order.taxInvoice
        ? [`세금계산서                            발행 요청 · ${order.bizName || '상호 미기재'} (${order.bizNo || '번호 미기재'})`]
        : []),
      '─────────────────────────────────────────',
      `합계                              ${formatPrice(order.total)}`,
      '',
      '--- 받는 분 -----------------------------',
      `${order.recipient}  /  ${order.phone}`,
      `${order.address}${order.addressDetail ? ' ' + order.addressDetail : ''}`,
      order.memo ? `메모: ${order.memo}` : '',
      '',
    ];
    if (order.status === 'pending_payment' && bank.accountNumber) {
      lines.push('--- 무통장 입금 안내 -------------------');
      lines.push(`은행          ${bank.bankName || '-'}`);
      lines.push(`계좌          ${bank.accountNumber}`);
      lines.push(`예금주        ${bank.holder || '-'}`);
      lines.push(`입금자명      ${order.recipient} 또는 ${order.orderNo}`);
      lines.push('');
    }
    lines.push('운영 문의 · contact@bgnj.net');
    lines.push('영수증 발행 · ' + window.BGNJ_FMT.kstDateTime(new Date().toISOString()));
    return lines.filter((l) => l != null).join('\n');
  },
  downloadReceipt(id) {
    const text = this.generateReceipt(id);
    if (!text) return false;
    const order = this.getOrder(id);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `receipt-${order.orderNo}.txt`; a.click();
    URL.revokeObjectURL(url);
    return true;
  },
  exportCsv() {
    const header = ['orderNo', 'date', 'userId', 'recipient', 'phone', 'address', 'version', 'qty', 'total', 'status', 'tracking'];
    const rows = this.listAll().map((o) => [
      o.orderNo, o.createdAt, o.userId, o.recipient, o.phone,
      `${o.address} ${o.addressDetail || ''}`.trim(), o.version, o.qty, o.total, o.status, o.tracking || '',
    ]);
    return [header, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  },

  // ── 책 리뷰 (서버) ─────────────────────────────────
  async refreshReviews(bookId = 'kingsroad') {
    try {
      const { reviews } = await window.BGNJ_API.books.reviews.list(bookId);
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reviews)) { try { console.warn('[BGNJ_BOOKS.refreshReviews] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2540 오류(무시하고 진행)', _e); } return this._reviews.slice(); }
      this._reviews = reviews;
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._reviews.slice();
  },
  listReviews() { return this._reviews.slice().sort((a, b) => String(b.created_at || b.createdAt).localeCompare(String(a.created_at || a.createdAt))); },
  canReview(userId) { return userId && this.listMine(userId).some((o) => o.status === 'delivered'); },
  hasReviewed(userId) { return userId && this._reviews.some((r) => r.user_id === userId || r.userId === userId); },
  async addReview({ userId, rating, text }) {
    if (!userId) return { ok: false, message: "로그인 후 이용해 주세요." };
    if (!this.canReview(userId)) return { ok: false, message: "배송 완료된 주문이 있어야 리뷰를 작성할 수 있습니다." };
    if (this.hasReviewed(userId)) return { ok: false, message: "이미 리뷰를 작성하셨습니다." };
    const r = Number(rating);
    if (!r || r < 1 || r > 5) return { ok: false, message: "별점(1~5)을 선택해 주세요." };
    if (!String(text || '').trim()) return { ok: false, message: "리뷰 내용을 입력해 주세요." };
    try {
      await window.BGNJ_API.books.reviews.create('kingsroad', { rating: r, body: String(text).trim() });
      await this.refreshReviews();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message || '리뷰 등록 실패' };
    }
  },
  async deleteReview(reviewId) {
    await window.BGNJ_API.books.reviews.remove(reviewId);
    await this.refreshReviews();
  },
};

// === 투어(BGNJ_TOURS) helper ============================================
// 운영 정책:
//   - 시드는 BANGINOJA_DATA.tours. 관리자가 capacity / startsAt / 가격 등을 수정하면
//     `tourOverrides`(같은 id 키)에 저장하고 listAll에서 머지.
//   - 신청은 회원 전용. 한 회원당 한 투어에 한 건만(취소 후 재신청은 가능).
//   - 결제는 무통장 입금만(같은 bankAccount 저장소 사용).
//   - 정원/대기열/입금 확인/.ics는 강연 helper와 같은 패턴.
window.BGNJ_TOURS = {
  _tours: [],
  _myReservations: [],
  _reviewsByTour: {},
  _toTour(r) {
    if (!r) return null;
    const price = r.price || 0;
    return {
      id: r.id, title: r.title, location: r.location || '', host: r.host || '',
      startsAt: r.starts_at || r.startsAt || null,
      endsAt: r.ends_at || r.endsAt || null,
      durationMinutes: r.duration_minutes || r.durationMinutes || 0,
      capacity: r.capacity || 0,
      // v00.070 — 워커 tourRow 가 보내는 표시용 필드를 그대로 패스. 이전엔 누락되어 라이브가 빈 값.
      duration: r.duration || '',
      group: r.group_size || r.group || '',
      level: r.level || '',
      next: r.next || '',
      price, priceNumber: price,
      desc: r.description || r.desc || '',
      hidden: !!r.hidden,
      // v00.081 — D1 cover_url 컬럼. 비면 site_content_kv.tourPages[id].coverDataUri 폴백 (legacy).
      coverUrl: r.cover_url || r.coverUrl || '',
      // v00.106 — 부제 + 환불정책 (D1 신규 컬럼).
      subtitle: r.subtitle || '',
      refundPolicy: r.refund_policy || r.refundPolicy || '',
    };
  },
  async refresh({ includeHidden } = {}) {
    try {
      const { tours } = await window.BGNJ_API.tours.list({ includeHidden: !!includeHidden });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(tours)) { try { console.warn('[BGNJ_TOURS.refresh] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2608 오류(무시하고 진행)', _e); } return this._tours.slice(); }
      this._tours = tours.map((t) => this._toTour(t));
      try { window.dispatchEvent(new CustomEvent('bgnj-tours-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2610)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._tours.slice();
  },
  async refreshMine() {
    try {
      const { reservations } = await window.BGNJ_API.tours.mineReservations();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reservations)) { try { console.warn('[BGNJ_TOURS.refreshMine] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2618 오류(무시하고 진행)', _e); } return this._myReservations.slice(); }
      this._myReservations = reservations.map((r) => ({
        id: r.id, tourId: r.tour_id, userId: r.user_id, name: r.user_name,
        email: r.user_email, phone: r.user_phone, status: r.status,
        paid: r.status === 'confirmed', count: r.qty || 1, price: r.price || 0,
        createdAt: r.created_at, paidAt: r.paid_at, cancelledAt: r.cancelled_at,
        tour: { id: r.tour_id, title: r.title, startsAt: r.starts_at, location: r.location, price: r.price },
      }));
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._myReservations.slice();
  },
  listAll(opts = {}) {
    if (opts.includeHidden) return this._tours.slice();
    return this._tours.filter((t) => !t.hidden);
  },
  getTour(id) { return this._tours.find((t) => String(t.id) === String(id)) || null; },
  async saveTour(payload) {
    if (payload.id && this.getTour(payload.id)) {
      await window.BGNJ_API.tours.update(payload.id, payload);
    } else {
      await window.BGNJ_API.tours.create(payload);
    }
    await this.refresh({ includeHidden: true });
    return this.getTour(payload.id);
  },
  async setHidden(id, hidden) {
    await window.BGNJ_API.tours.update(id, { hidden: !!hidden });
    await this.refresh({ includeHidden: true });
  },
  async deleteTour(id) {
    await window.BGNJ_API.tours.remove(id);
    await this.refresh({ includeHidden: true });
  },
  // ── 예약 (관리자) ──
  _reservationsByTour: {},
  listReservations(tourId) { return (this._reservationsByTour[String(tourId)] || []).slice(); },
  async refreshReservations(tourId) {
    if (!tourId) return [];
    try {
      const { reservations } = await window.BGNJ_API.tours.adminReservations(tourId);
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reservations)) { try { console.warn('[BGNJ_TOURS.refreshReservations] non-array — cache preserved for', tourId); } catch (_e) { console.warn('[bgnj] data.js:2659 오류(무시하고 진행)', _e); } return this._reservationsByTour[String(tourId)] || []; }
      const mapped = reservations.map((r) => ({
        id: r.id, tourId: r.tour_id, userId: r.user_id,
        name: r.user_name, email: r.user_email, phone: r.user_phone,
        status: r.status, paid: r.status === 'confirmed',
        count: r.qty || 1, price: r.price || 0,
        createdAt: r.created_at, paidAt: r.paid_at, cancelledAt: r.cancelled_at,
        attended: r.attended === null || r.attended === undefined ? null : (Number(r.attended) === 1),
      }));
      this._reservationsByTour[String(tourId)] = mapped;
      return mapped;
    } catch { return this._reservationsByTour[String(tourId)] || []; }
  },
  getSeats(tourId) {
    const tour = this.getTour(tourId);
    return { capacity: tour?.capacity || 0, taken: 0, waitlist: 0, remaining: tour?.capacity || 0 };
  },
  hasUserReserved(tourId, userId) {
    if (!userId) return null;
    return this._myReservations.find((r) => String(r.tourId) === String(tourId) && r.status !== 'cancelled') || null;
  },
  async reserve(tourId, payload) {
    const userId = payload.userId;
    if (!userId) return { ok: false, message: "회원 가입 후 로그인해 주세요." };
    try {
      const res = await window.BGNJ_API.tours.reserve(tourId, { phone: payload.phone || '' });
      await this.refreshMine();
      return { ok: true, reservation: res };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message || '예약 실패' };
    }
  },
  async cancelReservation(_tourId, reservationId) {
    await window.BGNJ_API.tours.cancelReservation(reservationId);
    await this.refreshMine();
  },
  // v00.299 — 강연과 같은 세 단계.
  async markPaid(_tourId, reservationId) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'paid' });
    await this.refreshMine();
  },
  async confirmPayment(_tourId, reservationId) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'confirmed' });
    await this.refreshMine();
  },
  async unconfirmPayment(_tourId, reservationId) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'pending_payment' });
    await this.refreshMine();
  },
  async requestRefund(_tourId, reservationId, reason) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'refund_requested', refundReason: reason });
    await this.refreshMine();
    return { ok: true };
  },
  async approveRefund(_tourId, reservationId) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'cancelled' });
    await this.refreshMine();
  },
  async rejectRefund(_tourId, reservationId, _adminNote) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { status: 'confirmed' });
    await this.refreshMine();
  },
  // v00.138 — 참석/노쇼 마킹.
  async markAttended(_tourId, reservationId, attended) {
    await window.BGNJ_API.tours.patchReservation(reservationId, { attended: attended === null ? null : !!attended });
    await this.refreshMine();
  },
  listMyReservations(_userId) { return this._myReservations.slice(); },
  // ── .ics ──
  generateIcs(tour) {
    if (!tour?.startsAt) return null;
    const start = new Date(tour.startsAt);
    const dur = (tour.durationMinutes || 180) * 60 * 1000;
    const end = new Date(start.getTime() + dur);
    const fmt = (d) => {
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}${pad(d.getUTCMonth()+1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
    };
    const escape = (s) => String(s || '').replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
    return [
      'BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//BANGINOJA//Tour//KO','CALSCALE:GREGORIAN','METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:tour-${tour.id}@bgnj`, `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
      `SUMMARY:${escape(tour.title || '답사')}`, `LOCATION:${escape(tour.location || tour.title || '')}`,
      `DESCRIPTION:${escape(tour.desc || '')}`,
      'END:VEVENT','END:VCALENDAR',
    ].join('\r\n');
  },
  downloadIcs(tourId) {
    const tour = this.getTour(tourId);
    const ics = this.generateIcs(tour);
    if (!ics) return false;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `tour-${tour.id}.ics`; a.click();
    URL.revokeObjectURL(url);
    return true;
  },
  // ── 후기 ──
  async refreshReviews(tourId) {
    try {
      const { reviews } = await window.BGNJ_API.tours.reviews.list(tourId);
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(reviews)) { try { console.warn('[BGNJ_TOURS.refreshReviews] non-array — cache preserved for', tourId); } catch (_e) { console.warn('[bgnj] data.js:2758 오류(무시하고 진행)', _e); } return this._reviewsByTour[String(tourId)] || []; }
      this._reviewsByTour[String(tourId)] = reviews;
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._reviewsByTour[String(tourId)] || [];
  },
  listReviews(tourId) { return (this._reviewsByTour[String(tourId)] || []).slice(); },
  canReview(tourId, userId) {
    if (!userId) return false;
    return this._myReservations.some((r) => String(r.tourId) === String(tourId) && r.status === 'confirmed');
  },
  async addReview(tourId, payload) {
    try {
      await window.BGNJ_API.tours.reviews.create(tourId, { rating: payload.rating, body: payload.text });
      await this.refreshReviews(tourId);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err?.body?.error || err?.message };
    }
  },
  async deleteReview(tourId, reviewId) {
    await window.BGNJ_API.tours.reviews.remove(reviewId);
    await this.refreshReviews(tourId);
  },
};

// === 한켠(전주 숙소) 예약 PMS (BGNJ_HANGYEON) — v00.267 =====================
// D1 source-of-truth. schema-v6-hangyeon.sql / 워커 /api/hangyeon/* .
// 객실(roomTypes) / 가용성(availability) / 예약(bookings) / 요금(rateRules,coupons)
// / 고객(guests) / 운영(units) 전 영역.
window.BGNJ_HANGYEON = {
  _roomTypes: [],
  _myBookings: [],
  async refreshRoomTypes({ includeAll } = {}) {
    try {
      const { roomTypes } = await window.BGNJ_API.hangyeon.roomTypes({ includeAll: !!includeAll });
      if (!Array.isArray(roomTypes)) { try { console.warn('[BGNJ_HANGYEON.refreshRoomTypes] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2793 오류(무시하고 진행)', _e); } return this._roomTypes.slice(); }
      this._roomTypes = roomTypes;
      try { window.dispatchEvent(new CustomEvent('bgnj-hangyeon-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:2795)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._roomTypes.slice();
  },
  listRoomTypes({ includeAll } = {}) {
    return includeAll ? this._roomTypes.slice() : this._roomTypes.filter((r) => r.status === 'active');
  },
  getRoomType(id) { return this._roomTypes.find((r) => String(r.id) === String(id)) || null; },
  async availability({ from, to, roomTypeId } = {}) {
    try { return await window.BGNJ_API.hangyeon.availability({ from, to, roomTypeId }); }
    catch (err) { return { from, to, availability: {}, error: err?.body?.error || err?.message || '조회 실패' }; }
  },
  async slots({ roomTypeId, date } = {}) {
    try { return await window.BGNJ_API.hangyeon.slots({ roomTypeId, date }); }
    catch { return { hours: [], dailyRemaining: 0 }; }
  },
  async day({ from, to } = {}) {
    try { const { rooms } = await window.BGNJ_API.hangyeon.day({ from, to }); return Array.isArray(rooms) ? rooms : []; }
    catch { return []; }
  },
  async quote(payload) {
    try { return await window.BGNJ_API.hangyeon.quote(payload); }
    catch (err) { return { ok: false, reason: err?.body?.error || err?.message || '견적 실패' }; }
  },
  async book(payload) {
    try { const res = await window.BGNJ_API.hangyeon.book(payload); await this.refreshMine(); return { ok: true, ...res }; }
    catch (err) { return { ok: false, message: err?.body?.error || err?.message || '예약 실패' }; }
  },
  async refreshMine() {
    try {
      const { bookings } = await window.BGNJ_API.hangyeon.mineBookings();
      if (!Array.isArray(bookings)) { try { console.warn('[BGNJ_HANGYEON.refreshMine] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2826 오류(무시하고 진행)', _e); } return this._myBookings.slice(); }
      this._myBookings = bookings;
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._myBookings.slice();
  },
  listMine() { return this._myBookings.slice(); },
  async cancelBooking(id) { await window.BGNJ_API.hangyeon.cancelBooking(id); await this.refreshMine(); },
  // ── 관리자 ──
  async saveRoomType(payload) {
    if (payload.id && this.getRoomType(payload.id)) await window.BGNJ_API.hangyeon.updateRoomType(payload.id, payload);
    else await window.BGNJ_API.hangyeon.createRoomType(payload);
    await this.refreshRoomTypes({ includeAll: true });
  },
  async deleteRoomType(id) { await window.BGNJ_API.hangyeon.removeRoomType(id); await this.refreshRoomTypes({ includeAll: true }); },
  async setAvailability(payload) { return window.BGNJ_API.hangyeon.setAvailability(payload); },
  async adminBookings(opts = {}) { try { const { bookings } = await window.BGNJ_API.hangyeon.adminBookings(opts); return Array.isArray(bookings) ? bookings : []; } catch { return []; } },
  async patchBooking(id, patch) { return window.BGNJ_API.hangyeon.patchBooking(id, patch); },
  async bookingLog(id) { try { const { log } = await window.BGNJ_API.hangyeon.bookingLog(id); return log || []; } catch { return []; } },
  async payments(id) { try { const { payments } = await window.BGNJ_API.hangyeon.payments(id); return payments || []; } catch { return []; } },
  async addPayment(id, payload) { return window.BGNJ_API.hangyeon.addPayment(id, payload); },
  async rateRules() { try { const { rules } = await window.BGNJ_API.hangyeon.rateRules(); return rules || []; } catch { return []; } },
  async createRateRule(p) { return window.BGNJ_API.hangyeon.createRateRule(p); },
  async updateRateRule(id, p) { return window.BGNJ_API.hangyeon.updateRateRule(id, p); },
  async deleteRateRule(id) { return window.BGNJ_API.hangyeon.removeRateRule(id); },
  async coupons() { try { const { coupons } = await window.BGNJ_API.hangyeon.coupons(); return coupons || []; } catch { return []; } },
  async upsertCoupon(p) { return window.BGNJ_API.hangyeon.upsertCoupon(p); },
  async deleteCoupon(code) { return window.BGNJ_API.hangyeon.removeCoupon(code); },
  async guests() { try { const { guests } = await window.BGNJ_API.hangyeon.guests(); return guests || []; } catch { return []; } },
  async patchGuest(id, p) { return window.BGNJ_API.hangyeon.patchGuest(id, p); },
  async units() { try { const { units } = await window.BGNJ_API.hangyeon.units(); return units || []; } catch { return []; } },
  async createUnit(p) { return window.BGNJ_API.hangyeon.createUnit(p); },
  async updateUnit(id, p) { return window.BGNJ_API.hangyeon.updateUnit(id, p); },
  async deleteUnit(id) { return window.BGNJ_API.hangyeon.removeUnit(id); },
};

// === 운영 감사 로그(BGNJ_AUDIT) ============================================
// 운영자(혹은 시스템)가 데이터를 변경할 때마다 한 줄 기록한다. 최근 500건 유지.
// 감사 로그 — 서버(D1.audit_log)가 source of truth.
// 동기 호출자(예: GRADE_PROMO 내부) 호환을 위해 log() 는 fire-and-forget 으로 서버 전송하고,
// 즉시 메모리 캐시에도 추가한다.
window.BGNJ_AUDIT = {
  _cache: [],
  log({ action, target, details } = {}) {
    const entry = {
      id: `audit-local-${Date.now()}-${Math.random().toString(36).slice(2,5)}`,
      action: String(action || '').trim(),
      target: String(target || ''),
      details: details || null,
      by: window.BGNJ_AUTH?._readCache?.()?.name || 'system',
      ts: new Date().toISOString(),
    };
    this._cache = [entry, ...this._cache].slice(0, 500);
    // 서버에 비동기 전송 — 관리자만(2026-12-02, 서버가 403). 회원 행동은 서버가 auditWrite 로 직접 남긴다.
    try {
      if (window.BGNJ_AUTH?._readCache?.()?.isAdmin) window.BGNJ_API.admin.audit.create({ action: entry.action, target: entry.target, details: entry.details })
        .catch(() => {});
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return entry;
  },
  async refresh({ limit = 200, search = '' } = {}) {
    try {
      const { log } = await window.BGNJ_API.admin.audit.list({ limit });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(log)) { try { console.warn('[BGNJ_AUDIT.refresh] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:2889 오류(무시하고 진행)', _e); } return this.list({ search, limit }); }
      this._cache = log.map((e) => ({
        id: e.id, action: e.action, target: e.target,
        details: e.details ?? _safeJson(e.details_json, null, 'audit_log.details_json'),
        by: e.actor || 'system', ts: e.ts || e.created_at,
      }));
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this.list({ search, limit });
  },
  list({ search = '', limit = 200 } = {}) {
    const all = this._cache.slice();
    if (!search) return all.slice(0, limit);
    const q = String(search).toLowerCase();
    return all.filter((e) =>
      String(e.action || '').toLowerCase().includes(q)
      || String(e.target || '').toLowerCase().includes(q)
      || String(e.by || '').toLowerCase().includes(q)
    ).slice(0, limit);
  },
  clear() { this._cache = []; },
};

// === 자동 등급 승격/강등(BGNJ_GRADE_PROMO) ===============================
// 활동을 종합한 다중 기준으로 사용자의 자격 등급을 평가.
// 운영자는 admin / wangsanam 등급은 자동 변경하지 않는다.
//
// 승급 기준 (모두 만족해야 자격):
//   posts            — 누적 게시글 수
//   comments         — 누적 댓글 수
//   visitsLast30Days — 최근 30일 방문 횟수 (BGNJ_VISITS 가 추적)
//   daysSinceSignup  — 가입 후 경과 일수
//   likesReceived    — 자기 글/댓글이 받은 좋아요 합계
//   activeDays       — 최근 30일 활동(글/댓글 작성)한 unique 일수
//   maxReports       — 이 값 미만의 신고 횟수만 자격 (이상이면 자격 박탈)
//
// 강제 강등: 신고가 REPORT_DEMOTE_THRESHOLD 이상이면 자격 무관 강제 member 로.
// v00.136 — 모든 등급(member 부터 wangsanam 까지) 자동 승급 기준 default 제공. 사용자 요청
// '회원등급에서 자동 승급기준을 모든 등급에 설정할 수 있게'. admin 은 운영자 보호 — 자동 승급 X.
window.BGNJ_GRADE_RULES = {
  // v00.137 — 투어/강연 참석은 OR 의미 → 단일 eventsAttended (= 투어 + 강연 합산) 으로 통합.
  // 사용자 의도 '투어 참석 횟수 or 강연 참석 횟수가 몇번인지가 중요'.
  member: {
    posts: 0, comments: 0,
    visitsLast30Days: 0, daysSinceSignup: 0,
    likesReceived: 0, activeDays: 0,
    eventsAttended: 0,
    maxReports: 5,
  },
  reader: {
    posts: 0, comments: 5,
    visitsLast30Days: 3, daysSinceSignup: 7,
    likesReceived: 0, activeDays: 2,
    eventsAttended: 0,
    maxReports: 3,
  },
  scholar: {
    posts: 3, comments: 15,
    visitsLast30Days: 10, daysSinceSignup: 30,
    likesReceived: 10, activeDays: 7,
    eventsAttended: 1,
    maxReports: 1,
  },
  wangsanam: {
    posts: 20, comments: 100,
    visitsLast30Days: 25, daysSinceSignup: 365,
    likesReceived: 100, activeDays: 20,
    eventsAttended: 5,
    maxReports: 1,
  },
};
const REPORT_DEMOTE_THRESHOLD = 5;  // 신고 5회 이상 → 강제 member 강등
// v00.136 — admin 만 자동 변경 보호 (사용자 요청 모든 등급 자동 승급 가능). wangsanam 도 자동 승급 가능.
const PROMOTION_PROTECTED = new Set(['admin']);

// 운영자 GUI 오버라이드(site_content_kv.gradeRules) 와 코드 default 를 머지해 effective 룰 반환.
// 각 등급마다 일부 필드만 오버라이드해도 나머지는 코드 default 를 유지.
// v00.136 — BGNJ_STORES.grades 의 모든 등급을 노출 (admin 은 자동 승급 안 되지만 GUI 표기만).
window.BGNJ_GRADE_RULES_EFFECTIVE = () => {
  const defaults = window.BGNJ_GRADE_RULES || {};
  const sc = (window.BGNJ_SITE_CONTENT?.get?.() || {}).gradeRules || {};
  const allGrades = (window.BGNJ_STORES?.grades || []).filter((g) => !PROMOTION_PROTECTED.has(g.id) && g.id !== 'guest');
  const merged = {};
  // BGNJ_STORES.grades 순서대로 (level asc) 추가. 기본값이 없으면 0 으로.
  const empty = { posts: 0, comments: 0, visitsLast30Days: 0, daysSinceSignup: 0, likesReceived: 0, activeDays: 0, eventsAttended: 0, maxReports: 999 };
  for (const g of allGrades) {
    const def = defaults[g.id] || empty;
    const override = (sc[g.id] && typeof sc[g.id] === 'object' && !Array.isArray(sc[g.id])) ? sc[g.id] : {};
    merged[g.id] = { ...empty, ...def, ...override };
  }
  return merged;
};

// === 방문 추적 (BGNJ_VISITS) =============================================
// localStorage 에 사용자별 최근 방문 timestamp 배열 저장. 30일 초과는 자동 만료.
// App init 또는 라우트 변경 시 record() 1회 호출.
window.BGNJ_VISITS = {
  _key(userId) { return `bgnj_visits_${userId}`; },
  record(userId) {
    if (!userId) return 0;
    try {
      const now = Date.now();
      const cutoff = now - 30 * 24 * 60 * 60 * 1000;
      const raw = JSON.parse(localStorage.getItem(this._key(userId)) || '[]');
      const arr = Array.isArray(raw) ? raw.filter((t) => Number(t) >= cutoff) : [];
      // 같은 날 첫 진입만 카운트 (하루에 여러 번 방문해도 +1)
      const today = new Date(now).toDateString();
      const lastDay = arr.length ? new Date(arr[arr.length - 1]).toDateString() : null;
      if (today !== lastDay) arr.push(now);
      localStorage.setItem(this._key(userId), JSON.stringify(arr));
      return arr.length;
    } catch { return 0; }
  },
  countLast30Days(userId) {
    if (!userId) return 0;
    try {
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const raw = JSON.parse(localStorage.getItem(this._key(userId)) || '[]');
      return Array.isArray(raw) ? raw.filter((t) => Number(t) >= cutoff).length : 0;
    } catch { return 0; }
  },
};

// v00.150 — 자동 승급/강등 auto-trigger 전역 OFF. 사용자 보고 '서버 업데이트하면 등급 초기화'.
// 원인: 매 post/comment 생성·삭제 마다 maybePromote/maybeDemote 가 호출되어
//   admin 이 manual 로 설정한 등급을 metrics 기준으로 재평가 → 자격 미달이면 자동 demote.
//   결과: admin manual 할당이 다음 사용자 활동에 의해 reset.
// 정책: 자동 트리거는 비활성. evaluate / reevaluateAll 은 admin 의 [재산정] 버튼이 명시 호출 시에만.
//   maybePromote / maybeDemote 은 자동 호출자에서는 noop, [재산정] 내부에서만 직접 호출.
window.BGNJ_AUTO_GRADE_DISABLED = true;

window.BGNJ_GRADE_PROMO = {
  // 서버 metrics 캐시 (v00.062) — prefetchServerMetrics 또는 fetchServerMetrics 호출 후 채워짐.
  // metrics(userId) 동기 함수가 이 캐시가 있으면 prefer.
  _serverCache: {},
  // 단일 사용자 서버 metrics 페치 + 캐시. 실패해도 throw 안 함.
  async fetchServerMetrics(userId) {
    try {
      const r = await window.BGNJ_API?.admin?.users?.metrics?.(userId);
      if (r && typeof r === 'object') {
        this._serverCache[userId] = { ...r, fetchedAt: Date.now() };
        return this._serverCache[userId];
      }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return null;
  },
  // v00.262.002 — H1 직렬 N+1 해소. 500명 회원 × ~100ms = 50s+ wall freeze 문제.
  // concurrency-limited 병렬화 (동시 8건). 서버 D1 read 부하도 OK 수준.
  async prefetchAllServerMetrics({ concurrency = 8 } = {}) {
    const users = (window.BGNJ_AUTH?._usersCache || []).filter((u) => u?.id);
    if (users.length === 0) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < users.length) {
        const u = users[cursor++];
        try { await this.fetchServerMetrics(u.id); }
        catch (e) { try { console.warn('[prefetchAllServerMetrics]', u.id, e); } catch (_e) { console.warn('[bgnj] data.js:3044 오류(무시하고 진행)', _e); } }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, users.length) }, () => worker()));
  },
  // 사용자 측정치 — 서버 캐시 prefer, 없으면 클라이언트 best-effort.
  metrics(userId) {
    const a = window.BGNJ_AUTH.getActivity(userId) || {};
    const users = (window.BGNJ_AUTH._usersCache || []);
    const user = users.find((u) => u.id === userId) || {};
    const createdAt = user.createdAt || user.created_at;
    const signupTime = createdAt ? new Date(createdAt).getTime() : Date.now();
    const daysSinceSignup = Math.max(0, Math.floor((Date.now() - signupTime) / (24 * 60 * 60 * 1000)));
    const userPosts = Array.isArray(a.posts) ? a.posts : [];
    const dayKey = (d) => { try { return new Date(d).toDateString(); } catch { return null; } };
    const activeDaysSet = new Set(userPosts.map((p) => dayKey(p.date || p.createdAt)).filter(Boolean));
    // 클라이언트 best-effort.
    let likesReceived = 0;
    try {
      (window.BGNJ_COMMUNITY?.listPosts?.() || [])
        .filter((p) => p.authorId === userId)
        .forEach((p) => { likesReceived += Array.isArray(p.likes) ? p.likes.length : 0; });
    } catch (_e) { console.warn('[bgnj] data.js:3066 오류(무시하고 진행)', _e); }
    let reportCount = 0;
    try {
      const reports = window.BGNJ_COMMUNITY?._reports || [];
      reportCount = reports.filter((r) => r && (r.targetUserId === userId || r.target_user_id === userId)).length;
    } catch (_e) { console.warn('[bgnj] data.js:3071 오류(무시하고 진행)', _e); }
    // 서버 metrics 가 캐시되어 있으면 정확값 우선 사용.
    // v00.136 — toursAttended / lecturesAttended 포함 (서버 only 정확값, 폴백 0).
    const sv = this._serverCache[userId];
    return {
      posts:               sv?.posts        ?? (a.postCount || 0),
      comments:            sv?.comments     ?? (a.commentCount || 0),
      visitsLast30Days:    window.BGNJ_VISITS?.countLast30Days?.(userId) || 0,
      daysSinceSignup:     sv?.daysSinceSignup ?? daysSinceSignup,
      likesReceived:       sv?.likesReceived ?? likesReceived,
      activeDays:          activeDaysSet.size,
      reportCount:         sv?.reportCount  ?? reportCount,
      // v00.137 — 투어 + 강연 참석 합산 (사용자 의도 OR 통합).
      eventsAttended:      (sv?.toursAttended ?? 0) + (sv?.lecturesAttended ?? 0),
      _source:             sv ? 'server' : 'client',
    };
  },
  evaluate(userId) {
    const m = this.metrics(userId);
    if (!m) return null;
    // 강제 강등 — 신고 임계 초과면 자격 무관 member.
    if (m.reportCount >= REPORT_DEMOTE_THRESHOLD) return 'member';
    // v00.136 — 등급을 level asc 정렬 후 평가. 가장 높은 자격 등급이 최종 qualified.
    // (Object 순서가 신뢰 불가한 환경 + 사용자 추가 등급 대비 안전한 명시 sort.)
    let qualified = 'member';
    const rules = window.BGNJ_GRADE_RULES_EFFECTIVE();
    const grades = (window.BGNJ_STORES?.grades || []).slice().sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
    for (const g of grades) {
      const rule = rules[g.id];
      if (!rule) continue;
      const ok = (m.posts >= (rule.posts || 0))
        && (m.comments >= (rule.comments || 0))
        && (m.visitsLast30Days >= (rule.visitsLast30Days || 0))
        && (m.daysSinceSignup >= (rule.daysSinceSignup || 0))
        && (m.likesReceived >= (rule.likesReceived || 0))
        && (m.activeDays >= (rule.activeDays || 0))
        // v00.137 — 행사 참석 합산 (투어 + 강연, 노쇼 제외). OR 의미.
        && (m.eventsAttended >= (rule.eventsAttended || 0))
        && (m.reportCount < (rule.maxReports ?? Infinity));
      if (ok) qualified = g.id;
    }
    return qualified;
  },
  // 사용자 행동 후 호출 — 새 등급이 더 높을 때만 승격. async setGrade 는 fire-and-forget.
  // 승급 발생 시 본인에게 알림 발송 (강등에도 동일).
  maybePromote(userId) {
    const users = window.BGNJ_AUTH?._usersCache || [];
    const user = users.find((u) => u.id === userId);
    if (!user) return null;
    if (user.isAdmin) return null;
    if (PROMOTION_PROTECTED.has(user.gradeId)) return null;
    const grades = window.BGNJ_STORES.grades || [];
    const currentLv = grades.find((g) => g.id === user.gradeId)?.level ?? 0;
    const targetId = this.evaluate(userId);
    const targetLv = grades.find((g) => g.id === targetId)?.level ?? 0;
    if (targetLv <= currentLv) return null;
    // v00.294.009 — 등급은 게시판 읽기·쓰기 권한의 기준이다. 서버 반영이 실패하면
    // 감사 로그에는 '승급/강등함' 이 남는데 실제 권한은 그대로라 기록과 현실이 어긋난다.
    // 자동 처리라 사용자에게 띄울 자리는 없지만, 최소한 진단은 남긴다.
    try {
      window.BGNJ_AUTH.setGrade(userId, targetId)?.catch?.((e) => {
        console.warn('[BGNJ_GRADE_PROMO] 등급 서버 반영 실패:', userId, targetId, e?.message || e);
      });
    } catch (e) { console.warn('[BGNJ_GRADE_PROMO] 등급 변경 호출 실패:', userId, targetId, e?.message || e); }
    window.BGNJ_AUDIT?.log({
      action: 'grade.auto_promote',
      target: `user:${userId}`,
      details: { from: user.gradeId, to: targetId },
    });
    // v00.314 — 화면에서 알림을 만들 수 없다(addNotification 은 no-op 이었다).
    //   등급 변경 알림은 워커의 handleAdminUserPatch 가 등급이 실제로 바뀔 때 만든다.
    //   ⚠ 지금까지는 양쪽 어디도 안 만들고 있었다 — 버전 기록만 '알림 발송' 이라 적혀 있었다.
    return targetId;
  },
  maybeDemote(userId) {
    const users = window.BGNJ_AUTH?._usersCache || [];
    const user = users.find((u) => u.id === userId);
    if (!user) return null;
    if (user.isAdmin) return null;
    if (PROMOTION_PROTECTED.has(user.gradeId)) return null;
    const grades = window.BGNJ_STORES.grades || [];
    const currentLv = grades.find((g) => g.id === user.gradeId)?.level ?? 0;
    const targetId = this.evaluate(userId);
    const targetLv = grades.find((g) => g.id === targetId)?.level ?? 0;
    if (targetLv >= currentLv) return null;
    // v00.294.009 — 등급은 게시판 읽기·쓰기 권한의 기준이다. 서버 반영이 실패하면
    // 감사 로그에는 '승급/강등함' 이 남는데 실제 권한은 그대로라 기록과 현실이 어긋난다.
    // 자동 처리라 사용자에게 띄울 자리는 없지만, 최소한 진단은 남긴다.
    try {
      window.BGNJ_AUTH.setGrade(userId, targetId)?.catch?.((e) => {
        console.warn('[BGNJ_GRADE_PROMO] 등급 서버 반영 실패:', userId, targetId, e?.message || e);
      });
    } catch (e) { console.warn('[BGNJ_GRADE_PROMO] 등급 변경 호출 실패:', userId, targetId, e?.message || e); }
    window.BGNJ_AUDIT?.log({
      action: 'grade.auto_demote',
      target: `user:${userId}`,
      details: { from: user.gradeId, to: targetId },
      by: 'system',
    });
    // v00.314 — 강등 알림도 워커가 만든다(등급이 실제로 바뀐 자리에서).
    return targetId;
  },
  // 모든 회원에 대해 활동 기반 등급 재산정 — 관리자 패널 일괄 작업용.
  reevaluateAll() {
    const summary = { promoted: 0, demoted: 0 };
    const users = window.BGNJ_AUTH?._usersCache || [];
    users.forEach((u) => {
      if (u.isAdmin) return;
      if (PROMOTION_PROTECTED.has(u.gradeId)) return;
      if (this.maybePromote(u.id)) summary.promoted++;
      else if (this.maybeDemote(u.id)) summary.demoted++;
    });
    return summary;
  },
};

// === 사이트 콘텐츠(BGNJ_SITE_CONTENT) helper =============================
// 서버(D1.site_content_kv)가 source of truth. 페이지 진입 시 1회 refresh() 로 메모리 캐시 채움.
// `get()` 은 동기 read 호환 — 캐시가 비어있으면 기본값만 반환.
window.BGNJ_SITE_CONTENT = {
  defaults: DEFAULT_SITE_CONTENT,
  _cache: {},
  async refresh() {
    try {
      const { siteContent } = await window.BGNJ_API.siteContent.get();
      // v00.231 — 데이터-사라짐 방어: 비-객체 응답이면 캐시 보존 (히어로 텍스트·footer·lecturePages 커버 등 사이트 전반 콘텐츠).
      if (!siteContent || typeof siteContent !== 'object') { try { console.warn('[BGNJ_SITE_CONTENT.refresh] non-object — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:3206 오류(무시하고 진행)', _e); } return this.get(); }
      this._cache = siteContent;
      this.applyHead();
      try { window.dispatchEvent(new CustomEvent('bgnj-site-content-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:3209)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this.get();
  },
  get() {
    const stored = this._cache || {};
    const merged = {};
    for (const key of Object.keys(DEFAULT_SITE_CONTENT)) {
      const def = DEFAULT_SITE_CONTENT[key];
      const sv = stored[key];
      if (Array.isArray(def)) {
        // 배열형 섹션(예: recommendations) — 통째로 교체. 잘못된 형태는 기본값 폴백.
        merged[key] = Array.isArray(sv) ? sv : def;
      } else if (def && typeof def === 'object') {
        merged[key] = { ...def, ...((sv && typeof sv === 'object' && !Array.isArray(sv)) ? sv : {}) };
      } else {
        merged[key] = sv !== undefined ? sv : def;
      }
    }
    // v00.277 — DEFAULT_SITE_CONTENT 에 없는 서버 섹션(예: hangyeon)도 그대로 노출.
    // (이전엔 기본값 키만 반환해 신규 섹션 데이터가 통째로 누락됐음)
    for (const key of Object.keys(stored)) {
      if (!(key in merged)) merged[key] = stored[key];
    }
    return merged;
  },
  async saveSection(section, value) {
    const def = DEFAULT_SITE_CONTENT[section];
    let data;
    if (Array.isArray(def)) {
      // 배열 섹션은 patch merge 가 의미 없음 — value 가 배열이면 통째로 교체.
      data = Array.isArray(value) ? value.slice() : [];
    } else {
      const cur = (this._cache[section] && typeof this._cache[section] === 'object' && !Array.isArray(this._cache[section])) ? this._cache[section] : {};
      data = { ...cur, ...value };
    }
    await window.BGNJ_API.siteContent.saveSection(section, data);
    this._cache = { ...this._cache, [section]: data };
    this.applyHead();
    return this.get();
  },
  async resetSection(section) {
    // 서버에서 빈 객체로 덮어 사용자 편집값을 비움 → 기본값이 다시 노출됨.
    await window.BGNJ_API.siteContent.saveSection(section, {});
    const next = { ...this._cache };
    delete next[section];
    this._cache = next;
    this.applyHead();
    return this.get();
  },
  // <head>의 favicon, OG/description 메타를 현재 siteContent로 덮어쓴다.
  // 페이지 로드 시 1회 + 관리자 저장 시 호출.
  applyHead() {
    if (typeof document === 'undefined') return;
    const sc = this.get();
    try {
      // favicon
      const fav = sc.branding?.faviconDataUri;
      if (fav) {
        let link = document.querySelector("link[rel~='icon']");
        if (!link) {
          link = document.createElement('link');
          link.setAttribute('rel', 'icon');
          document.head.appendChild(link);
        }
        link.setAttribute('href', fav);
      }
      // title + description
      if (sc.og?.title) document.title = sc.og.title;
      const setMeta = (selector, attr, value) => {
        if (!value) return;
        let el = document.querySelector(selector);
        if (!el) {
          el = document.createElement('meta');
          const [, key, val] = selector.match(/\[(\w+)="([^"]+)"\]/) || [];
          if (key && val) el.setAttribute(key, val);
          document.head.appendChild(el);
        }
        el.setAttribute(attr, value);
      };
      setMeta('meta[name="description"]', 'content', sc.og?.description);
      setMeta('meta[property="og:title"]', 'content', sc.og?.title);
      setMeta('meta[property="og:description"]', 'content', sc.og?.description);
      if (sc.og?.imageDataUri) setMeta('meta[property="og:image"]', 'content', sc.og.imageDataUri);
      // v00.196 — 사용자 요청 '구글/네이버 등 서치 콘솔 입력'. 검증 meta 자동 주입.
      // sc.searchConsole = { google, naver, bing, yandex, sitemapUrl, lastUpdated }
      const sCon = sc.searchConsole || {};
      if (sCon.google) setMeta('meta[name="google-site-verification"]', 'content', sCon.google);
      if (sCon.naver) setMeta('meta[name="naver-site-verification"]', 'content', sCon.naver);
      if (sCon.bing) setMeta('meta[name="msvalidate.01"]', 'content', sCon.bing);
      if (sCon.yandex) setMeta('meta[name="yandex-verification"]', 'content', sCon.yandex);
    } catch (_e) { console.warn('[bgnj] 문서 제목 (data.js:3300)', _e); }
  },
};
// 페이지 로드 직후 한 번 적용
try { window.BGNJ_SITE_CONTENT.applyHead(); } catch (_e) { console.warn('[bgnj] data.js:3304 오류(무시하고 진행)', _e); }

// === 책 카탈로그(BGNJ_BOOKS) helper =======================================
// 다양한 책을 관리하고 표지(PNG)/본문 미리보기(PDF)를 dataURI로 보관한다.
// 책마다 독립된 reviews 배열을 갖는다 — 기존 BGNJ_BOOK_ORDERS의 글로벌 리뷰와 별개.
// === 도서 세일 · 표시 가격(BGNJ_BOOK_PRICE) ================================
// v00.295 — 사용자 요청: 전 도서 10% 세일, 택배비는 책값에 포함, 인터넷북(전자책)은 할인 제외.
// 정가는 D1 의 price_kr 그대로 두고 '얼마에 판다' 만 여기서 계산한다.
// 세일을 내리면(bookSale.enabled=false) 정가가 그대로 다시 판매가가 된다 — 되돌릴 것이 없다.
window.BGNJ_BOOK_SALE = function () {
  const d = DEFAULT_SITE_CONTENT.bookSale;
  try {
    const o = (window.BGNJ_SITE_CONTENT?.get?.() || {}).bookSale;
    return (o && typeof o === 'object') ? { ...d, ...o } : d;
  } catch (_e) {
    console.warn('[bgnj] 도서 세일 설정 읽기 실패 — 코드 기본값으로 진행 (data.js)', _e);
    return d;
  }
};

// 책 한 권의 표시 가격 → { list: 정가, sale: 판매가, isSale, percent }
// version: 'KR' | 'EN'. 할인 대상이 아니면 list === sale 이고 isSale 은 false.
window.BGNJ_BOOK_PRICE = function (book, version) {
  const list = Number((version === 'EN' ? book?.priceEN : book?.priceKR) || 0);
  const cfg = window.BGNJ_BOOK_SALE();
  const isEbook = String(book?.title || '').includes('전자책');
  const excluded = !cfg.enabled
    || !(list > 0)
    || isEbook
    || (Array.isArray(cfg.excludeIds) && cfg.excludeIds.some((id) => String(id) === String(book?.id)));
  if (excluded) return { list, sale: list, isSale: false, percent: 0 };
  const pct = Number(cfg.percent) || 0;
  // 10원 단위 내림 — 끝수가 남으면 계좌이체 금액이 지저분해진다.
  const sale = Math.floor((list * (100 - pct)) / 100 / 10) * 10;
  return { list, sale, isSale: sale < list, percent: pct };
};

// 배송비. shippingIncluded 면 책값에 포함이므로 언제나 0.
window.BGNJ_BOOK_SHIPPING = function (subtotal) {
  if (window.BGNJ_BOOK_SALE().shippingIncluded) return 0;
  return Number(subtotal || 0) >= 30000 ? 0 : 3000;
};

// === 책 카탈로그(BGNJ_BOOKS) — 서버(D1.books) source of truth =============
window.BGNJ_BOOKS = {
  _books: [],
  // v00.074 audit fix — DB 컬럼 (cover_key / pdf_key / is_primary / sort_order) 을 정확히 읽음.
  // 이전엔 r.cover_url / r.primary / r.display_order 같은 존재하지 않는 키를 읽어 항상 undefined → silent 누락.
  _toBook(r) {
    return {
      id: r.id, slug: r.slug || r.id, title: r.title, subtitle: r.subtitle,
      author: r.author, publisher: r.publisher, pages: r.pages, isbn: r.isbn,
      priceKR: r.price_kr || r.priceKR || 0, priceEN: r.price_en || r.priceEN || 0,
      desc: r.description || r.desc, intro: r.intro,
      chapters: typeof r.chapters_json === 'string' ? _safeJson(r.chapters_json, [], 'books.chapters_json') : (r.chapters || []),
      authorBio: r.author_bio || r.authorBio,
      coverDataUri: r.cover_key || r.cover_url || r.coverDataUri || '',
      pdfPreviewDataUri: r.pdf_key || r.pdf_preview_url || r.pdfPreviewDataUri || '',
      badges: typeof r.badges_json === 'string' ? _safeJson(r.badges_json, [], 'books.badges_json') : (r.badges || []),
      status: r.status || 'published',
      publishedAt: r.published_at || r.publishedAt,
      primary: !!(r.is_primary || r.primary),
      order: r.sort_order ?? r.display_order ?? r.order ?? 0,
      createdAt: r.created_at || r.createdAt,
      updatedAt: r.updated_at || r.updatedAt,
      reviews: [],
    };
  },
  // v00.074 — 클라이언트 필드명 → 워커 필드명 변환. UI 측 코드 무수정 유지.
  _toBookPayload(payload = {}) {
    const out = { ...payload };
    if ('coverDataUri' in out) { out.coverKey = out.coverDataUri; delete out.coverDataUri; }
    if ('pdfPreviewDataUri' in out) { out.pdfKey = out.pdfPreviewDataUri; delete out.pdfPreviewDataUri; }
    if ('primary' in out) { out.isPrimary = !!out.primary; delete out.primary; }
    if ('order' in out) { out.sortOrder = Number(out.order) || 0; delete out.order; }
    return out;
  },
  // v00.132 — { admin: true } 옵션 시 draft 포함 전체. 기본은 published 만 (공개 페이지 호환).
  async refresh({ admin } = {}) {
    try {
      const { books } = await window.BGNJ_API.books.list({ includeAll: !!admin });
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(books)) { try { console.warn('[BGNJ_BOOKS.refresh] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:3348 오류(무시하고 진행)', _e); } return this._books.slice(); }
      this._books = books.map((b) => this._toBook(b));
      try { window.dispatchEvent(new CustomEvent('bgnj-books-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:3350)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._books.slice();
  },
  list({ status } = {}) {
    const all = this._books.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (status) return all.filter((b) => (b.status || 'published') === status);
    return all;
  },
  get(id) {
    if (!id) return null;
    return this._books.find((b) => b.id === id) || null;
  },
  primary() {
    const books = this.list();
    return books.find((b) => b.primary && (b.status || 'published') === 'published')
      || books.find((b) => (b.status || 'published') === 'published')
      || null;
  },
  // v00.132 — admin: true 로 refresh (draft 포함). 이전엔 published 만 받아서 새 draft 책이
  // get(res.id) 에서 누락되어 'create returns null' → addBook alert '서버 응답 없음' 버그.
  async create(payload = {}) {
    const res = await window.BGNJ_API.books.create(this._toBookPayload(payload));
    await this.refresh({ admin: true });
    // 만약 admin refresh 도 못 가져오면 get(res.id) 로 직접 fetch.
    if (res?.id) {
      const fromCache = this.get(res.id);
      if (fromCache) return fromCache;
      try {
        const direct = await window.BGNJ_API.books.get(res.id);
        return direct?.book ? this._toBook(direct.book) : { id: res.id, ...payload };
      } catch {
        return { id: res.id, ...payload };
      }
    }
    return null;
  },
  async update(id, patch = {}) {
    await window.BGNJ_API.books.update(id, this._toBookPayload(patch));
    await this.refresh({ admin: true });
    return this.get(id);
  },
  async remove(id) {
    await window.BGNJ_API.books.remove(id);
    await this.refresh({ admin: true });
  },
  async reorder(ids) {
    // v00.074 — 워커는 sortOrder 를 기대. _toBookPayload 가 변환.
    await Promise.all(ids.map((id, i) => window.BGNJ_API.books.update(id, this._toBookPayload({ order: i }))));
    await this.refresh({ admin: true });
  },
  // 책별 리뷰는 BGNJ_BOOK_ORDERS 측에서도 관리. 여기선 위임.
  async addReview(id, payload) {
    return window.BGNJ_BOOK_ORDERS.addReview({ userId: payload.userId, rating: payload.rating, text: payload.text });
  },
  async removeReview(_id, reviewId) {
    return window.BGNJ_BOOK_ORDERS.deleteReview(reviewId);
  },
};

// === BGNJ_MEDIA — R2 업로드 헬퍼 (v00.080) ==============================
// 워커 endpoint: POST /api/media/upload (admin) + GET /api/media/:key (public).
// 사용:
//   const { key, url } = await window.BGNJ_MEDIA.uploadFile(file, { folder: 'og', maxBytes: 1.5 * 1024 * 1024 });
//   admin 이 업로드한 dataURI 인라인 대신 url 만 site_content_kv 등에 저장.
// 폴더 명세:
//   og / logos / auth / tour-covers / lecture-covers / book-covers / book-pdfs
// 폴백: 업로드 실패(권한/크기/네트워크) 시 throw → 호출자가 dataURI fallback 또는 사용자 메시지로 처리.
window.BGNJ_MEDIA = {
  errorMessage(name, err) {
    if (err?.status === 401) return `'${name}'을(를) 올리기 전에 로그인이 만료되었습니다. 작성한 내용은 그대로 두고 다시 로그인한 뒤 사진을 선택해 주세요.`;
    if (err?.status === 403) return `'${name}'을(를) 올릴 권한이 없습니다. 계정과 게시판 권한을 확인해 주세요.`;
    if (err?.kind === 'timeout' || err?.kind === 'network') return `'${name}' 업로드가 완료되지 않았습니다. 인터넷 연결을 확인하고 다시 선택해 주세요. 작성한 내용은 유지됩니다.`;
    return `'${name}' 업로드 실패: ${err?.message || '파일을 확인하고 다시 선택해 주세요.'}`;
  },
  async uploadFile(file, { folder = 'uploads', maxBytes = 5 * 1024 * 1024 } = {}) {
    if (!file) throw new Error('파일이 없습니다.');
    // 직접 uploadFile을 쓰는 이미지 슬롯도 같은 변환 관문을 통과한다.
    const wasHeic = window.BGNJ_IMAGE_SHRINK.isHeicFile(file);
    file = await window.BGNJ_IMAGE_SHRINK.prepareFile(file);
    if (wasHeic || (window.BGNJ_IMAGE_SHRINK.isImageFile(file) && file.size > maxBytes)) {
      file = await window.BGNJ_IMAGE_SHRINK.maybeShrinkOne(file, { limitBytes: maxBytes });
      if (!file) throw new Error('선택한 사진을 업로드 한도 안으로 줄이지 못했습니다. 크기를 줄여 다시 선택해 주세요.');
    }
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    if (!/^(jpe?g|png|gif|webp|svg|avif|pdf|txt|csv|docx?|xlsx?|pptx?|hwpx?|mp4|webm|mp3|wav|m4a|zip)$/.test(ext)) {
      throw new Error(`지원하지 않는 파일 형식입니다 (.${ext || '?'}). JPG·PNG 또는 지원되는 문서 파일을 선택해 주세요.`);
    }
    if (file.size > maxBytes) {
      throw new Error(`파일이 너무 큽니다 (${(file.size / 1024 / 1024).toFixed(1)}MB > ${(maxBytes / 1024 / 1024).toFixed(1)}MB).`);
    }
    const res = await window.BGNJ_API.media.upload(file, { folder });
    if (!res?.url) throw new Error('업로드 응답 형식이 올바르지 않습니다.');
    return { ...res, file }; // 변환된 이름·MIME·용량을 첨부 메타데이터에도 사용한다.
  },
  // 키만 저장된 옛 데이터를 라이브 URL 로 변환. dataURI / 절대 URL 은 그대로 통과.
  resolveUrl(keyOrUrlOrDataUri) {
    const v = String(keyOrUrlOrDataUri || '');
    if (!v) return '';
    if (v.startsWith('data:') || v.startsWith('http://') || v.startsWith('https://')) return v;
    return window.BGNJ_API.media.url(v);
  },
};

// === 약관 / 개인정보 처리방침(BGNJ_LEGAL) helper ==========================
// 서버(D1.legal_docs)가 source of truth. 로컬은 첫 페인트용 메모리 캐시.
window.BGNJ_LEGAL = {
  _cache: {},
  async refresh(slug) {
    try {
      const { doc } = await window.BGNJ_API.legal.get(slug);
      if (doc) this._cache[slug] = { title: doc.title, body: doc.body, updatedAt: doc.updated_at };
      else delete this._cache[slug];
      return this._cache[slug] || null;
    } catch { return this._cache[slug] || null; }
  },
  get(slug) { return this._cache[slug] || null; },
  async save(slug, payload) {
    const next = { title: payload.title || slug, body: payload.body || '' };
    await window.BGNJ_API.legal.put(slug, next);
    this._cache[slug] = { ...next, updatedAt: new Date().toISOString() };
    // v00.142 — 다른 탭/창의 LegalPage 자동 갱신.
    try { window.BGNJ_BROADCAST?.publish?.('legal'); } catch (_e) { console.warn('[bgnj] data.js:3455 오류(무시하고 진행)', _e); }
    try { window.dispatchEvent(new CustomEvent('bgnj-legal-refresh', { detail: { slug } })); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:3456)', _e); }
    return this._cache[slug];
  },
  listSlugs() { return ['privacy', 'terms']; },
};

// === FAQ(BGNJ_FAQ) helper ================================================
// 서버(D1.faqs)가 source of truth. 메모리 캐시는 동기 read 호환용.
window.BGNJ_FAQ = {
  _cache: [],
  async refresh({ admin } = {}) {
    try {
      const { faqs } = admin
        ? await window.BGNJ_API.faqs.adminList()
        : await window.BGNJ_API.faqs.list();
      // v00.231 — 데이터-사라짐 방어.
      if (!Array.isArray(faqs)) { try { console.warn('[BGNJ_FAQ.refresh] non-array — cache preserved'); } catch (_e) { console.warn('[bgnj] data.js:3472 오류(무시하고 진행)', _e); } return this._cache.slice(); }
      this._cache = faqs.map((f) => ({
        id: f.id, question: f.question, answer: f.answer,
        category: f.category || '일반',
        order: f.display_order ?? 0,
        hidden: !!f.hidden,
      }));
      try { window.dispatchEvent(new CustomEvent('bgnj-faqs-refresh')); } catch (_e) { console.warn('[bgnj] 이벤트 발신 실패는 무시해도 된다 (data.js:3479)', _e); }
    } catch (e) { console.warn("[BGNJ] 서버 조회 실패 — 기존 캐시 유지:", e?.message || e); }
    return this._cache.slice();
  },
  listAll() { return this._cache.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)); },
  listCategories() {
    const set = new Set(this.listAll().map((f) => f.category || '일반'));
    return ['전체', ...Array.from(set)];
  },
  search(query, category) {
    const q = String(query || '').trim().toLowerCase();
    return this.listAll().filter((f) => {
      if (category && category !== '전체' && (f.category || '일반') !== category) return false;
      if (!q) return true;
      return String(f.question || '').toLowerCase().includes(q)
        || String(f.answer || '').toLowerCase().includes(q);
    });
  },
  async add(payload) {
    const next = {
      question: String(payload.question || '').trim(),
      answer: String(payload.answer || '').trim(),
      category: String(payload.category || '일반').trim() || '일반',
      order: typeof payload.order === 'number' ? payload.order : this._cache.length,
    };
    if (!next.question || !next.answer) return null;
    const { id } = await window.BGNJ_API.faqs.create(next);
    await this.refresh({ admin: true });
    return this._cache.find((f) => f.id === id) || null;
  },
  async update(id, patch) {
    await window.BGNJ_API.faqs.update(id, patch);
    await this.refresh({ admin: true });
    return this._cache.find((f) => f.id === id) || null;
  },
  async remove(id) {
    await window.BGNJ_API.faqs.remove(id);
    await this.refresh({ admin: true });
  },
  async reorder(id, dir) {
    const list = this.listAll();
    const idx = list.findIndex((f) => f.id === id);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= list.length) return;
    const a = list[idx], b = list[j];
    await Promise.all([
      window.BGNJ_API.faqs.update(a.id, { order: j }),
      window.BGNJ_API.faqs.update(b.id, { order: idx }),
    ]);
    await this.refresh({ admin: true });
  },
};

// 사용자 등급 레벨 계산
window.BGNJ_USER_LEVEL = (user) => {
  if (!user) return 0;
  if (user.isAdmin) return 100;
  const g = window.BGNJ_STORES.grades.find(x => x.id === user.gradeId);
  return g ? g.level : 10;
};

// 사용자 등급 메타 (label / color / level) 반환
window.BGNJ_USER_GRADE = (user) => {
  if (!user) return null;
  const grades = window.BGNJ_STORES.grades || [];
  if (user.isAdmin) return grades.find(g => g.id === 'admin') || null;
  return grades.find(g => g.id === user.gradeId) || null;
};

// 작성자 식별자(id / 이름 / 이메일) 중 가능한 것으로 등급을 찾아 반환
// v00.049: BGNJ_AUTH.listUsers() (서버 캐시) 만 참조. 시드 폴백 제거.
window.BGNJ_AUTHOR_GRADE = ({ authorId, author, authorEmail } = {}) => {
  const users = (window.BGNJ_AUTH?.listUsers?.() || []);
  const found = users.find((u) =>
    (authorId && u.id === authorId) ||
    (authorEmail && u.email === authorEmail) ||
    (author && u.name === author)
  );
  return found ? window.BGNJ_USER_GRADE(found) : null;
};

window.BANGINOJA_DATA = {
  notices: [
    { id: 1, tag: "공지", title: "2026년 상반기 궁궐 답사 프로그램 접수 개시", date: "2026.04.18", pinned: true },
    { id: 2, tag: "안내", title: "『왕의길』 영문판 출간 예정 — 4월 30일", date: "2026.04.15", pinned: true },
    { id: 3, tag: "이벤트", title: "창덕궁 후원 야간 답사 — 선착순 30명", date: "2026.04.10" },
    { id: 4, tag: "공지", title: "커뮤니티 등급제 개편 안내", date: "2026.04.03" },
    { id: 5, tag: "공지", title: "뱅기노자 칼럼 정기 연재 재개", date: "2026.03.28" },
  ],
  columns: [
    { id: 1, title: "왕의 자리 뒤에는 무엇이 있었는가", excerpt: "어좌 뒤 병풍은 단순한 장식이 아니다. 왕의 자리 뒤에 펼쳐진 우주관이며, 동시에 통치의 질서였다.", date: "2026.04.16", readTime: "8분", category: "왕의 미학" },
    { id: 2, title: "세종의 침묵, 정조의 질문", excerpt: "두 임금의 대화법은 전혀 달랐다. 그러나 공통점이 하나 있었으니, 묻는 자리에 오래 머물렀다는 점이다.", date: "2026.04.09", readTime: "12분", category: "군주의 언어" },
    { id: 3, title: "궁궐은 왜 비대칭인가", excerpt: "경복궁은 완벽한 좌우대칭을 피한다. 그 어긋남 속에 조선이 생각한 완전함이 있다.", date: "2026.04.02", readTime: "6분", category: "공간의 철학" },
    { id: 4, title: "해와 달이 동시에 뜨는 이유", excerpt: "자연에서는 불가능하다. 그러나 왕의 뒤에서는 매일 그러했다. 그 이유를 묻지 않는 시대는 지났다.", date: "2026.03.26", readTime: "10분", category: "왕의 미학" },
    { id: 5, title: "길이라는 말의 무게", excerpt: "왕의 길. 이 세 글자는 도덕적 선언이자 실천의 지도였다. 오늘의 우리에게 남은 길은 무엇인가.", date: "2026.03.19", readTime: "14분", category: "현대의 독법" },
    { id: 6, title: "어좌는 어디를 바라보는가", excerpt: "남향이라는 답은 절반만 맞다. 왕의 시선은 자연을 향하지 않았다. 그것은 백성을 향한 각도였다.", date: "2026.03.12", readTime: "9분", category: "공간의 철학" },
  ],
  tours: [
    { id: 1, title: "경복궁 — 권력의 좌표를 읽다", duration: "3시간", group: "12인 이하", price: "85,000원", priceNumber: 85000, capacity: 12, startsAt: "2026-05-04T10:00:00+09:00", durationMinutes: 180, next: "2026.05.04 · 토", level: "입문", desc: "근정전부터 경회루까지, 조선 건국의 설계도를 공간으로 따라갑니다." },
    { id: 2, title: "창덕궁 후원 — 왕의 사유", duration: "4시간", group: "8인 이하", price: "130,000원", priceNumber: 130000, capacity: 8, startsAt: "2026-05-11T18:00:00+09:00", durationMinutes: 240, next: "2026.05.11 · 토", level: "심화", desc: "공적 공간 너머, 왕이 스스로를 마주하던 자리. 야간 답사 한정." },
    { id: 3, title: "종묘 — 침묵의 건축", duration: "2.5시간", group: "15인 이하", price: "70,000원", priceNumber: 70000, capacity: 15, startsAt: "2026-05-18T10:00:00+09:00", durationMinutes: 150, next: "2026.05.18 · 일", level: "입문", desc: "세계에서 가장 긴 목조 건축이 왜 비어 있어야 했는가." },
    { id: 4, title: "수원 화성 — 정조의 기획", duration: "5시간", group: "10인 이하", price: "150,000원", priceNumber: 150000, capacity: 10, startsAt: "2026-05-25T09:00:00+09:00", durationMinutes: 300, next: "2026.05.25 · 토", level: "심화", desc: "개혁 군주가 남긴 도시. 근대 이전의 가장 급진적 실험." },
  ],
  lectures: [
    { id: 1, title: "왕사남 월간 공개 강연", topic: "왕의 자리는 어떻게 설계되었는가", venue: "서울 종로 강연실", next: "2026.05.02 · 토 19:00", startsAt: "2026-05-02T19:00:00+09:00", durationMinutes: 90, capacity: 30, price: 0, host: "뱅기노자", seats: "잔여 18석", note: "왕권, 공간, 상징 체계를 입문자 관점에서 풀어냅니다." },
    { id: 2, title: "왕사남 심화 강연", topic: "세종의 침묵과 정조의 질문", venue: "온라인 라이브", next: "2026.05.09 · 토 20:00", startsAt: "2026-05-09T20:00:00+09:00", durationMinutes: 120, capacity: 60, price: 20000, host: "뱅기노자", seats: "잔여 42석", note: "실록 문장을 중심으로 두 군주의 사고법을 비교합니다." },
    { id: 3, title: "왕사남 현장 강연", topic: "창덕궁 후원과 왕의 사유", venue: "창덕궁 권역", next: "2026.05.16 · 토 18:30", startsAt: "2026-05-16T18:30:00+09:00", durationMinutes: 150, capacity: 20, price: 50000, host: "왕사남 팀", seats: "대기 접수", note: "답사와 강연이 결합된 현장형 프로그램입니다." },
  ],
  posts: DEFAULT_COMMUNITY_POSTS.map((post) => ({ ...post })),
  partners: [
    { name: "국립고궁박물관", type: "문화기관", note: "공동 기획전" },
    { name: "한국고전번역원", type: "학술기관", note: "사료 번역 자문" },
    { name: "문화재청", type: "공공기관", note: "답사 프로그램 협약" },
    { name: "성균관대 유학동양학과", type: "학술기관", note: "연구 파트너" },
    { name: "교보문고", type: "유통", note: "『왕의길』 공식 판매" },
    { name: "아트인문학", type: "미디어", note: "칼럼 연재" },
  ],
  book: {
    title: "왕의길",
    subtitle: "다섯 봉우리 아래 읽는 조선",
    author: "뱅기노자",
    publisher: "뱅기노자 프레스",
    pages: 412,
    isbn: "979-11-000-0000-0",
    priceKR: 28000,
    priceEN: 35000,
    desc: "왕의 자리에 선 자는 누구인가. 그 자리에서 무엇을 보았으며, 어떤 질문을 견뎠는가. 뱅기노자가 15년간 쌓아올린 궁궐 답사와 실록 독해의 결실을 한 권으로 엮는다. 왕의 자리가 아니라 왕이 바라본 길을 따라가는 책.",
    chapters: [
      "1부 · 다섯 봉우리의 설계",
      "2부 · 어좌 뒤에서 바라본 것",
      "3부 · 측근과 거리의 정치",
      "4부 · 길이라는 말의 무게",
      "5부 · 현대의 군주는 누구인가",
    ],
  },
};
