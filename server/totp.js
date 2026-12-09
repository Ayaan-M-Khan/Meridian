/**
 * Two-step verification with an authenticator app: time-based one-time codes (RFC 6238: HMAC-SHA1, 6 digits,
 * 30-second steps), the same codes Google Authenticator, Microsoft Authenticator, 1Password and others show.
 * Recovery codes let you in once each if you lose the phone; only their hashes are stored.
 */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { sha256 } from './crypto.js';

const require = createRequire(import.meta.url);
const QRCode = require('qrcode-svg');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, as base32. */
export const newSecret = () => base32Encode(crypto.randomBytes(20));

export function codeAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const off = mac[mac.length - 1] & 15;
  const n = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP);

/**
 * Checks a code, allowing one step either side for clock drift. Returns the step it matched, or null.
 * `after` is the last step already used, so a code can't be used twice.
 */
export function verifyCode(secret, code, { now = Date.now(), after = -1 } = {}) {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const s = currentStep(now);
  for (const step of [s, s - 1, s + 1]) {
    if (step <= after) continue;
    const expected = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

/** The link authenticator apps read from the QR code. */
export const otpauthUri = (secret, account) =>
  `otpauth://totp/${encodeURIComponent(`Meridian:${account}`)}?secret=${secret}&issuer=${encodeURIComponent('Meridian')}&algorithm=SHA1&digits=6&period=30`;

/** The QR code as an SVG element, drawn on this computer (the secret never goes to a QR service). */
export function qrSvg(text) {
  const svg = new QRCode({ content: text, padding: 2, width: 200, height: 200, ecl: 'M', join: true, color: '#000000', background: '#ffffff', container: 'svg-viewbox' }).svg();
  return svg.replace(/^<\?xml[^>]*>\s*/, '');
}

/**
 * Ten recovery codes like 7KQ4-M2XP-R9TB (60 random bits each). Returns the codes to show once and the hashes to keep:
 * each salted and hashed with scrypt, so a copy of the database can't be used to work the codes out. Codes from before
 * 1.33 (8 characters, plain SHA-256) still work until they're used or replaced.
 */
export function newRecoveryCodes(n = 10) {
  const codes = Array.from({ length: n }, () => {
    const raw = base32Encode(crypto.randomBytes(8)).slice(0, 12);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
  return { codes, hashes: codes.map((c) => hashRecovery(normalizeRecovery(c))) };
}
const RECOVERY_SCRYPT = { N: 2 ** 14, r: 8, p: 1 };
function hashRecovery(code, salt = crypto.randomBytes(16)) {
  return `s1$${salt.toString('base64')}$${crypto.scryptSync(code, salt, 32, RECOVERY_SCRYPT).toString('base64')}`;
}
/** The index in `hashes` of the recovery code `code` (as typed), or -1. */
export function findRecovery(hashes, code) {
  const c = normalizeRecovery(code);
  if (c.length !== 8 && c.length !== 12) return -1;
  for (const [i, h] of hashes.entries()) {
    if (typeof h !== 'string') continue;
    if (h.startsWith('s1$')) {
      if (c.length !== 12) continue;
      const [, salt, want] = h.split('$');
      const got = crypto.scryptSync(c, Buffer.from(salt, 'base64'), 32, RECOVERY_SCRYPT);
      const w = Buffer.from(want, 'base64');
      if (w.length === got.length && crypto.timingSafeEqual(w, got)) return i;
    } else if (c.length === 8 && h.length === 64) {
      const got = Buffer.from(sha256(c), 'hex');
      if (crypto.timingSafeEqual(Buffer.from(h, 'hex'), got)) return i;
    }
  }
  return -1;
}
export const normalizeRecovery = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z2-7]/g, '');
