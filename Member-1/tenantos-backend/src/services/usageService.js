const mongoose = require("mongoose");
const { logger } = require("../utils/logger");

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

    const filter = {};
    if (subdomain) filter.subdomain = String(subdomain).toLowerCase();
    if (unsyncedOnly) filter.syncedToBilling = false;
    if (from || to) {
      filter.windowStart = {};
      if (from) filter.windowStart.$gte = new Date(from);
      if (to) filter.windowStart.$lte = new Date(to);
    }

    return this.UsageSummaryModel.find(filter).sort({ windowStart: -1 }).limit(500).lean();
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
