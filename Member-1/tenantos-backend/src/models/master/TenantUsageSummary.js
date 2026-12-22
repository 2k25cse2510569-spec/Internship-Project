const mongoose = require("mongoose");

/**
 * Hourly aggregated API usage bucket per tenant (Master DB).
 * Designed specifically for Member 2's Stripe metered billing cron job to query
 * cleanly with O(1) atomic $inc bulkWrite updates per flush interval.
 */
const tenantUsageSummarySchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
    },
    subdomain: {
      type: String,
      required: true,
      lowercase: true,
    },
    // Truncated UTC hour start (e.g. 2026-12-21T13:00:00.000Z)
    windowStart: {
      type: Date,
      required: true,
    },
    requestCount: {
      type: Number,
      default: 0,
    },
    status2xx: {
      type: Number,
      default: 0,
    },
    status4xx: {
      type: Number,
      default: 0,
    },
    status5xx: {
      type: Number,
      default: 0,
    },
    totalResponseTimeMs: {
      type: Number,
      default: 0,
    },
    // Flag allowing Member 2's billing cron to mark buckets as reported to Stripe
    syncedToBilling: {
      type: Boolean,
      default: false,
      index: true,
    },
    syncedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

tenantUsageSummarySchema.index({ subdomain: 1, windowStart: 1 }, { unique: true });
tenantUsageSummarySchema.index({ tenantId: 1, windowStart: -1 });

function getTenantUsageSummaryModel(masterConnection) {
  return (
    masterConnection.models.TenantUsageSummary ||
    masterConnection.model("TenantUsageSummary", tenantUsageSummarySchema)
  );
}

module.exports = {
  tenantUsageSummarySchema,
  getTenantUsageSummaryModel,
};
