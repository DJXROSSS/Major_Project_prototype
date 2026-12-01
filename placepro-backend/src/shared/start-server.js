const { logger } = require("../utils/logger");

/**
 * Start a service and log startup or fatal listener errors.
 * @param {object} app Express application to listen on the supplied port.
 * @param {{name: string, port: number}} options Service name and port.
 * @returns {import('http').Server} The HTTP server instance.
 */
function startServer(app, { name, port }) {
  process.env.SERVICE_NAME = name;
  const server = app.listen(port, () => {
    logger.info("server.started", { port });
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      logger.error("server.port_in_use", error, { port });
    } else {
      logger.error("server.start_failed", error, { port });
    }
    process.exit(1);
  });

  return server;
}

module.exports = { startServer };
