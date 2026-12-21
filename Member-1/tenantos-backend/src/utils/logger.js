const REDACTED_KEYS = new Set([
  "password",
  "dburi",
  "encrypteddburi",
  "authorization",
  "token",
  "secret",
  "jwtsecret",
  "encryptionkey",
  "internaladminkey",
  "apikey",
]);

function sanitize(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1));
  if (typeof value !== "object") return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = sanitize(val, depth + 1);
    }
  }
  return out;
}

function writeLog(level, message, meta = {}) {
  if (process.env.NODE_ENV === "test" && process.env.LOG_IN_TESTS !== "true") {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...sanitize(meta),
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

const logger = {
  info: (message, meta) => writeLog("info", message, meta),
  warn: (message, meta) => writeLog("warn", message, meta),
  error: (message, meta) => writeLog("error", message, meta),
  audit: (event, meta) => writeLog("warn", event, { category: "SECURITY_AUDIT", event, ...meta }),
};

module.exports = {
  logger,
  sanitize,
};
