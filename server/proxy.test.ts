import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Guards the proxy layer in server.ts. The login bypass that shipped once came
 * from this layer answering /api itself, so these tests hold it to the three
 * promises it makes:
 *
 *   1. /api is forwarded to the Go API, body included.
 *   2. When the API is down the answer is 502, never a demo login.
 *   3. /healthz copies the API's readiness, so an unready API is 503 here.
 *
 * No database is needed: a stub stands in for the Go API, and the app runs in
 * production mode, where the in-memory mock is banned.
 */

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STARTUP_TIMEOUT_MS = 20_000;
const TEST_TIMEOUT_MS = 40_000;

interface Stub {
  origin: string;
  requests: Array<{ method: string; url: string; body: string }>;
  close: () => Promise<void>;
}

interface App {
  base: string;
  output: () => string;
  stop: () => void;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("could not read the probe port"));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

/** A stand-in for the Go API: records what it receives, answers what it is told. */
async function startStub(status: number, payload: unknown): Promise<Stub> {
  const requests: Stub["requests"] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({
        method: req.method ?? "",
        url: req.url ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
      });
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("stub server has no port");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function waitForResponse(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`server.ts exited before it answered (code ${child.exitCode})`);
    }
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`server.ts did not answer ${url} within ${STARTUP_TIMEOUT_MS}ms`);
}

async function startApp(apiOrigin: string): Promise<App> {
  const port = await freePort();
  let output = "";
  const child = spawn(process.execPath, ["--import", "tsx/esm", "server.ts"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      API_ORIGIN: apiOrigin,
      DATABASE_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });

  const base = `http://127.0.0.1:${port}`;
  await waitForResponse(`${base}/healthz`, child);

  return {
    base,
    output: () => output,
    stop: () => {
      child.kill("SIGKILL");
    },
  };
}

async function withApp(
  apiOrigin: string,
  run: (app: App) => Promise<void>,
): Promise<void> {
  const app = await startApp(apiOrigin);
  try {
    await run(app);
  } finally {
    app.stop();
  }
}

test(
  "forwards POST /api to the Go API with the request body",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const stub = await startStub(200, { status: "stub", marker: "reached-the-api" });
    try {
      await withApp(stub.origin, async (app) => {
        const body = JSON.stringify({ identifier: "admin@demo.test", password: "secret" });
        const response = await fetch(`${app.base}/api/v1/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });

        assert.equal(response.status, 200, app.output());
        const answered = (await response.json()) as { marker?: string };
        assert.equal(answered.marker, "reached-the-api");

        // The startup probe asks the stub /health/ready through /healthz, so
        // look only at the request this test made.
        const loginRequests = stub.requests.filter((entry) => entry.url === "/api/v1/auth/login");
        assert.equal(loginRequests.length, 1, "the API must receive exactly one login request");
        const [received] = loginRequests;
        assert.equal(received.method, "POST");
        assert.equal(received.body, body, "the body must reach the API untouched");
      });
    } finally {
      await stub.close();
    }
  },
);

test(
  "answers 502 instead of a demo login when the Go API is down",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const deadPort = await freePort();
    await withApp(`http://127.0.0.1:${deadPort}`, async (app) => {
      const response = await fetch(`${app.base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: "admin@demo.test", password: "anything" }),
      });

      assert.equal(response.status, 502, app.output());
      const payload = (await response.json()) as {
        code?: string;
        token_pair?: unknown;
      };
      assert.equal(payload.code, "API_UNAVAILABLE");
      assert.equal(payload.token_pair, undefined, "a login must never be answered locally");
    });
  },
);

test(
  "/healthz is 503 when the Go API reports the database unready",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const stub = await startStub(503, {
      status: "unready",
      dependency: "database",
      error: "database unreachable",
    });
    try {
      await withApp(stub.origin, async (app) => {
        const response = await fetch(`${app.base}/healthz`);
        assert.equal(response.status, 503, app.output());

        const payload = (await response.json()) as {
          ready?: boolean;
          upstream_status?: number;
          readiness?: { status?: string; dependency?: string };
        };
        assert.equal(payload.ready, false);
        assert.equal(payload.upstream_status, 503);
        assert.equal(payload.readiness?.status, "unready");
        assert.equal(payload.readiness?.dependency, "database");
      });
    } finally {
      await stub.close();
    }
  },
);

test(
  "/healthz is 200 only when the Go API reports ready",
  { timeout: TEST_TIMEOUT_MS },
  async () => {
    const stub = await startStub(200, { status: "ready" });
    try {
      await withApp(stub.origin, async (app) => {
        const response = await fetch(`${app.base}/healthz`);
        assert.equal(response.status, 200, app.output());
        const payload = (await response.json()) as {
          ready?: boolean;
          readiness?: { status?: string };
        };
        assert.equal(payload.ready, true);
        assert.equal(payload.readiness?.status, "ready");
      });
    } finally {
      await stub.close();
    }
  },
);
