import net from "node:net";

/**
 * Real database reachability check for the Node demo server.
 *
 * This process has no Postgres driver and keeps its data in memory, so the
 * only honest thing it can report about a database is whether the server
 * named by DATABASE_URL accepts TCP connections. It never says "connected":
 * a wrong database name or a bad password still answers on that port. The
 * state is "reachable", with a note that the check is TCP only. Without
 * DATABASE_URL the answer is "not_configured".
 */
export type DatabaseStatus = "reachable" | "unreachable" | "not_configured";

export interface DatabaseHealth {
  status: DatabaseStatus;
  /** What was checked. This server only opens a TCP socket. */
  check: "tcp";
  /** Plain sentence a monitor or human can read without guessing. */
  note: string;
  /** host:port that was probed, when DATABASE_URL is set and valid. */
  target?: string;
  latency_ms?: number;
  error?: string;
}

export const TCP_ONLY_NOTE =
  "TCP check only: the socket opened, but the database name, user, password and schema were not checked.";

const DEFAULT_TIMEOUT_MS = 2000;
const DEFAULT_PG_PORT = 5432;

function parseTarget(raw: string): { host: string; port: number; target: string } {
  const url = new URL(raw);
  const host = url.hostname;
  if (!host) {
    throw new Error("DATABASE_URL has no host");
  }
  const port = url.port ? Number(url.port) : DEFAULT_PG_PORT;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("DATABASE_URL has an invalid port");
  }
  return { host, port, target: `${host}:${port}` };
}

export async function checkDatabase(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DatabaseHealth> {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    return {
      status: "not_configured",
      check: "tcp",
      note: "DATABASE_URL is not set; this server has no database to check.",
      error: "DATABASE_URL is not set; this server has no database",
    };
  }

  let host: string;
  let port: number;
  let target: string;
  try {
    ({ host, port, target } = parseTarget(raw));
  } catch (err) {
    return {
      status: "unreachable",
      check: "tcp",
      note: TCP_ONLY_NOTE,
      error: `DATABASE_URL is not a valid postgres URL: ${(err as Error).message}`,
    };
  }

  const started = Date.now();
  return new Promise<DatabaseHealth>((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (result: DatabaseHealth) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () =>
      finish({
        status: "reachable",
        check: "tcp",
        note: TCP_ONLY_NOTE,
        target,
        latency_ms: Date.now() - started,
      }),
    );
    socket.once("timeout", () =>
      finish({
        status: "unreachable",
        check: "tcp",
        note: TCP_ONLY_NOTE,
        target,
        error: `connection to ${target} timed out after ${timeoutMs}ms`,
      }),
    );
    socket.once("error", (err) =>
      finish({
        status: "unreachable",
        check: "tcp",
        note: TCP_ONLY_NOTE,
        target,
        error: err.message,
      }),
    );
    socket.connect(port, host);
  });
}
