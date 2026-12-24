// utils/totp.js
// Standaard RFC 6238 TOTP (Google Authenticator, Authy, 1Password, Microsoft Authenticator, Apple Passwords)
const crypto = require('crypto');
const QRCode = require('qrcode');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret(bytesLength = 20) {
  return base32Encode(crypto.randomBytes(bytesLength));
}

function generateTotpToken(secret, counterOffset = 0, stepSeconds = 30, digits = 6) {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / stepSeconds) + counterOffset;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  return String(binary % Math.pow(10, digits)).padStart(digits, '0');
}

function verifyTotpToken(secret, token, window = 1) {
  const cleanToken = String(token || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanToken) || !secret) return false;

  for (let offset = -window; offset <= window; offset++) {
    const expected = generateTotpToken(secret, offset);
    if (
      expected.length === cleanToken.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(cleanToken))
    ) {
      return true;
    }
  }
  return false;
}

function buildOtpAuthUri({ secret, accountName, issuer = 'PortfolioVR' }) {
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const encIssuer = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}

async function generateTotpQrDataUrl({ secret, accountName, issuer = 'PortfolioVR' }) {
  const uri = buildOtpAuthUri({ secret, accountName, issuer });
  const qrDataUrl = await QRCode.toDataURL(uri, {
    width: 220,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  return { uri, qrDataUrl };
}

module.exports = {
  generateTotpSecret,
  generateTotpToken,
  verifyTotpToken,
  buildOtpAuthUri,
  generateTotpQrDataUrl,
};
