const crypto = require("crypto");
const { AppError } = require("./errorHandler");

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Guards internal Master DB admin routes (tenant provisioning, usage summary, detailed pool stats)
 * using constant-time comparison against INTERNAL_ADMIN_KEY.
 */
function createAdminKeyGuard({ config }) {
  return function adminKeyGuard(req, _res, next) {
    if (!config.internalAdminKey) {
      return next(
        new AppError(
          503,
          "ADMIN_KEY_NOT_CONFIGURED",
          "INTERNAL_ADMIN_KEY must be set to access internal platform routes."
        )
      );
    }

    const provided = req.get?.("x-internal-admin-key") || req.headers?.["x-internal-admin-key"];
    if (!provided || !safeEqual(provided, config.internalAdminKey)) {
      return next(
        new AppError(403, "ADMIN_ACCESS_DENIED", "Valid x-internal-admin-key header is required.")
      );
    }

    return next();
  };
}

module.exports = {
  createAdminKeyGuard,
  safeEqual,
};
