// TOTP (RFC 6238, SHA-1, 6자리, 30초) — jimmypark-net functions/api/_lib.js 의 검증 구현을 옮겨 왔다(2026-12-02).
// 관리자 선택 2단계 인증(D4). Worker 런타임의 WebCrypto 만 쓴다.
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const base32Decode = (str) => {
  str = String(str || "").toUpperCase().replace(/=+$/, "").replace(/\s/g, "");
  let bits = "";
  for (const c of str) { const v = B32.indexOf(c); if (v < 0) continue; bits += v.toString(2).padStart(5, "0"); }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return new Uint8Array(bytes);
};

const base32Encode = (bytes) => {
  let bits = "", out = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
};

const hotp = async (keyBytes, counter) => {
  const buf = new ArrayBuffer(8);
  const dv = new DataView(buf);
  dv.setUint32(0, Math.floor(counter / 0x100000000));
  dv.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, buf));
  const off = sig[19] & 0xf;
  const code = ((sig[off] & 0x7f) << 24) | (sig[off + 1] << 16) | (sig[off + 2] << 8) | sig[off + 3];
  return (code % 1000000).toString().padStart(6, "0");
};

// 맞는 스텝 번호를 돌려준다(현재·직전·직후 허용). 틀리면 null. 같은 스텝 재사용은 호출자가 totp_last_step 으로 막는다.
export const matchingTotpStep = async (secret, code, nowSec) => {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const key = base32Decode(secret);
  if (!key.length) return null;
  const step = Math.floor(nowSec / 30);
  for (const offset of [0, -1, 1]) {
    if ((await hotp(key, step + offset)) === code) return step + offset;
  }
  return null;
};

export const newTotpSecret = () => {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
};

export const otpauthUri = (email, secret) =>
  `otpauth://totp/BGNJ:${encodeURIComponent(email)}?secret=${secret}&issuer=BGNJ&algorithm=SHA1&digits=6&period=30`;
