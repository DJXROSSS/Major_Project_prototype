
const http = require("http");
const https = require("https");
const { logger } = require("../utils/logger");

/**
 * Build a reusable Express handler for one upstream service. The gateway mounts
 * this handler at each service's public route, so the target URL and HTTP
 * transport are resolved once here rather than for every incoming request.
 *
 * Each request is forwarded with its original method, URL, and headers, while
 * its body is streamed directly to the upstream instead of being buffered.
 * The upstream status, headers, and response stream are then passed back to
 * the original client. If the upstream cannot be reached, the handler logs
 * request context and passes a 502 error to Express's shared error handler.
 *
 * @param {string} target Base URL of the upstream service mounted by the gateway.
 * @returns {Function} Express middleware that relays requests and responses.
 */
function createProxy(target) {
  const targetUrl = new URL(target);
  const transport = targetUrl.protocol === "https:" ? https : http;

  return (req, res, next) => {
    // Keep the gateway's path and query string intact, but direct the Host
    // header to the selected upstream rather than leaving it set to the gateway.
    const upstreamRequest = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port,
        method: req.method,
        path: req.originalUrl,
        headers: { ...req.headers, host: targetUrl.host },
      },
      (upstreamResponse) => {
        // Preserve the upstream response metadata and stream its body back
        // without waiting for the complete payload to arrive.
        res.writeHead(upstreamResponse.statusCode || 502, upstreamResponse.headers);
        upstreamResponse.pipe(res);
      }
    );

    upstreamRequest.on("error", (error) => {
      // Express's app-level error middleware formats this error for the client;
      // attach the gateway status/code and context before handing it off.
      logger.error("proxy.upstream_unavailable", error, {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl,
        target: targetUrl.host,
      });
      error.statusCode = 502;
      error.code = "SERVICE_UNAVAILABLE";
      error.message = `Upstream service is unavailable: ${targetUrl.host}`;
      next(error);
    });

    req.pipe(upstreamRequest);
  };
}

module.exports = { createProxy };
