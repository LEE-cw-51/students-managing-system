/**
 * RFC 6238 TOTP (HMAC-SHA-1, 30-second steps, 6 digits) and recovery codes for 2단계 인증.
 * Pure functions: storage, sealing and replay bookkeeping live in lib/accounts.js.
 */
import crypto from 'node:crypto';

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER = '학생 관리 시스템';
export const RECOVERY_CODE_COUNT = 10;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// No 0/1/i/l/o, so a code read off paper is not mistyped.
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const RECOVERY_GROUPS = 4;
const RECOVERY_GROUP_LEN = 4;

/** RFC 4648 base32 without padding. */
export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of Buffer.from(buf)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** Bytes of a base32 string (spaces, dashes, padding and case ignored); throws on other characters. */
export function base32Decode(str) {
  const s = String(str || '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error('base32 형식이 아닙니다.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 4226 HOTP value of `counter` for key bytes `key`. */
export function hotp(key, counter, { digits = TOTP_DIGITS, algorithm = 'sha1' } = {}) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac(algorithm, key).update(msg).digest();
  const offset = mac[mac.length - 1] & 0xf;
  const bin = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** The TOTP time step (counter) at `nowMs`. */
export function totpStep(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/** The TOTP code at `nowMs`. */
export function totp(key, nowMs = Date.now(), options = {}) {
  return hotp(key, totpStep(nowMs), options);
}

function sameCode(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * The time step `code` belongs to, within `window` steps either side of `now` (clock drift) and
 * after `lastStep` (a step already used is refused, so a code works once), or -1.
 */
export function matchTotp(key, code, { now = Date.now(), window = 1, lastStep = -1, digits = TOTP_DIGITS } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (c.length !== digits || !/^\d+$/.test(c)) return -1;
  const current = totpStep(now);
  let found = -1;
  for (let step = current - window; step <= current + window; step += 1) {
    if (step <= Number(lastStep)) continue;
    if (sameCode(hotp(key, step, { digits }), c) && found === -1) found = step;
  }
  return found;
}

/** A new random secret (160 bits, as RFC 4226 recommends), base32. */
export function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

/** otpauth:// URI that authenticator apps read from a QR code or a tapped link. */
export function otpauthUri({ secret, account, issuer = TOTP_ISSUER }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS)
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/** `count` one-time recovery codes like `abcd-efgh-jkmn-pqrs` (about 79 bits each). */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    const groups = [];
    for (let g = 0; g < RECOVERY_GROUPS; g += 1) {
      let s = '';
      for (let i = 0; i < RECOVERY_GROUP_LEN; i += 1) s += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
      groups.push(s);
    }
    return groups.join('-');
  });
}

/** A typed recovery code without case, spaces or dashes. */
export function normalizeRecoveryCode(code) {
  return String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** What is stored for a recovery code: SHA-256 of the user id and the normalized code. */
export function hashRecoveryCode(userId, code) {
  return crypto.createHash('sha256').update(`lms/recovery:${String(userId).toLowerCase()}:${normalizeRecoveryCode(code)}`).digest('hex');
}

/** Whether typed input looks like a TOTP code rather than a recovery code. */
export function looksLikeTotp(code) {
  return /^\d{6}$/.test(String(code || '').replace(/\s/g, ''));
}
