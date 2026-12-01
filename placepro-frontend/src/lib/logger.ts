type Context = Record<string, unknown>;

/**
 * Write a structured client log entry with its timestamp and context.
 * Selects the console stream corresponding to the severity.
 */
function write(level: "warn" | "error", event: string, context: Context = {}) {
  const entry = { timestamp: new Date().toISOString(), level, event, ...context };
  if (level === "error") console.error(entry);
  else console.warn(entry);
}

export const logger = {
  /**
   * Write a warning event with optional structured context.
   */
  warn: (event: string, context?: Context) => write("warn", event, context),
  /**
   * Write an error event with a serializable error summary and context.
   */
  error: (event: string, error: unknown, context?: Context) => write("error", event, {
    ...context,
    error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
  }),
};
