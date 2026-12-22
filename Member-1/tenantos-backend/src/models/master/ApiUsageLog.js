const mongoose = require("mongoose");

/**
 * Optional raw API usage audit event (stored in Master DB when USAGE_LOG_RAW_EVENTS=true).
 * Uses a TTL index so historical raw logs automatically expire without manual cleanup.
 */
function createApiUsageLogSchema(ttlDays = 30) {
  const expireAfterSeconds = Math.max(1, ttlDays) * 24 * 60 * 60;

  const schema = new mongoose.Schema(
    {
      tenantId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Tenant",
        required: true,
        index: true,
      },
      subdomain: {
        type: String,
        required: true,
        lowercase: true,
        index: true,
      },
      method: {
        type: String,
        required: true,
      },
      path: {
        type: String,
        required: true,
      },
      statusCode: {
        type: Number,
        required: true,
      },
      responseTimeMs: {
        type: Number,
        required: true,
      },
      timestamp: {
        type: Date,
        default: Date.now,
      },
    },
    {
      versionKey: false,
    }
  );

  schema.index({ timestamp: 1 }, { expireAfterSeconds });
  schema.index({ subdomain: 1, timestamp: -1 });

  return schema;
}

function getApiUsageLogModel(masterConnection, ttlDays = 30) {
  return (
    masterConnection.models.ApiUsageLog ||
    masterConnection.model("ApiUsageLog", createApiUsageLogSchema(ttlDays))
  );
}

module.exports = {
  createApiUsageLogSchema,
  getApiUsageLogModel,
};
