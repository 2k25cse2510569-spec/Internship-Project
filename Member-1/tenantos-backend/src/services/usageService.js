const mongoose = require("mongoose");
const { logger } = require("../utils/logger");
const { AppError } = require("../middleware/errorHandler");

function truncateToUtcHour(date) {
  const d = date instanceof Date ? new Date(date.getTime()) : new Date(date);
  d.setUTCMinutes(0, 0, 0);
  return d;
}

/**
 * Buffered API usage aggregator (Week 3-4).
 *
 * Collects per-tenant HTTP request metrics in memory so request latency is unaffected,
 * then flushes hourly buckets into Master DB (TenantUsageSummary) using bulkWrite $inc.
 * On flush failure, deltas are merged back into memory so counts aren't lost.
 */
class UsageService {
  constructor({
    UsageSummaryModel = null,
    ApiUsageLogModel = null,
    flushIntervalMs = 15000,
    maxBufferSize = 500,
    logRawEvents = false,
  } = {}) {
    this.UsageSummaryModel = UsageSummaryModel;
    this.ApiUsageLogModel = ApiUsageLogModel;
    this.flushIntervalMs = flushIntervalMs;
    this.maxBufferSize = maxBufferSize;
    this.logRawEvents = logRawEvents;

    this.summaryBuffer = new Map();
    this.rawBuffer = [];
    this.pendingFlush = null;
    this.flushTimer = null;

    this.stats = {
      recorded: 0,
      flushedBuckets: 0,
      flushedRawEvents: 0,
      flushErrors: 0,
      droppedRawEvents: 0,
    };
  }

  startFlushLoop() {
    if (this.flushTimer || this.flushIntervalMs <= 0) return;
    this.flushTimer = setInterval(() => {
      this.flush().catch((err) => {
        logger.error("Periodic usage buffer flush failed", { error: err });
      });
    }, this.flushIntervalMs);

    if (typeof this.flushTimer.unref === "function") {
      this.flushTimer.unref();
    }
  }

  stopFlushLoop() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  record({ tenantId, subdomain, method, path, statusCode, responseTimeMs, timestamp = new Date() }) {
    if (!tenantId || !subdomain) return;

    const normalizedSubdomain = String(subdomain).toLowerCase();
    const windowStart = truncateToUtcHour(timestamp);
    const key = `${normalizedSubdomain}|${windowStart.toISOString()}`;

    let bucket = this.summaryBuffer.get(key);
    if (!bucket) {
      bucket = {
        tenantId: String(tenantId),
        subdomain: normalizedSubdomain,
        windowStart,
        requestCount: 0,
        status2xx: 0,
        status4xx: 0,
        status5xx: 0,
        totalResponseTimeMs: 0,
      };
      this.summaryBuffer.set(key, bucket);
    }

    bucket.requestCount += 1;
    bucket.totalResponseTimeMs += Math.max(0, Number(responseTimeMs) || 0);
    if (statusCode >= 200 && statusCode < 400) bucket.status2xx += 1;
    else if (statusCode >= 400 && statusCode < 500) bucket.status4xx += 1;
    else if (statusCode >= 500) bucket.status5xx += 1;

    this.stats.recorded += 1;

    if (this.logRawEvents && this.ApiUsageLogModel) {
      if (this.rawBuffer.length < this.maxBufferSize * 4) {
        this.rawBuffer.push({
          tenantId: mongoose.Types.ObjectId.isValid(tenantId)
            ? new mongoose.Types.ObjectId(tenantId)
            : tenantId,
          subdomain: normalizedSubdomain,
          method,
          path,
          statusCode,
          responseTimeMs: Math.max(0, Number(responseTimeMs) || 0),
          timestamp,
        });
      } else {
        this.stats.droppedRawEvents += 1;
      }
    }

    if (this.rawBuffer.length >= this.maxBufferSize || this.summaryBuffer.size >= this.maxBufferSize) {
      this.flush().catch((err) => {
        logger.error("Threshold usage buffer flush failed", { error: err });
      });
    }
  }

  async flush() {
    if (this.pendingFlush) {
      return this.pendingFlush;
    }

    if (this.summaryBuffer.size === 0 && this.rawBuffer.length === 0) {
      return { flushedBuckets: 0, flushedRawEvents: 0 };
    }

    const summarySnapshot = Array.from(this.summaryBuffer.entries());
    const rawSnapshot = this.rawBuffer;

    this.summaryBuffer = new Map();
    this.rawBuffer = [];

    this.pendingFlush = (async () => {
      let flushedBuckets = 0;
      let flushedRawEvents = 0;

      try {
        if (this.UsageSummaryModel && summarySnapshot.length > 0) {
          const ops = summarySnapshot.map(([, bucket]) => ({
            updateOne: {
              filter: {
                subdomain: bucket.subdomain,
                windowStart: bucket.windowStart,
              },
              update: {
                $setOnInsert: {
                  tenantId: mongoose.Types.ObjectId.isValid(bucket.tenantId)
                    ? new mongoose.Types.ObjectId(bucket.tenantId)
                    : bucket.tenantId,
                  subdomain: bucket.subdomain,
                  windowStart: bucket.windowStart,
                  syncedToBilling: false,
                  syncedAt: null,
                },
                $inc: {
                  requestCount: bucket.requestCount,
                  status2xx: bucket.status2xx,
                  status4xx: bucket.status4xx,
                  status5xx: bucket.status5xx,
                  totalResponseTimeMs: bucket.totalResponseTimeMs,
                },
              },
              upsert: true,
            },
          }));

          await this.UsageSummaryModel.bulkWrite(ops, { ordered: false });
          flushedBuckets = summarySnapshot.length;
          this.stats.flushedBuckets += flushedBuckets;
        }

        if (this.ApiUsageLogModel && rawSnapshot.length > 0) {
          await this.ApiUsageLogModel.insertMany(rawSnapshot, { ordered: false });
          flushedRawEvents = rawSnapshot.length;
          this.stats.flushedRawEvents += flushedRawEvents;
        }

        return { flushedBuckets, flushedRawEvents };
      } catch (err) {
        this.stats.flushErrors += 1;
        // Re-merge failed summary buckets so request counts are preserved for retry
        for (const [key, bucket] of summarySnapshot) {
          const current = this.summaryBuffer.get(key);
          if (!current) {
            this.summaryBuffer.set(key, bucket);
          } else {
            current.requestCount += bucket.requestCount;
            current.status2xx += bucket.status2xx;
            current.status4xx += bucket.status4xx;
            current.status5xx += bucket.status5xx;
            current.totalResponseTimeMs += bucket.totalResponseTimeMs;
          }
        }
        throw err;
      } finally {
        this.pendingFlush = null;
      }
    })();

    return this.pendingFlush;
  }

  async getUsageSummary({ subdomain, from, to, unsyncedOnly = false } = {}) {
    if (!this.UsageSummaryModel) return [];

    const filter = this._buildUsageFilter({ subdomain, from, to, unsyncedOnly });
    return this.UsageSummaryModel.find(filter).sort({ windowStart: -1 }).limit(500).lean();
  }

  _buildUsageFilter({ subdomain, from, to, unsyncedOnly = false } = {}) {
    const filter = {};
    if (subdomain) filter.subdomain = String(subdomain).trim().toLowerCase();
    if (unsyncedOnly) filter.syncedToBilling = false;

    if (from || to) {
      filter.windowStart = {};
      if (from) {
        const fromDate = new Date(from);
        if (Number.isNaN(fromDate.getTime())) {
          throw new AppError(400, "INVALID_DATE_RANGE", `Invalid "from" date: "${from}".`);
        }
        filter.windowStart.$gte = fromDate;
      }
      if (to) {
        const toDate = new Date(to);
        if (Number.isNaN(toDate.getTime())) {
          throw new AppError(400, "INVALID_DATE_RANGE", `Invalid "to" date: "${to}".`);
        }
        filter.windowStart.$lte = toDate;
      }
    }

    return filter;
  }

  /**
   * Aggregates hourly usage buckets into per-tenant billing totals via MongoDB
   * aggregation pipeline ($match -> $group -> $project -> $sort).
   */
  async getTenantTotals({ from, to, unsyncedOnly = false } = {}) {
    if (!this.UsageSummaryModel || typeof this.UsageSummaryModel.aggregate !== "function") {
      return [];
    }

    const match = this._buildUsageFilter({ from, to, unsyncedOnly });
    return this.UsageSummaryModel.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$subdomain",
          tenantId: { $first: "$tenantId" },
          bucketCount: { $sum: 1 },
          totalRequests: { $sum: "$requestCount" },
          status2xx: { $sum: "$status2xx" },
          status4xx: { $sum: "$status4xx" },
          status5xx: { $sum: "$status5xx" },
          totalResponseTimeMs: { $sum: "$totalResponseTimeMs" },
          firstWindow: { $min: "$windowStart" },
          lastWindow: { $max: "$windowStart" },
        },
      },
      {
        $project: {
          _id: 0,
          subdomain: "$_id",
          tenantId: 1,
          bucketCount: 1,
          totalRequests: 1,
          status2xx: 1,
          status4xx: 1,
          status5xx: 1,
          avgResponseTimeMs: {
            $cond: [
              { $gt: ["$totalRequests", 0] },
              { $round: [{ $divide: ["$totalResponseTimeMs", "$totalRequests"] }, 2] },
              0,
            ],
          },
          errorRate: {
            $cond: [
              { $gt: ["$totalRequests", 0] },
              {
                $round: [
                  { $divide: [{ $add: ["$status4xx", "$status5xx"] }, "$totalRequests"] },
                  4,
                ],
              },
              0,
            ],
          },
          firstWindow: 1,
          lastWindow: 1,
        },
      },
      { $sort: { totalRequests: -1, subdomain: 1 } },
    ]);
  }

  /**
   * Idempotently marks hourly usage buckets as synced to Stripe billing.
   * Only updates buckets where syncedToBilling is currently false.
   */
  async markBucketsSynced(bucketIds) {
    if (!Array.isArray(bucketIds) || bucketIds.length === 0) {
      throw new AppError(400, "INVALID_BUCKET_IDS", "bucketIds must be a non-empty array.");
    }
    if (bucketIds.length > 500) {
      throw new AppError(
        400,
        "TOO_MANY_BUCKET_IDS",
        "A maximum of 500 bucketIds may be acknowledged per request."
      );
    }

    const validIds = [];
    for (const rawId of bucketIds) {
      const id = String(rawId || "").trim();
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new AppError(400, "INVALID_BUCKET_IDS", `Invalid ObjectId in bucketIds: "${id}".`);
      }
      validIds.push(new mongoose.Types.ObjectId(id));
    }

    if (!this.UsageSummaryModel || typeof this.UsageSummaryModel.updateMany !== "function") {
      return { matchedCount: 0, modifiedCount: 0 };
    }

    const syncedAt = new Date();
    const result = await this.UsageSummaryModel.updateMany(
      { _id: { $in: validIds }, syncedToBilling: false },
      { $set: { syncedToBilling: true, syncedAt } }
    );

    return {
      matchedCount: result?.matchedCount ?? 0,
      modifiedCount: result?.modifiedCount ?? 0,
      syncedAt,
    };
  }

  getBufferStats() {
    return {
      bufferedBuckets: this.summaryBuffer.size,
      bufferedRawEvents: this.rawBuffer.length,
      ...this.stats,
    };
  }
}

module.exports = {
  UsageService,
  truncateToUtcHour,
};
