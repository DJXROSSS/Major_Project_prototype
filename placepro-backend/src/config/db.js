
const { Pool } = require("pg");
const dotenv = require("dotenv");
const { logger } = require("../utils/logger");

dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

pool.on("error", (error) => {
  logger.error("database.pool_error", error);
});

/**
 * Run work with a dedicated database client inside a transaction.
 * Commits on success, rolls back on failure, and always releases the client.
 * @param {Function} fn Work to execute with the connected client.
 * @returns {Promise<*>} The value returned by the work.
 */
async function withTransaction(fn) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      logger.error("database.rollback_failed", rollbackError);
    }

    logger.error("database.transaction_failed", err);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Persist an audit event using the shared connection pool.
 * Optional metadata is serialized as JSON before it is stored.
 * @param {number|string} actorId Identifier of the user performing the action.
 * @param {string} actorName Display name of the actor.
 * @param {string} moduleName Application module associated with the event.
 * @param {string} action Description of the action.
 * @param {string} [status='success'] Outcome of the action.
 * @param {object} [metadata] Additional event details.
 * @returns {Promise<void>}
 */
async function writeAuditLog(
  actorId,
  actorName,
  moduleName,
  action,
  status = "success",
  metadata
) {
  await pool.query(
    `INSERT INTO audit_logs
      (actor_id, actor_name, module, action, status, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      actorId,
      actorName,
      moduleName,
      action,
      status,
      metadata ? JSON.stringify(metadata) : null,
    ]
  );
}

module.exports = {
  pool,
  withTransaction,
  writeAuditLog,
};
