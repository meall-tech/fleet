import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const VERSION = 1;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SCRYPT_N = 1 << 14;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const MAX_PASSPHRASE_BYTES = 1024;
const MIN_PASSPHRASE_BYTES = 12;
const MAX_PLAINTEXT_BYTES = 10 * 1024 * 1024;
const MAX_ENVELOPE_BYTES = 14 * 1024 * 1024;

type Envelope = {
  version: number;
  salt: string;
  nonce: string;
  ciphertext: string;
  tag: string;
};

function passphraseBytes(passphrase: string): Buffer {
  if (typeof passphrase !== "string") throw new TypeError("passphrase must be a string");
  const bytes = Buffer.from(passphrase, "utf8");
  if (bytes.length < MIN_PASSPHRASE_BYTES) throw new Error("passphrase is too weak");
  if (bytes.length > MAX_PASSPHRASE_BYTES) throw new Error("passphrase is too long");
  return bytes;
}

function deriveKey(passphrase: Buffer, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, KEY_BYTES, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 });
}

function decodeBase64(value: unknown, expectedBytes?: number): Buffer {
  if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error("invalid bundle envelope");
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value || (expectedBytes !== undefined && decoded.length !== expectedBytes)) {
    throw new Error("invalid bundle envelope");
  }
  return decoded;
}

/** Encrypt a JSON-serializable network bundle into a portable authenticated envelope. */
export function sealNetworkBundle(value: unknown, passphrase: string): string {
  const secret = passphraseBytes(passphrase);
  const plaintext = JSON.stringify(value);
  if (plaintext === undefined) throw new TypeError("bundle must be JSON-serializable");
  const input = Buffer.from(plaintext, "utf8");
  if (input.length > MAX_PLAINTEXT_BYTES) throw new Error("bundle is too large");

  const salt = randomBytes(SALT_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(secret, salt), nonce);
  const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
  const envelope: Envelope = {
    version: VERSION,
    salt: salt.toString("base64"),
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
  return JSON.stringify(envelope);
}

/** Authenticate and decrypt a portable network bundle envelope. */
export function openNetworkBundle(encoded: string, passphrase: string): unknown {
  const secret = passphraseBytes(passphrase);
  if (typeof encoded !== "string" || Buffer.byteLength(encoded, "utf8") > MAX_ENVELOPE_BYTES) {
    throw new Error("invalid bundle envelope");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(encoded);
  } catch {
    throw new Error("invalid bundle envelope");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid bundle envelope");
  const envelope = parsed as Record<string, unknown>;
  if (envelope.version !== VERSION) throw new Error("unsupported bundle version");
  if (Object.keys(envelope).length !== 5 || !["version", "salt", "nonce", "ciphertext", "tag"].every((key) => key in envelope)) {
    throw new Error("invalid bundle envelope");
  }
  const salt = decodeBase64(envelope.salt, SALT_BYTES);
  const nonce = decodeBase64(envelope.nonce, NONCE_BYTES);
  const ciphertext = decodeBase64(envelope.ciphertext);
  const tag = decodeBase64(envelope.tag, TAG_BYTES);
  if (ciphertext.length > MAX_PLAINTEXT_BYTES) throw new Error("bundle is too large");

  const decipher = createDecipheriv("aes-256-gcm", deriveKey(secret, salt), nonce);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error("bundle is too large");
  try {
    return JSON.parse(plaintext.toString("utf8")) as unknown;
  } catch {
    throw new Error("invalid decrypted bundle");
  }
}
