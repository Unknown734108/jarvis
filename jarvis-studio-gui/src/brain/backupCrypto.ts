/**
 * Optional passphrase-protected backup encryption using ONLY standard Web Crypto:
 *   - KDF: PBKDF2 with HMAC-SHA-256, 250,000 iterations, random 16-byte salt
 *   - Cipher: AES-256-GCM, random 12-byte IV, authenticated tag (128-bit)
 * Zero custom cryptography. Versioned envelope `astra.encrypted_backup.v1`.
 */

export const ENCRYPTED_BACKUP_SCHEMA = "astra.encrypted_backup.v1";
const PBKDF2_ITERATIONS = 250_000;

export interface EncryptedBackupEnvelope {
  schema: typeof ENCRYPTED_BACKUP_SCHEMA;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt a plaintext JSON backup with a user passphrase. */
export async function encryptBackupJson(plaintextJson: string, passphrase: string): Promise<string> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error("Passphrase must be at least 6 characters.");
  }
  const saltBuf = new ArrayBuffer(16);
  const ivBuf = new ArrayBuffer(12);
  const salt = crypto.getRandomValues(new Uint8Array(saltBuf));
  const iv = crypto.getRandomValues(new Uint8Array(ivBuf));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const pt = new TextEncoder().encode(plaintextJson);
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(ENCRYPTED_BACKUP_SCHEMA) },
    key,
    pt,
  );
  const env: EncryptedBackupEnvelope = {
    schema: ENCRYPTED_BACKUP_SCHEMA,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToB64(salt),
    ivB64: bytesToB64(iv),
    ciphertextB64: bytesToB64(new Uint8Array(ctBuf)),
  };
  return JSON.stringify(env, null, 2);
}

/** True when a JSON string looks like an encrypted ASTRA backup envelope. */
export function isEncryptedBackupEnvelope(text: string): boolean {
  try {
    const obj = JSON.parse(text) as Partial<EncryptedBackupEnvelope>;
    return obj?.schema === ENCRYPTED_BACKUP_SCHEMA;
  } catch {
    return false;
  }
}

/** Decrypt a versioned backup envelope. Rejects wrong passphrases or tampered ciphertexts. */
export async function decryptBackupJson(envelopeJson: string, passphrase: string): Promise<string> {
  const parsed = JSON.parse(envelopeJson) as Partial<EncryptedBackupEnvelope>;
  if (parsed.schema !== ENCRYPTED_BACKUP_SCHEMA || parsed.kdf !== "PBKDF2-SHA256") {
    throw new Error("Unsupported encrypted backup format.");
  }
  const iterations = Number(parsed.iterations);
  if (!Number.isFinite(iterations) || iterations < 100_000 || iterations > 2_000_000) {
    throw new Error("Invalid backup KDF iteration count.");
  }
  if (!parsed.saltB64 || !parsed.ivB64 || !parsed.ciphertextB64) {
    throw new Error("Encrypted backup envelope is incomplete.");
  }
  const salt = b64ToBytes(parsed.saltB64);
  const iv = b64ToBytes(parsed.ivB64);
  const ct = b64ToBytes(parsed.ciphertextB64);
  const key = await deriveKey(passphrase, salt, iterations);
  try {
    const ptBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(ENCRYPTED_BACKUP_SCHEMA) },
      key,
      ct,
    );
    return new TextDecoder().decode(ptBuf);
  } catch {
    throw new Error("Decryption failed — wrong passphrase or modified backup file.");
  }
}
