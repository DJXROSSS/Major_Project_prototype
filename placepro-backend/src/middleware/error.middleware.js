const { logger } = require("../utils/logger");

/**
 * Log an Express request error and return a consistent JSON error response.
 * Uses the error's status and code when provided, otherwise defaults to HTTP 500.
 */
function errorHandler(err, req, res, _next) {
  logger.error("request.failed", err, {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl,
    statusCode: err.statusCode || 500,
  });

  res.status(err.statusCode || 500).json({
    error: {
      code: err.code || "INTERNAL_SERVER_ERROR",
      message: err.message || "An unexpected error occurred",
      ...(Array.isArray(err.details) ? { details: err.details } : {}),
    },
  });
}

module.exports = { errorHandler };
