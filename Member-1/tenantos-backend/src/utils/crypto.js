const crypto = require("crypto");

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const KEY_LENGTH_BYTES = 32;
const PAYLOAD_VERSION = "v1";

function parseKey(hexKey) {
  if (!hexKey || typeof hexKey !== "string") {
    throw new Error("ENCRYPTION_KEY is not configured.");
  }
  const trimmed = hexKey.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    throw new Error("ENCRYPTION_KEY must be a 64-character hex string (32 bytes).");
  }
  const buf = Buffer.from(trimmed, "hex");
  if (buf.length !== KEY_LENGTH_BYTES) {
    throw new Error("ENCRYPTION_KEY must decode to 32 bytes.");
  }
  return buf;
}

/**
 * Encrypts sensitive strings (such as per-tenant custom MongoDB URIs) using AES-256-GCM.
 * Output format: v1:<ivHex>:<authTagHex>:<ciphertextHex>
 */
function encryptSecret(plaintext, hexKey) {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("Plaintext must be a non-empty string.");
  }

  const key = parseKey(hexKey);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PAYLOAD_VERSION}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts a payload created by encryptSecret(). Throws on wrong key or tampered data.
 */
function decryptSecret(payload, hexKey) {
  if (typeof payload !== "string") {
    throw new Error("Encrypted payload must be a string.");
  }

  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== PAYLOAD_VERSION) {
    throw new Error("Invalid encrypted payload format.");
  }

  const [, ivHex, tagHex, dataHex] = parts;
  const key = parseKey(hexKey);
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(dataHex, "hex");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

module.exports = {
  encryptSecret,
  decryptSecret,
  parseKey,
};
