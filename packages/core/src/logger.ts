/**
 * Minimal, dependency-free structured logger.
 *
 * Everything in this project is meant to be evidence-driven and auditable, so the
 * core emits verbose, leveled logs. Secrets (the backup password, derived keys)
 * must NEVER be passed to the logger.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  readonly level: LogLevel;
  child(scope: string): Logger;
  debug(message: string, data?: Record<string, unknown>): void;
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
}

function envLevel(): LogLevel {
  const raw = (process.env.IDR_LOG_LEVEL ?? "info").toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

class ConsoleLogger implements Logger {
  constructor(
    public readonly level: LogLevel,
    private readonly scope: string,
  ) {}

  child(scope: string): Logger {
    const nextScope = this.scope ? `${this.scope}:${scope}` : scope;
    return new ConsoleLogger(this.level, nextScope);
  }

  private emit(level: LogLevel, message: string, data?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.level]) return;
    const ts = new Date().toISOString();
    const prefix = `${ts} ${level.toUpperCase().padEnd(5)} [${this.scope || "core"}]`;
    if (data && Object.keys(data).length > 0) {
      // eslint-disable-next-line no-console
      console[level === "debug" ? "log" : level](`${prefix} ${message}`, data);
    } else {
      // eslint-disable-next-line no-console
      console[level === "debug" ? "log" : level](`${prefix} ${message}`);
    }
  }

  debug(message: string, data?: Record<string, unknown>): void {
    this.emit("debug", message, data);
  }
  info(message: string, data?: Record<string, unknown>): void {
    this.emit("info", message, data);
  }
  warn(message: string, data?: Record<string, unknown>): void {
    this.emit("warn", message, data);
  }
  error(message: string, data?: Record<string, unknown>): void {
    this.emit("error", message, data);
  }
}

export function createLogger(scope = "core"): Logger {
  return new ConsoleLogger(envLevel(), scope);
}
