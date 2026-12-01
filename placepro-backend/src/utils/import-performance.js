const { logger } = require("./logger");

/**
 * Create a timer for an import request and its named stages.
 * Durations are measured with the monotonic high-resolution clock.
 */
function createImportPerformance(kind, requestId) {
  const startedAt = process.hrtime.bigint();
  const stages = {};

  /**
   * Run an operation and record its elapsed time, including when it fails.
   * Returns the operation's result and propagates any error.
   */
  async function measure(name, operation) {
    const stageStartedAt = process.hrtime.bigint();
    try {
      return await operation();
    } finally {
      stages[name] = Math.round(Number(process.hrtime.bigint() - stageStartedAt) / 1e6);
    }
  }

  /**
   * Log total and per-stage durations alongside optional request context.
   */
  function log(extra = {}) {
    logger.info("import.performance", {
      requestId,
      kind,
      totalMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6),
      stages,
      ...extra,
    });
  }

  return { measure, log };
}

module.exports = { createImportPerformance };
