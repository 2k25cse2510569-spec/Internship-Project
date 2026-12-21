const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { encryptSecret, decryptSecret } = require("../src/utils/crypto");

test("AES-256-GCM encryptSecret / decryptSecret round-trips URI values", () => {
  const key = crypto.randomBytes(32).toString("hex");
  const uri = "mongodb+srv://tenantUser:p4ss@cluster-acme.mongodb.net/tenantos_tenant_acme?retryWrites=true";

  const encrypted = encryptSecret(uri, key);
  assert.equal(encrypted.startsWith("v1:"), true);
  assert.equal(encrypted.includes("p4ss"), false);
  assert.equal(decryptSecret(encrypted, key), uri);
});

test("decryptSecret detects tampered ciphertext and wrong keys", () => {
  const key1 = crypto.randomBytes(32).toString("hex");
  const key2 = crypto.randomBytes(32).toString("hex");
  const encrypted = encryptSecret("mongodb://127.0.0.1:27017/tenant_db", key1);

  assert.throws(() => decryptSecret(encrypted, key2));

  const parts = encrypted.split(":");
  const flippedChar = parts[3][0] === "a" ? "b" : "a";
  parts[3] = flippedChar + parts[3].slice(1);
  assert.throws(() => decryptSecret(parts.join(":"), key1));
});

test("encryptSecret rejects invalid key lengths", () => {
  assert.throws(() => encryptSecret("secret", "tooshort"));
  assert.throws(() => encryptSecret("secret", ""));
});
