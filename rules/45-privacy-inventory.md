# 개인정보 현황표 (2026-12-02, 보안점검 E2)

운영 D1(`banginoja-db`) 스키마에서 개인정보가 들어가는 표·컬럼을 적은 것이다. **코드 변경 없음.** 보관 기간의 결정(「결정」 열)은 운영자 몫이며,
결정되면 Worker 의 GC 상수와 개인정보처리방침(`/privacy`)을 같은 커밋에서 맞춘다. 백업은 `tools/backup-d1.mjs` 가 외장 스틱에 암호화해 둔다(Desktop 평문 금지).

| 표 | 개인정보 컬럼 | 목적 | 현재 보관 | 자동 삭제(Worker) | 결정 |
|---|---|---|---|---|---|
| users | email, name, profile_json(생년월일·전화·주소·관심사·추천인), consents_json | 회원 식별·연락·동의 증빙 | 탈퇴 전까지 무기한 | 없음(관리자 삭제 시 sessions CASCADE) | 휴면 계정 기준·탈퇴 시 파기 범위 |
| sessions | token(SHA-256 다이제스트), user_id | 로그인 유지 | 30일(TTL) | 만료 시 조회 때 삭제, 비밀번호 변경·강등 시 회수 | — |
| login_attempts | email, ip(IPv6 는 /64) | 무차별 대입 제한 | 24시간 | `RATE_GC_MS` 24h | — |
| totp_pending | token 다이제스트, user_id | 2단계 로그인 중간 상태 | 5분 | 만료·사용 시 삭제 | — |
| page_views | ip_hash(SHA-256 8바이트), route, referrer host, session id | 방문 통계 | 30일 | `PAGE_VIEWS_RETENTION_MS` | — |
| audit_log | actor(이메일 또는 id), ip, action, target | 운영 감사 | 30일 | `AUDIT_LOG_RETENTION_MS` | 감사 기록 30일이 충분한지 |
| error_log | message, pathname(사용자 입력 일부 가능) | 장애 분석 | 30일 | `ERROR_LOG_RETENTION_MS` | — |
| notifications | message, from_name | 회원 알림 | 읽은 것 90일 | `NOTIFICATIONS_RETENTION_MS`(읽음만) | 안 읽은 알림 상한 |
| book_orders | buyer_name, buyer_email, buyer_phone, address | 도서 주문·배송 | 무기한 | 없음 | 배송 완료 후 보관 기간(전자상거래법 5년 기준 검토) |
| lecture_registrations | user_name, user_email, user_phone | 강연 신청 | 무기한 | 없음 | 행사 종료 후 보관 기간 |
| tour_reservations | user_name, user_email, user_phone | 투어 예약 | 무기한 | 없음 | 투어 종료 후 보관 기간 |
| hk_guests / hk_bookings | name, email, phone, vip, note, guest_request, memo | 한켠 숙소 예약·응대 | 무기한 | 없음 | 체크아웃 후 보관 기간(숙박업 장부 기준 검토) |
| hk_payments | memo | 결제 메모 | 무기한 | 없음 | 회계 보관 기간과 연동 |
| reports | reporter_name | 신고 처리 | 무기한 | 없음 | 처리 완료 후 기간 |
| book_reviews / lecture_reviews / tour_reviews / user_columns / comments | user_name·author_name(표시 이름) | 게시물 저자 표시 | 게시물과 함께 | 없음 | 탈퇴 시 표시 이름 처리(익명화 여부) |
| bank_account(s) | bank_name, account_number(운영자 계좌, 공개 의도) | 입금 안내 | — | — | 개인정보 아님(사업자 계좌) |

- 민감정보(건강·사상 등) 컬럼 없음. 비밀번호는 PBKDF2-SHA256 10만회 해시+salt.
- 외부 전송: Cloudflare(호스팅)·GitHub Pages(정적) 외 제3자 제공 없음(코드 기준). 백업 사본: 외장 스틱 `03.BGNJ/backups-d1/*.enc`.
- 다음 점검 때 볼 것: 무기한 표 7개의 보관 기간 결정 → GC 추가, `/privacy` 문서 대조.
