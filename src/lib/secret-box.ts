// ============================================
// AES-256-GCM for small server-side secrets (server-only).
// Key: SECRETS_ENC_KEY env (any long random string; SHA-256 -> 32-byte key).
// Format: v1.<iv b64url>.<tag b64url>.<ciphertext b64url>
// ============================================

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

export function encryptSecret(plain: string, keySecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(keySecret), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

/** Returns null if the value is malformed, tampered with, or the key is wrong. */
export function decryptSecret(boxed: string, keySecret: string): string | null {
  try {
    const [v, iv, tag, ct] = boxed.split('.');
    if (v !== 'v1' || !iv || !tag || !ct) return null;
    const decipher = createDecipheriv('aes-256-gcm', keyFrom(keySecret), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
