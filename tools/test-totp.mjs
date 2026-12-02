#!/usr/bin/env node
// workers/src/totp.js — RFC 6238 부록 B 벡터(SHA-1, 비밀 "12345678901234567890" = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ).
import assert from 'node:assert/strict';
import { matchingTotpStep, newTotpSecret, otpauthUri } from '../workers/src/totp.js';
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
assert.equal(await matchingTotpStep(SECRET, '287082', 59), 1);            // T=59 → step 1, 8자리 94287082 의 뒤 6자리
assert.equal(await matchingTotpStep(SECRET, '081804', 1111111109), 37037036);
assert.equal(await matchingTotpStep(SECRET, '287082', 59 + 30), 1);       // 이전 스텝(-1) 허용
assert.equal(await matchingTotpStep(SECRET, '287082', 59 + 90), null);    // 두 스텝 밖은 거부
assert.equal(await matchingTotpStep(SECRET, '28708', 59), null);          // 6자리 아님
assert.equal(await matchingTotpStep('', '287082', 59), null);             // 비밀 없음
const s = newTotpSecret();
assert.match(s, /^[A-Z2-7]{32}$/);                                        // 20바이트 → base32 32자
assert.equal(otpauthUri('a@b.c', s), `otpauth://totp/BGNJ:a%40b.c?secret=${s}&issuer=BGNJ&algorithm=SHA1&digits=6&period=30`);
console.log('✅ totp 8 assertions');
