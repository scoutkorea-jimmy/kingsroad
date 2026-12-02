// 마이페이지
// 데이터 원칙: 모든 콘텐츠 데이터는 서버(D1) source-of-truth — BGNJ_LECTURES/TOURS/COMMUNITY/BOOK_ORDERS.
// BANGINOJA_DATA 정적 시드는 더 이상 참조하지 않는다 (v00.046 정합).
// v00.131 — 탭 구조 (강연/답사/주문/알림/커뮤니티/프로필 수정). 추천동선/북마크 섹션 제거 (사용자 요청).
// v00.287 ESM (main) — cross-module import (전역 결합 제거).
import { SectionHead } from '../components/Shell.jsx';

const MyPage = ({ go, user, cart }) => {
  const [tab, setTab] = React.useState('lectures'); // 'lectures' | 'tours' | 'orders' | 'notifications' | 'community' | 'profile'
  const [orderTick, setOrderTick] = React.useState(0);
  const [refundTarget, setRefundTarget] = React.useState(null);
  const [refundReason, setRefundReason] = React.useState('');
  const [refundError, setRefundError] = React.useState('');
  const refreshOrders = () => setOrderTick((v) => v + 1);

  // 글로벌 데이터 변경 이벤트 listen — 다른 곳(관리자/관계자 액션)에서 본인 데이터가 바뀌면 즉시 반영.
  React.useEffect(() => {
    const onR = () => refreshOrders();
    const events = [
      'bgnj-orders-refresh',
      'bgnj-lectures-refresh',
      'bgnj-tours-refresh',
      'bgnj-notifications-refresh',
    ];
    events.forEach((e) => window.addEventListener(e, onR));
    // 마이페이지 진입 시 본인 데이터 강제 동기화.
    if (user?.id) {
      Promise.allSettled([
        window.BGNJ_BOOK_ORDERS?.refreshMine?.(),
        window.BGNJ_LECTURES?.refreshMine?.(),
        window.BGNJ_TOURS?.refreshMine?.(),
        window.BGNJ_COMMUNITY?.refreshNotifications?.(user.id),
      ]).then(() => refreshOrders());
    }
    return () => events.forEach((e) => window.removeEventListener(e, onR));
  }, [user?.id]);

  const G = window.BGNJ_GUARD;
  const grades = G.arr(() => window.BGNJ_STORES?.grades);
  const grade = grades.find((item) => item.id === user?.gradeId);
  // 서버에서 받은 다음 일정 — 로컬 시드(BANGINOJA_DATA) 폴백 제거. 비면 placeholder 안 보여줌.
  const upcomingLecture = G.arr(() => window.BGNJ_LECTURES?.listAll?.()).filter((l) => l && !l.hidden)[0];
  const upcomingTour = G.arr(() => window.BGNJ_TOURS?.listAll?.()).filter((t) => t && !t.hidden)[0];
  const communityPosts = G.arr(() => window.BGNJ_COMMUNITY?.listPosts?.());
  // v00.131 — 본인이 작성한 글 목록 (커뮤니티 탭).
  const myCommunityPosts = communityPosts.filter((post) => post.authorId === user?.id || post.author === user?.name);
  const recentPost = myCommunityPosts[0] || communityPosts[0];
  const notifications = user ? G.arr(() => window.BGNJ_COMMUNITY?.listNotifications?.(user.id)) : [];
  const unreadCount = notifications.filter((n) => n && !n.read).length;
  const myLectureRegs = user ? G.arr(() => window.BGNJ_LECTURES?.listMyRegistrations?.(user.id)) : [];
  const myOrders = React.useMemo(() => user ? G.arr(() => window.BGNJ_BOOK_ORDERS?.listMine?.(user.id)) : [], [user, orderTick]);
  const myTourRegs = user ? G.arr(() => window.BGNJ_TOURS?.listMyReservations?.(user.id)) : [];
  const tourStatusLabel = (s) => ({
    pending_payment: '입금 대기',
    confirmed: '참가 확정',
    waitlist: '대기자',
    refund_requested: '환불 신청 중',
    cancelled: '취소됨',
  }[s] || s);
  const tourStatusTone = (s) => ({
    confirmed: 'var(--primary)',
    waitlist: 'var(--ink-2)',
    cancelled: 'var(--danger)',
    pending_payment: 'var(--ink-2)',
    refund_requested: 'var(--warning)',
  }[s] || 'var(--ink-2)');
  const goToTour = (tourId) => {
    try { sessionStorage.setItem('bgnj_pending_tour_id', String(tourId)); } catch (_e) { console.warn('[bgnj] 화면 이동 힌트 — 실패해도 목록으로 갈 뿐 (MyPage.jsx:68)', _e); }
    go('tour');
  };
  const orderStatusLabel = (s) => ({
    pending_payment: '입금 대기',
    paid: '입금 확인 · 발송 준비',
    shipped: '배송중',
    delivered: '배송 완료',
    refund_requested: '환불 신청 중',
    cancelled: '취소됨',
  }[s] || s);
  const orderStatusTone = (s) => ({
    pending_payment: 'var(--ink-2)',
    paid: 'var(--primary)',
    shipped: 'var(--primary)',
    delivered: 'var(--primary)',
    refund_requested: 'var(--warning)',
    cancelled: 'var(--danger)',
  }[s] || 'var(--ink-2)');

  const goToPost = (postId) => {
    try { sessionStorage.setItem('bgnj_pending_post_id', String(postId)); } catch (_e) { console.warn('[bgnj] 화면 이동 힌트 — 실패해도 목록으로 갈 뿐 (MyPage.jsx:89)', _e); }
    go('community');
  };
  const goToLecture = (lectureId) => {
    try { sessionStorage.setItem('bgnj_pending_lecture_id', String(lectureId)); } catch (_e) { console.warn('[bgnj] 화면 이동 힌트 — 실패해도 목록으로 갈 뿐 (MyPage.jsx:93)', _e); }
    go('lectures');
  };
  const lectureStatusLabel = (s) => ({
    pending_payment: '입금 대기',
    confirmed: '참가 확정',
    waitlist: '대기자',
    refund_requested: '환불 신청 중',
    cancelled: '취소됨',
  }[s] || s);
  const lectureStatusTone = (s) => ({
    confirmed: 'var(--primary)',
    waitlist: 'var(--ink-2)',
    cancelled: 'var(--danger)',
    pending_payment: 'var(--ink-2)',
    refund_requested: 'var(--warning)',
  }[s] || 'var(--ink-2)');

  if (!user) {
    return (
      <div className="section" style={{ minHeight: "calc(100vh - 72px)", display: "grid", placeItems: "center" }}>
        <div className="card" style={{ maxWidth: 520, textAlign: "center", padding: 40 }}>
          <div className="mono gold" style={{ fontSize: 11, letterSpacing: "0.24em", marginBottom: 12 }}>MY PAGE</div>
          <h1 className="ko-serif" style={{ fontSize: 28, marginBottom: 14 }}>로그인이 필요합니다</h1>
          <p className="dim" style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 24 }}>
            마이페이지에서는 계정 정보, 예정된 강연과 답사, 주문 상태를 확인할 수 있습니다.
          </p>
          <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
            <button type="button" className="btn btn-gold" onClick={() => go("login")}>로그인</button>
            <button type="button" className="btn" onClick={() => go("home")}>홈으로</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="section">
      <div className="container">
        {(() => {
          // v00.073 — site_content_kv.myPageIntro. titleAccent 는 {name} 토큰을 사용자 이름으로 치환.
          const _i = (window.BGNJ_SITE_CONTENT?.get?.() || {}).myPageIntro || {};
          const eb = _i.eyebrow || 'MY PAGE · 회원 정보';
          const tp = _i.titlePrefix ?? '';
          const taTpl = _i.titleAccent ?? '{name}';
          const ts = _i.titleSuffix ?? ' 님의 서재';
          const sb = _i.subtitle || '뱅기노자에서의 계정 상태, 예정된 프로그램, 최근 활동을 한 곳에서 확인합니다.';
          const ta = String(taTpl).replace('{name}', user.name || '회원');
          return (
            <SectionHead
              eyebrow={eb}
              title={<>{tp}<span className="accent">{ta}</span>{ts}</>}
              subtitle={sb}
              action={<button type="button" className="btn btn-small" onClick={() => go("community")}>커뮤니티로 이동</button>}
            />
          );
        })()}

        <div className="grid grid-2" style={{ alignItems: "start", marginBottom: 32 }}>
          <div className="card card-gold">
            <div className="mono gold" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 10 }}>ACCOUNT</div>
            <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 16 }}>{user.name}</h3>
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">이메일</span>
                <span>{user.email}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">회원 등급</span>
                <span className="gold">{grade?.label || user.gradeId || "미설정"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">권한</span>
                <span>{user.isAdmin ? "관리자" : "일반 회원"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">가입 시각</span>
                <span>{user.joinedAt ? window.BGNJ_FMT.kstDate(user.joinedAt) : "미기록"}</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="mono gold" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 10 }}>PROFILE</div>
            <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 16 }}>등록 정보</h3>
            <div style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">전화번호</span>
                <span>{user.profile?.phone || "미입력"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">생년월일</span>
                <span>{user.profile?.birthdate || "미입력"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">관심 분야</span>
                <span>{user.profile?.interest || "미선택"}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span className="dim">마케팅 수신</span>
                <span>{user.consents?.marketing ? "동의" : "미동의"}</span>
              </div>
            </div>
          </div>
        </div>

        {/* v00.131 — 탭 nav. 5+1 탭 (강연/답사/주문/알림/커뮤니티/프로필 수정). */}
        <div role="tablist" style={{ display:'flex', gap:0, borderBottom:'1px solid var(--line-2)', marginBottom:32, overflowX:'auto' }}>
          {[
            { k: 'lectures',      label: `내 신청 강연 (${myLectureRegs.length})` },
            { k: 'tours',         label: `내 답사 신청 (${myTourRegs.length})` },
            { k: 'orders',        label: `내 주문 (${myOrders.length})` },
            { k: 'notifications', label: `알림 (${notifications.length}${unreadCount > 0 ? ` · 안읽음 ${unreadCount}` : ''})` },
            { k: 'community',     label: `커뮤니티 활동 (${myCommunityPosts.length})` },
            { k: 'profile',       label: `프로필 수정` },
          ].map((t) => (
            <button key={t.k} type="button" role="tab" aria-selected={tab === t.k}
              onClick={() => setTab(t.k)}
              style={{
                padding:'14px 22px', fontSize:13, whiteSpace:'nowrap', cursor:'pointer',
                fontFamily:'var(--font-serif)',
                color: tab === t.k ? 'var(--primary)' : 'var(--ink-2)',
                background:'transparent', border:'none',
                borderBottom: tab === t.k ? '2px solid var(--primary)' : '2px solid transparent',
                marginBottom:-1,
              }}>{t.label}</button>
          ))}
        </div>

        {tab === 'lectures' && (
        <div className="grid grid-3" style={{ marginBottom: 32 }}>
          <article className="card">
            <div className="mono dim-2" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 8 }}>MY LECTURES</div>
            <h3 className="ko-serif" style={{ fontSize: 20, marginBottom: 10 }}>
              내 신청 강연 <span className="dim-2 mono" style={{ fontSize: 12 }}>{myLectureRegs.length}건</span>
            </h3>
            {myLectureRegs.length === 0 ? (
              <>
                <p className="dim" style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 16 }}>아직 신청한 강연이 없습니다. 강연 페이지에서 신청해 보세요.</p>
                <button type="button" className="btn btn-small" onClick={() => go("lectures")}>강연 일정 보기</button>
              </>
            ) : (
              <>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10, marginBottom: 14 }}>
                  {myLectureRegs.slice(0, 4).map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => goToLecture(r.lectureId)}
                        style={{
                          all: 'unset', cursor: 'pointer', width: '100%',
                          padding: '10px 12px',
                          borderLeft: `2px solid ${lectureStatusTone(r.status)}`,
                          background: 'rgba(245,213,72,0.04)',
                        }}>
                        <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 4 }}>
                          {r.lecture?.topic || '강연'}
                        </div>
                        <div className="mono dim-2" style={{ fontSize: 10, letterSpacing: '0.1em' }}>
                          {r.lecture?.next || ''} · {r.count}명 ·{' '}
                          <span style={{ color: lectureStatusTone(r.status) }}>{lectureStatusLabel(r.status)}</span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
                {myLectureRegs.length > 4 && (
                  <div className="dim-2 mono" style={{ fontSize: 11, textAlign: 'right', marginBottom: 8 }}>외 {myLectureRegs.length - 4}건</div>
                )}
                <button type="button" className="btn btn-small" onClick={() => go("lectures")}>강연 전체 보기</button>
              </>
            )}
          </article>
        </div>
        )}

        {tab === 'tours' && (
        <div>
          <article className="card">
            <div className="mono dim-2" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 8 }}>MY TOURS</div>
            <h3 className="ko-serif" style={{ fontSize: 20, marginBottom: 10 }}>
              내 답사 신청 <span className="dim-2 mono" style={{ fontSize: 12 }}>{myTourRegs.length}건</span>
            </h3>
            {myTourRegs.length === 0 ? (
              <>
                <p className="dim" style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 14 }}>
                  아직 신청한 답사가 없습니다. 투어 프로그램에서 신청해 보세요.
                </p>
                <button type="button" className="btn btn-small" onClick={() => go("tour")}>투어 프로그램 보기</button>
              </>
            ) : (
              <>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10, marginBottom: 14 }}>
                  {myTourRegs.slice(0, 4).map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => goToTour(r.tourId)}
                        style={{
                          all: 'unset', cursor: 'pointer', width: '100%',
                          padding: '10px 12px',
                          borderLeft: `2px solid ${tourStatusTone(r.status)}`,
                          background: 'rgba(245,213,72,0.04)',
                        }}>
                        <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 4 }}>
                          {r.tour?.title || '답사'}
                        </div>
                        <div className="mono dim-2" style={{ fontSize: 10, letterSpacing: '0.1em' }}>
                          {r.tour?.next || ''} · {r.count}명 ·{' '}
                          <span style={{ color: tourStatusTone(r.status) }}>{tourStatusLabel(r.status)}</span>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
                {myTourRegs.length > 4 && (
                  <div className="dim-2 mono" style={{ fontSize: 11, textAlign: 'right', marginBottom: 8 }}>외 {myTourRegs.length - 4}건</div>
                )}
                <button type="button" className="btn btn-small" onClick={() => go("tour")}>투어 전체 보기</button>
              </>
            )}
          </article>
        </div>
        )}

        {tab === 'orders' && (
        <div>
          <article className="card">
            <div className="mono dim-2" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 8 }}>BOOK ORDERS · 도서 주문</div>
            <h3 className="ko-serif" style={{ fontSize: 20, marginBottom: 10 }}>
              내 주문 내역 <span className="dim-2 mono" style={{ fontSize: 12 }}>{myOrders.length}건</span>
            </h3>
            {myOrders.length === 0 ? (
              <>
                <p className="dim" style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 14 }}>
                  {cart ? '결제 단계로 이동해 주문을 마무리하세요.' : '아직 주문 내역이 없습니다.'}
                </p>
                <button type="button" className="btn btn-small" onClick={() => go(cart ? "checkout" : "book")}>
                  {cart ? "주문 계속하기" : "책 보러 가기"}
                </button>
              </>
            ) : (
              <>
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10, marginBottom: 14 }}>
                  {myOrders.slice(0, 4).map((o) => (
                    <li key={o.id}
                      style={{
                        padding: '10px 12px',
                        borderLeft: `2px solid ${orderStatusTone(o.status)}`,
                        background: 'rgba(245,213,72,0.04)',
                      }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', marginBottom: 4 }}>
                        <span className="mono dim-2" style={{ fontSize: 10, letterSpacing: '0.16em' }}>{o.orderNo}</span>
                        <span className="mono" style={{ fontSize: 10, letterSpacing: '0.16em', color: orderStatusTone(o.status) }}>{orderStatusLabel(o.status)}</span>
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                        『{window.BGNJ_BOOK_ORDERS.getOrderBookTitle(o)}』 · {o.version === 'KR' ? '국문판' : '영문판'} × {o.qty} · <span className="gold">{window.BGNJ_FMT.won(o.total)}</span>
                      </div>
                      {o.tracking && (
                        <div className="dim-2 mono" style={{ fontSize: 10, marginTop: 4 }}>송장 {o.tracking}</div>
                      )}
                      {o.refundReason && o.status === 'refund_requested' && (
                        <div className="dim-2" style={{ fontSize: 11, marginTop: 4 }}>환불 사유: {o.refundReason}</div>
                      )}
                      {o.refundAdminNote && o.status !== 'refund_requested' && (
                        <div className="dim-2" style={{ fontSize: 11, marginTop: 4 }}>운영자 메모: {o.refundAdminNote}</div>
                      )}
                      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button type="button" className="btn-ghost"
                          onClick={() => window.BGNJ_BOOK_ORDERS.downloadReceipt(o.id)}
                          style={{ fontSize: 11, color: 'var(--primary)' }}>
                          영수증 ↓
                        </button>
                        {o.status === 'pending_payment' && (
                          <button type="button" className="btn-ghost"
                            onClick={async () => {
                              if (!(await window.BGNJ_CONFIRM(`주문 ${o.orderNo}을(를) 취소하시겠어요?`, { danger: true }))) return;
                              try {
                                await window.BGNJ_BOOK_ORDERS.cancelOrder(o.id);
                                refreshOrders();
                              } catch (err) {
                                window.BGNJ_TOAST.error('취소 실패: ' + (err?.body?.error || err?.message || ''));
                              }
                            }}
                            style={{ fontSize: 11, color: 'var(--danger)' }}>
                            주문 취소
                          </button>
                        )}
                        {['paid', 'shipped'].includes(o.status) && (
                          <button type="button" className="btn-ghost"
                            onClick={() => { setRefundTarget(o); setRefundReason(''); setRefundError(''); }}
                            style={{ fontSize: 11, color: 'var(--warning)' }}>
                            환불 신청
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                {/* 환불 신청 폼 모달 */}
                {refundTarget && (
                  <div style={{ padding: '16px', border: '1px solid var(--warning)', borderRadius: 4, marginBottom: 14, background: 'rgba(217,119,6,0.10)' }}>
                    <div className="mono" style={{ fontSize: 10, letterSpacing: '0.2em', color: 'var(--warning)', marginBottom: 10 }}>REFUND REQUEST · {refundTarget.orderNo}</div>
                    <p className="dim" style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 10 }}>
                      환불 신청 후 운영자 확인을 거쳐 처리됩니다. 이미 입금된 경우 환불 계좌를 메모란에 남겨 주세요.
                    </p>
                    <textarea value={refundReason} onChange={e => setRefundReason(e.target.value)}
                      placeholder="환불 사유 (필수)"
                      className="field-input" rows={2}
                      style={{ width: '100%', padding: '8px 10px', fontSize: 13, resize: 'vertical', marginBottom: 8 }}/>
                    {refundError && <p style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 8 }}>{refundError}</p>}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" className="btn btn-small"
                        style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}
                        onClick={async () => {
                          setRefundError('');
                          if (!refundReason.trim()) { setRefundError('환불 사유를 입력해 주세요.'); return; }
                          try {
                            const result = await window.BGNJ_BOOK_ORDERS.requestRefund(refundTarget.id, refundReason);
                            if (!result?.ok) { setRefundError(result?.message || '환불 신청 실패'); return; }
                            setRefundTarget(null); setRefundReason('');
                            refreshOrders();
                          } catch (err) {
                            setRefundError(err?.body?.error || err?.message || '환불 신청 중 오류');
                          }
                        }}>
                        신청하기
                      </button>
                      <button type="button" className="btn btn-small"
                        onClick={() => { setRefundTarget(null); setRefundReason(''); setRefundError(''); }}>
                        취소
                      </button>
                    </div>
                  </div>
                )}
                {myOrders.length > 4 && (
                  <div className="dim-2 mono" style={{ fontSize: 11, textAlign: 'right', marginBottom: 8 }}>외 {myOrders.length - 4}건</div>
                )}
                <button type="button" className="btn btn-small" onClick={() => go("book")}>책 정보 다시 보기</button>
              </>
            )}
          </article>
        </div>
        )}

        {/* v00.131 — 알림 탭 (이전엔 우하단 카드). */}
        {tab === 'notifications' && (
        <article className="card">
          <div className="mono gold" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 10 }}>NOTIFICATIONS</div>
          <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 12 }}>
            알림 <span className="dim-2 mono" style={{ fontSize: 12 }}>{notifications.length}건</span>
            {unreadCount > 0 && <span className="gold mono" style={{ fontSize: 11, marginLeft: 8 }}>· 안 읽음 {unreadCount}</span>}
          </h3>
          {notifications.length === 0 ? (
            <p className="dim" style={{ fontSize: 13, lineHeight: 1.8 }}>아직 받은 알림이 없습니다. 내가 작성한 글에 댓글이 달리면 여기에서 확인할 수 있어요.</p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {notifications.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => {
                      window.BGNJ_COMMUNITY.markNotificationRead(user.id, n.id);
                      if (n.postId) goToPost(n.postId);
                    }}
                    style={{
                      all: 'unset', cursor: 'pointer', width: '100%',
                      padding: '10px 12px',
                      borderLeft: '2px solid ' + (n.read ? 'var(--line)' : 'var(--primary)'),
                      background: n.read ? 'transparent' : 'rgba(245,213,72,0.04)',
                    }}>
                    <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 4 }}>
                      <span className="gold">{n.fromName}</span>
                      <span className="dim"> · {n.message || '새 알림'}</span>
                    </div>
                    {n.postTitle && (
                      <div className="dim" style={{ fontSize: 12, lineHeight: 1.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        ▸ {n.postTitle}
                      </div>
                    )}
                    <div className="mono dim-2" style={{ fontSize: 10, marginTop: 4, letterSpacing: '0.1em' }}>
                      {window.BGNJ_FMT.kstDateTime(n.createdAt)}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>
        )}

        {/* v00.131 — 커뮤니티 활동 탭 (본인이 작성한 글 목록). */}
        {tab === 'community' && (
        <article className="card">
          <div className="mono gold" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 10 }}>MY COMMUNITY</div>
          <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 12 }}>
            내가 작성한 글 <span className="dim-2 mono" style={{ fontSize: 12 }}>{myCommunityPosts.length}건</span>
          </h3>
          {myCommunityPosts.length === 0 ? (
            <>
              <p className="dim" style={{ fontSize: 13, lineHeight: 1.8, marginBottom: 14 }}>아직 작성한 글이 없습니다.</p>
              <button type="button" className="btn btn-small" onClick={() => go('community')}>커뮤니티로 이동</button>
            </>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
              {myCommunityPosts.map((post) => (
                <li key={post.id}>
                  <button type="button" onClick={() => goToPost(post.id)}
                    style={{
                      all: 'unset', cursor: 'pointer', width: '100%',
                      padding: '10px 12px', borderLeft: '2px solid var(--primary-dim)',
                      background: 'rgba(245,213,72,0.04)',
                    }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 4 }}>
                      <span className="pill" style={{ fontSize: 9 }}>{window.BGNJ_BOARD_LABEL?.(post)}</span>
                      <span className="mono dim-2" style={{ fontSize: 10 }}>{post.date}</span>
                    </div>
                    <div style={{ fontSize: 14, lineHeight: 1.5, marginBottom: 4 }}>{post.title}</div>
                    <div className="dim-2 mono" style={{ fontSize: 10 }}>댓글 {post.replies}개 · 조회 {post.views}회</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>
        )}

        {/* v00.131 — 프로필 수정 탭 (사용자 요청 '내 개인정보를 수정할수도 있게'). */}
        {/* v00.201 — 비밀번호 변경 카드 추가 (P1 #3). */}
        {tab === 'profile' && (
          <div style={{display:'grid', gap:18}}>
            <ProfileEditor user={user} onSaved={() => { /* refreshSession 트리거됨, App rerender. */ }}/>
            <PasswordChangeForm/>
            {user?.isAdmin && <TotpCard/>}
          </div>
        )}

      </div>
    </div>
  );
};

// v00.131 — 프로필 수정 폼. BGNJ_AUTH.updateProfile → 워커 PATCH /api/me.
const ProfileEditor = ({ user, onSaved }) => {
  const [name, setName] = React.useState(user?.name || '');
  const [phone, setPhone] = React.useState(user?.profile?.phone || '');
  const [birthdate, setBirthdate] = React.useState(user?.profile?.birthdate || '');
  const [address, setAddress] = React.useState(user?.profile?.address || '');
  const [addressDetail, setAddressDetail] = React.useState(user?.profile?.addressDetail || '');
  const [interest, setInterest] = React.useState(user?.profile?.interest || '');
  const [saving, setSaving] = React.useState(false);
  const [msg, setMsg] = React.useState(null); // { kind: 'ok' | 'err', text }

  const submit = async (e) => {
    e?.preventDefault?.();
    setMsg(null);
    setSaving(true);
    try {
      const result = await window.BGNJ_AUTH.updateProfile({
        name: name.trim(),
        profile: {
          ...(user?.profile || {}),
          phone: phone.trim(),
          birthdate: birthdate.trim(),
          address: address.trim(),
          addressDetail: addressDetail.trim(),
          interest: interest.trim(),
        },
      });
      if (!result?.ok) {
        setMsg({ kind: 'err', text: result?.message || result?.hint || '저장 실패' });
      } else {
        setMsg({ kind: 'ok', text: '저장되었습니다. 사이트 전체에 반영됩니다.' });
        onSaved?.();
      }
    } catch (err) {
      setMsg({ kind: 'err', text: err?.message || '저장 실패' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="card">
      <div className="mono gold" style={{ fontSize: 10, letterSpacing: "0.22em", marginBottom: 10 }}>PROFILE EDIT</div>
      <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 16 }}>개인정보 수정</h3>
      <p className="dim" style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 18 }}>
        이름과 프로필 정보(전화번호 / 생년월일 / 주소 / 관심 분야)를 변경할 수 있습니다.
        비밀번호 변경은 아래 카드에서 가능하며, 이메일 변경은 운영자 문의 (contact@bgnj.net).
      </p>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div className="field" style={{ margin: 0 }}>
          <label className="field-label" htmlFor="profile-name">이름</label>
          <input id="profile-name" className="field-input" value={name}
            onChange={(e) => setName(e.target.value)} required maxLength={50}/>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label" htmlFor="profile-phone">전화번호</label>
            <input id="profile-phone" type="tel" className="field-input" value={phone}
              onChange={(e) => setPhone(e.target.value)} placeholder="010-0000-0000"/>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label" htmlFor="profile-birth">생년월일</label>
            <input id="profile-birth" type="date" className="field-input" value={birthdate}
              onChange={(e) => setBirthdate(e.target.value)}/>
          </div>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label className="field-label" htmlFor="profile-addr">주소</label>
          <input id="profile-addr" className="field-input" value={address}
            onChange={(e) => setAddress(e.target.value)} placeholder="도/시/구/동까지"/>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label className="field-label" htmlFor="profile-addr2">상세 주소</label>
          <input id="profile-addr2" className="field-input" value={addressDetail}
            onChange={(e) => setAddressDetail(e.target.value)} placeholder="동/호수 등"/>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label className="field-label" htmlFor="profile-interest">관심 분야</label>
          <input id="profile-interest" className="field-input" value={interest}
            onChange={(e) => setInterest(e.target.value)} placeholder="예: 궁궐 답사, 조선왕조 역사"/>
        </div>
        {msg && (
          <div role="status" style={{
            padding: '10px 14px', fontSize: 13, lineHeight: 1.6,
            border: '1px solid ' + (msg.kind === 'ok' ? 'var(--primary-dim)' : 'var(--danger)'),
            background: msg.kind === 'ok' ? 'rgba(245,213,72,0.06)' : 'rgba(194,74,61,0.08)',
            color: msg.kind === 'ok' ? 'var(--ink)' : 'var(--danger)',
          }}>
            {msg.text}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 8 }}>
          <button type="submit" className="btn btn-gold" disabled={saving || !name.trim()}>
            {saving ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </article>
  );
};

// 2026-12-02 D4 — 관리자 2단계 인증(TOTP) 카드. 등록: 비밀번호 → 비밀 키 표시 → 앱 코드 확인. 해제: 비밀번호 + 코드.
// 등록은 선택이다. 등록하지 않은 관리자는 지금처럼 비밀번호만으로 로그인한다.
const TotpCard = () => {
  const [status, setStatus] = React.useState(null);   // { enabled, pending }
  const [password, setPassword] = React.useState('');
  const [setup, setSetup] = React.useState(null);     // { secret, otpauth }
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState(null);
  const load = React.useCallback(async () => {
    try { setStatus(await window.BGNJ_API.totp.status()); } catch (_e) { setStatus({ enabled: false, pending: false }); }
  }, []);
  React.useEffect(() => { load(); }, [load]);
  const run = async (fn, okText) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try { const r = await fn(); if (okText) setMsg({ kind: 'ok', text: okText }); return r; }
    catch (err) { setMsg({ kind: 'err', text: err?.body?.error || err?.message || '실패' }); }
    finally { setBusy(false); }
  };
  const start = async () => {
    const r = await run(() => window.BGNJ_API.totp.setup({ password }));
    if (r?.secret) { setSetup(r); setPassword(''); setCode(''); }
  };
  const confirm = async () => {
    const r = await run(() => window.BGNJ_API.totp.confirm({ code }), '2단계 인증이 켜졌습니다. 다음 로그인부터 코드가 필요합니다.');
    if (r?.ok) { setSetup(null); setCode(''); load(); }
  };
  const disable = async () => {
    const r = await run(() => window.BGNJ_API.totp.disable({ password, code }), '2단계 인증을 껐습니다.');
    if (r?.ok) { setPassword(''); setCode(''); load(); }
  };
  const field = (id, label, props) => (
    <div className="field" style={{ margin: 0 }}>
      <label className="field-label" htmlFor={id}>{label}</label>
      <input id={id} className="field-input" {...props}/>
    </div>
  );
  return (
    <article className="card">
      <div className="mono gold" style={{ fontSize: 10, letterSpacing: '0.22em', marginBottom: 10 }}>TWO-STEP VERIFICATION</div>
      <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 16 }}>관리자 2단계 인증</h3>
      <p className="dim" style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 18 }}>
        {status?.enabled
          ? '켜져 있습니다. 로그인할 때 비밀번호 뒤에 인증 앱의 6자리 코드를 입력합니다.'
          : '비밀번호가 새어 나가도 인증 앱(Google Authenticator·1Password 등)의 코드 없이는 로그인할 수 없게 합니다. 선택 사항입니다.'}
      </p>
      {status && !status.enabled && !setup && (
        <form onSubmit={(e) => { e.preventDefault(); start(); }} style={{ display: 'grid', gap: 14 }} autoComplete="off">
          {field('totp-pw', '현재 비밀번호', { type: 'password', autoComplete: 'current-password', value: password, onChange: (e) => setPassword(e.target.value), required: true })}
          <button type="submit" className="btn btn-gold" disabled={busy || !password}>인증 앱 등록 시작</button>
        </form>
      )}
      {setup && (
        <form onSubmit={(e) => { e.preventDefault(); confirm(); }} style={{ display: 'grid', gap: 14 }} autoComplete="off">
          <p style={{ fontSize: 13, lineHeight: 1.7 }}>
            인증 앱에서 <b>키 직접 입력</b>을 선택하고 아래 키를 넣거나, 주소를 앱에 붙여 넣으세요. 계정 이름은 <b>BGNJ</b>, 방식은 시간 기반(TOTP)입니다.
          </p>
          <div className="mono" style={{ fontSize: 15, letterSpacing: '0.12em', padding: '10px 14px', border: '1px solid var(--line)', wordBreak: 'break-all', userSelect: 'all' }}>{setup.secret}</div>
          <div className="mono dim" style={{ fontSize: 11, wordBreak: 'break-all', userSelect: 'all' }}>{setup.otpauth}</div>
          {field('totp-confirm', '앱에 표시된 6자리 코드', { inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, value: code, onChange: (e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6)), required: true })}
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="submit" className="btn btn-gold" disabled={busy || code.length !== 6}>확인하고 켜기</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setSetup(null); setCode(''); }}>취소</button>
          </div>
        </form>
      )}
      {status?.enabled && (
        <form onSubmit={(e) => { e.preventDefault(); disable(); }} style={{ display: 'grid', gap: 14 }} autoComplete="off">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            {field('totp-off-pw', '현재 비밀번호', { type: 'password', autoComplete: 'current-password', value: password, onChange: (e) => setPassword(e.target.value), required: true })}
            {field('totp-off-code', '앱의 6자리 코드', { inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, value: code, onChange: (e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6)), required: true })}
          </div>
          <button type="submit" className="btn btn-ghost" disabled={busy || !password || code.length !== 6}>2단계 인증 끄기</button>
        </form>
      )}
      {msg && (
        <div role="status" style={{ marginTop: 14, padding: '10px 14px', fontSize: 13, lineHeight: 1.6,
          border: '1px solid ' + (msg.kind === 'ok' ? 'var(--primary-dim)' : 'var(--danger)'),
          background: msg.kind === 'ok' ? 'rgba(245,213,72,0.06)' : 'rgba(194,74,61,0.08)',
          color: msg.kind === 'ok' ? 'var(--ink)' : 'var(--danger)' }}>{msg.text}</div>
      )}
    </article>
  );
};

// v00.201 — 비밀번호 변경 폼. BGNJ_API.changePassword → 워커 PATCH /api/me/password.
// 사용자 요청 '마이페이지 프로필/비밀번호 변경 UI' (P1 #3).
const PasswordChangeForm = () => {
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [msg, setMsg] = React.useState(null);

  const valid = currentPassword.length > 0 && newPassword.length >= 8 && newPassword === confirm && currentPassword !== newPassword;

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!valid || saving) return;
    setMsg(null);
    setSaving(true);
    try {
      const r = await window.BGNJ_API.changePassword({ currentPassword, newPassword });
      if (r?.ok) {
        setMsg({ kind: 'ok', text: '비밀번호가 변경되었습니다.' });
        setCurrentPassword(''); setNewPassword(''); setConfirm('');
      } else {
        setMsg({ kind: 'err', text: r?.message || '변경 실패' });
      }
    } catch (err) {
      setMsg({ kind: 'err', text: err?.body?.error || err?.message || '변경 실패' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <article className="card">
      <div className="mono gold" style={{ fontSize: 10, letterSpacing: '0.22em', marginBottom: 10 }}>PASSWORD CHANGE</div>
      <h3 className="ko-serif" style={{ fontSize: 22, marginBottom: 16 }}>비밀번호 변경</h3>
      <p className="dim" style={{ fontSize: 12, lineHeight: 1.7, marginBottom: 18 }}>
        현재 비밀번호 확인 후 새 비밀번호로 변경합니다. 새 비밀번호는 8자 이상 권장.
      </p>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }} autoComplete="off">
        <div className="field" style={{ margin: 0 }}>
          <label className="field-label" htmlFor="pw-current">현재 비밀번호</label>
          <input id="pw-current" type="password" className="field-input"
            autoComplete="current-password"
            value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required/>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label" htmlFor="pw-new">새 비밀번호 (8자 이상)</label>
            <input id="pw-new" type="password" className="field-input"
              autoComplete="new-password"
              value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required/>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label" htmlFor="pw-confirm">새 비밀번호 확인</label>
            <input id="pw-confirm" type="password" className="field-input"
              autoComplete="new-password"
              value={confirm} onChange={(e) => setConfirm(e.target.value)} minLength={8} required
              style={{ borderColor: confirm && newPassword !== confirm ? 'var(--danger)' : undefined }}/>
            {confirm && newPassword !== confirm && (
              <div style={{ fontSize: 11, color: 'var(--danger)', marginTop: 4 }}>비밀번호가 일치하지 않습니다.</div>
            )}
          </div>
        </div>
        {msg && (
          <div role="status" style={{
            padding: '10px 14px', fontSize: 13, lineHeight: 1.6,
            border: '1px solid ' + (msg.kind === 'ok' ? 'var(--primary-dim)' : 'var(--danger)'),
            background: msg.kind === 'ok' ? 'rgba(245,213,72,0.06)' : 'rgba(194,74,61,0.08)',
            color: msg.kind === 'ok' ? 'var(--ink)' : 'var(--danger)',
          }}>
            {msg.text}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 8 }}>
          <button type="submit" className="btn btn-gold" disabled={!valid || saving}>
            {saving ? '변경 중…' : '비밀번호 변경'}
          </button>
        </div>
      </form>
    </article>
  );
};

// (window 노출 제거 — ESM 전환)

// v00.287 ESM (main) — 라우터용 export (window 병행).
export { MyPage };
