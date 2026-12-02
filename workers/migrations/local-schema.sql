-- 운영 D1(banginoja-db) sqlite_master 사본 — 데이터 없음. 로컬 테스트(tools/test-worker-security.mjs) 전용.
-- 생성: 2026-12-02, 객체 76개. 재생성: tools/test-worker-security.mjs --dump-schema

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor TEXT,
  action TEXT,
  target TEXT,
  details_json TEXT,
  ip TEXT
);
CREATE TABLE IF NOT EXISTS bank_account (
  id INTEGER PRIMARY KEY,
  bank_name TEXT,
  account_number TEXT,
  holder TEXT,
  memo TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bank_accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  bank_name TEXT,
  account_number TEXT,
  holder TEXT,
  memo TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS book_orders (
  id TEXT PRIMARY KEY,
  book_id TEXT,
  user_id TEXT,
  buyer_name TEXT,
  buyer_email TEXT,
  buyer_phone TEXT,
  version TEXT,
  qty INTEGER NOT NULL DEFAULT 1,
  subtotal INTEGER NOT NULL DEFAULT 0,
  shipping INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  address TEXT,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  tracking_no TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  shipped_at TEXT,
  delivered_at TEXT
, order_no TEXT, recipient TEXT, phone TEXT, address_detail TEXT, zip TEXT, memo TEXT, price INTEGER NOT NULL DEFAULT 0, tracking TEXT, cancelled_at TEXT, refund_status TEXT, tax_invoice INTEGER, biz_name TEXT, biz_no TEXT, biz_ceo TEXT, biz_email TEXT);
CREATE TABLE IF NOT EXISTS book_reviews (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  rating INTEGER NOT NULL DEFAULT 5,
  text TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS bookmarks (
  user_id TEXT NOT NULL,
  post_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, post_id)
);
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT,
  author TEXT,
  publisher TEXT,
  pages INTEGER,
  isbn TEXT,
  price_kr INTEGER NOT NULL DEFAULT 0,
  price_en INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  intro TEXT,
  chapters_json TEXT,
  author_bio TEXT,
  cover_key TEXT,
  pdf_key TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  published_at TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS categories_kv (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  board_type TEXT NOT NULL DEFAULT 'community',
  min_level INTEGER NOT NULL DEFAULT 0,
  post_min_level INTEGER NOT NULL DEFAULT 10,
  description TEXT,
  prefixes_json TEXT,
  display_order INTEGER NOT NULL DEFAULT 0
, allow_read INTEGER DEFAULT 1, allow_write INTEGER DEFAULT 1, allow_comment_read INTEGER DEFAULT 1, allow_comment_write INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS comment_likes (comment_id INTEGER NOT NULL, user_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (comment_id, user_id));
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  parent_id INTEGER,
  body TEXT NOT NULL,
  author_id TEXT,
  author TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS content_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, target_type TEXT NOT NULL, target_id TEXT NOT NULL, parent_id INTEGER, body TEXT NOT NULL, author_id TEXT, author TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL, FOREIGN KEY (parent_id) REFERENCES content_comments(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS error_log (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  code TEXT,
  status INTEGER,
  kind TEXT,
  message TEXT NOT NULL,
  hint TEXT,
  url TEXT,
  user_id TEXT,
  user_agent TEXT,
  pathname TEXT,
  origin TEXT
);
CREATE TABLE IF NOT EXISTS faqs (
  id TEXT PRIMARY KEY,
  category TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS grades_kv (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  level INTEGER NOT NULL,
  color TEXT,
  description TEXT,
  display_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS hk_availability (
  id             TEXT PRIMARY KEY,
  room_type_id   TEXT NOT NULL,
  date           TEXT NOT NULL,                 -- YYYY-MM-DD
  closed         INTEGER NOT NULL DEFAULT 0,    -- 1 = 판매 중지
  qty_override   INTEGER,                        -- NULL = room_type.quantity
  price_override INTEGER,                        -- NULL = 요금규칙 계산
  note           TEXT,
  UNIQUE(room_type_id, date)
);
CREATE TABLE IF NOT EXISTS hk_booking_log (
  id         TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL,
  action     TEXT,                              -- created|status|payment|memo|checkin|checkout|cancel
  detail     TEXT,
  actor      TEXT,                              -- admin email | 'guest'
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hk_bookings (
  id             TEXT PRIMARY KEY,
  code           TEXT,                          -- 사람이 읽는 예약번호 HK-XXXXXX
  room_type_id   TEXT NOT NULL,
  user_id        TEXT,                          -- 비회원 예약 허용 → NULL 가능
  guest_name     TEXT,
  guest_email    TEXT,
  guest_phone    TEXT,
  check_in       TEXT NOT NULL,                 -- YYYY-MM-DD
  check_out      TEXT NOT NULL,
  nights         INTEGER NOT NULL DEFAULT 1,
  rooms          INTEGER NOT NULL DEFAULT 1,    -- 예약 객실 수
  guests         INTEGER NOT NULL DEFAULT 1,    -- 투숙 인원
  total_price    INTEGER NOT NULL DEFAULT 0,
  coupon_code    TEXT,
  status         TEXT NOT NULL DEFAULT 'pending',  -- pending|confirmed|checked_in|checked_out|cancelled|no_show
  payment_status TEXT NOT NULL DEFAULT 'unpaid',   -- unpaid|partial|paid|refunded
  paid_amount    INTEGER NOT NULL DEFAULT 0,
  memo           TEXT,                          -- 관리자 메모
  guest_request  TEXT,                          -- 고객 요청사항
  room_assignment TEXT,                         -- 배정 객실 (운영)
  housekeeping   TEXT,                          -- 청소 상태 메모 (운영)
  cash_receipt   TEXT,                          -- 현금영수증 신청 (인코딩)
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT,
  cancelled_at   TEXT,
  checked_in_at  TEXT,
  checked_out_at TEXT
, slot_start TEXT, slot_end TEXT, booking_unit TEXT);
CREATE TABLE IF NOT EXISTS hk_coupons (
  code        TEXT PRIMARY KEY,                 -- WELCOME10
  label       TEXT,
  kind        TEXT NOT NULL DEFAULT 'percent',  -- percent | amount
  value       INTEGER NOT NULL DEFAULT 0,       -- 10(%) 또는 10000(원)
  min_amount  INTEGER NOT NULL DEFAULT 0,       -- 최소 결제금액
  starts_at   TEXT,
  expires_at  TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hk_guests (
  id         TEXT PRIMARY KEY,                  -- 정규화 키 (phone digits 우선, 없으면 email)
  name       TEXT,
  email      TEXT,
  phone      TEXT,
  visits     INTEGER NOT NULL DEFAULT 0,        -- 누적 확정 방문 횟수
  vip        INTEGER NOT NULL DEFAULT 0,
  blacklist  INTEGER NOT NULL DEFAULT 0,
  note       TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS hk_payments (
  id         TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL,
  amount     INTEGER NOT NULL DEFAULT 0,        -- 양수=입금, 음수=환불
  method     TEXT NOT NULL DEFAULT 'bank',      -- bank(무통장)|cash(현장)|onsite
  kind       TEXT NOT NULL DEFAULT 'payment',   -- payment | refund
  memo       TEXT,
  actor      TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hk_rate_rules (
  id           TEXT PRIMARY KEY,
  room_type_id TEXT,                            -- NULL = 전체 객실 공통
  kind         TEXT NOT NULL DEFAULT 'season',  -- season|holiday|promo|dow
  label        TEXT,                            -- 성수기 / 추석 / 오픈 프로모션
  start_date   TEXT,                            -- YYYY-MM-DD (season/holiday/promo)
  end_date     TEXT,
  dow_json     TEXT,                            -- JSON [5,6] (kind=dow 요일 0=일..6=토)
  price        INTEGER,                         -- 적용 1박 요금(절대값)
  priority     INTEGER NOT NULL DEFAULT 0,      -- 높을수록 우선
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hk_room_types (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,                 -- 스탠다드 더블룸
  description   TEXT,
  images_json   TEXT,                          -- JSON [{url, credit, isPrimary}]
  quantity      INTEGER NOT NULL DEFAULT 1,    -- 보유 객실 수
  max_occupancy INTEGER NOT NULL DEFAULT 2,    -- 최대 인원
  bed_config    TEXT,                          -- 침대 구성 (예: 더블 1 / 싱글 2)
  amenities_json TEXT,                         -- JSON ["에어컨","와이파이",...]
  base_price    INTEGER NOT NULL DEFAULT 0,    -- 기본(평일) 1박 요금
  weekend_price INTEGER,                        -- 주말(금/토) 요금. NULL = base 사용
  discounts_json TEXT,                          -- JSON [{minNights, percent, label}] 연박/장기 할인
  min_nights    INTEGER NOT NULL DEFAULT 1,
  max_nights    INTEGER NOT NULL DEFAULT 30,
  status        TEXT NOT NULL DEFAULT 'active', -- active(판매가능) / inactive(판매불가)
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TEXT
, booking_type TEXT NOT NULL DEFAULT 'nightly', open_time TEXT, close_time TEXT, slot_minutes INTEGER NOT NULL DEFAULT 60, hourly_enabled INTEGER NOT NULL DEFAULT 0, hourly_price   INTEGER, min_hours      INTEGER NOT NULL DEFAULT 3, daily_enabled  INTEGER NOT NULL DEFAULT 0, daily_price    INTEGER, weekly_enabled  INTEGER NOT NULL DEFAULT 0, weekly_price    INTEGER, monthly_enabled INTEGER NOT NULL DEFAULT 0, monthly_price   INTEGER);
CREATE TABLE IF NOT EXISTS hk_room_units (
  id           TEXT PRIMARY KEY,
  room_type_id TEXT NOT NULL,
  unit_no      TEXT,                            -- 101, 102
  status       TEXT NOT NULL DEFAULT 'vacant',  -- vacant|occupied|cleaning|maintenance
  note         TEXT,
  updated_at   TEXT
);
CREATE TABLE IF NOT EXISTS lecture_registrations (
  id TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  user_email TEXT,
  user_phone TEXT,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  paid_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, attended INTEGER,
  FOREIGN KEY (lecture_id) REFERENCES lectures(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS lecture_reviews (
  id TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  rating INTEGER NOT NULL DEFAULT 5,
  text TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (lecture_id) REFERENCES lectures(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS lectures (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  topic TEXT,
  venue TEXT,
  host TEXT,
  next TEXT,
  starts_at TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 90,
  capacity INTEGER NOT NULL DEFAULT 30,
  price INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS legal_docs (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  ip TEXT,
  ok INTEGER NOT NULL,           -- 1 = success, 0 = fail
  attempted_at INTEGER NOT NULL  -- Date.now() ms
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT,
  message TEXT,
  from_name TEXT,
  post_id INTEGER,
  post_title TEXT,
  lecture_id TEXT,
  tour_id TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS page_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  route TEXT NOT NULL,
  ts TEXT NOT NULL,
  session_id TEXT,
  user_id TEXT,
  referrer_host TEXT,
  user_agent TEXT,
  ip_hash TEXT
);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id TEXT NOT NULL,
  category TEXT,
  prefix TEXT,
  title TEXT NOT NULL,
  body TEXT,
  author_id TEXT,
  author TEXT,
  views INTEGER NOT NULL DEFAULT 0,
  replies INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT, images_json      TEXT, attachments_json TEXT, tags_json        TEXT, edit_count INTEGER NOT NULL DEFAULT 0, excerpt TEXT,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  post_id INTEGER,
  post_title TEXT,
  reporter_id TEXT,
  reporter_name TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS site_content_kv (
  section TEXT PRIMARY KEY,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tour_reservations (
  id TEXT PRIMARY KEY,
  tour_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  user_email TEXT,
  user_phone TEXT,
  qty INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  paid_at TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, attended INTEGER,
  FOREIGN KEY (tour_id) REFERENCES tours(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tour_reviews (
  id TEXT PRIMARY KEY,
  tour_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  rating INTEGER NOT NULL DEFAULT 5,
  text TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (tour_id) REFERENCES tours(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tours (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  duration TEXT,
  group_size TEXT,
  level TEXT,
  next TEXT,
  starts_at TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 240,
  capacity INTEGER NOT NULL DEFAULT 8,
  price INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
, cover_url TEXT, subtitle TEXT, refund_policy TEXT);
CREATE TABLE IF NOT EXISTS user_columns (
  id TEXT PRIMARY KEY,
  author_id TEXT,
  author_name TEXT,
  title TEXT NOT NULL,
  excerpt TEXT,
  body TEXT,
  category TEXT,
  cover_url TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  scheduled_at TEXT,
  views INTEGER NOT NULL DEFAULT 0,
  likes_json TEXT,
  read_minutes INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
, source_credit TEXT, source_url TEXT, cover_credit TEXT);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  grade_id TEXT NOT NULL DEFAULT 'member',
  profile_json TEXT,
  consents_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
, suspended INTEGER NOT NULL DEFAULT 0, suspended_reason TEXT, suspended_at TEXT, totp_secret TEXT, totp_last_step INTEGER);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts DESC);
CREATE INDEX IF NOT EXISTS idx_columns_status ON user_columns(status);
CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);
CREATE INDEX IF NOT EXISTS idx_content_comments_author ON content_comments(author_id);
CREATE INDEX IF NOT EXISTS idx_content_comments_target ON content_comments(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_error_log_ts ON error_log(ts DESC);
CREATE INDEX IF NOT EXISTS idx_faqs_order ON faqs(display_order);
CREATE INDEX IF NOT EXISTS idx_hk_booking_log_b ON hk_booking_log(booking_id);
CREATE INDEX IF NOT EXISTS idx_hk_bookings_room ON hk_bookings(room_type_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_hk_bookings_status ON hk_bookings(status);
CREATE INDEX IF NOT EXISTS idx_hk_bookings_user ON hk_bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_hk_payments_b ON hk_payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_lecreg_lecture ON lecture_registrations(lecture_id);
CREATE INDEX IF NOT EXISTS idx_lecreg_user ON lecture_registrations(user_id);
CREATE INDEX IF NOT EXISTS idx_lecrev_lecture ON lecture_reviews(lecture_id);
CREATE INDEX IF NOT EXISTS idx_lectures_starts ON lectures(starts_at);
CREATE INDEX IF NOT EXISTS idx_login_email_time ON login_attempts(email, attempted_at);
CREATE INDEX IF NOT EXISTS idx_login_ip_time    ON login_attempts(ip,    attempted_at);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON book_orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_user ON book_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_page_views_session ON page_views(session_id);
CREATE INDEX IF NOT EXISTS idx_page_views_ts ON page_views(ts);
CREATE INDEX IF NOT EXISTS idx_page_views_user ON page_views(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category_id);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_book ON book_reviews(book_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_tourres_tour ON tour_reservations(tour_id);
CREATE INDEX IF NOT EXISTS idx_tourres_user ON tour_reservations(user_id);
CREATE INDEX IF NOT EXISTS idx_tourrev_tour ON tour_reviews(tour_id);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- v16 (2026-12-02) 관리자 TOTP
CREATE TABLE IF NOT EXISTS totp_pending (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  fails INTEGER NOT NULL DEFAULT 0
);
