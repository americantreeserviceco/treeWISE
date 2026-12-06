import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import pg from "pg";
import { sessionHash } from "../auth.mjs";
import { createStaff } from "../postgres.mjs";

const databaseUrl = process.env.TREEWISE_HTTP_TEST_DATABASE_URL;

test("PostgreSQL inquiry workflow over HTTP", {
  skip: !databaseUrl && "Set TREEWISE_HTTP_TEST_DATABASE_URL to a fresh disposable treewise_verify database",
  timeout: 60_000
}, async (t) => {
  const runtimeUrl = new URL(databaseUrl);
  assert.equal(runtimeUrl.pathname, "/treewise_verify", "Use a dedicated test database");
  assert.ok(["localhost", "127.0.0.1"].includes(runtimeUrl.hostname), "Use a local test database");

  const admin = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
  t.after(() => admin.end());
  const runtimePassword = randomBytes(24).toString("hex");
  let stage = "apply migration and provision runtime role";

  try {
    await admin.query(await readFile(new URL("../db/001_init.sql", import.meta.url), "utf8"));
    await admin.query(`
      CREATE ROLE treewise_runtime LOGIN PASSWORD '${runtimePassword}';
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO treewise_runtime;
      GRANT SELECT ON treewise_staff TO treewise_runtime;
      GRANT SELECT, INSERT, DELETE ON treewise_sessions TO treewise_runtime;
      GRANT SELECT, INSERT, UPDATE ON treewise_inquiries TO treewise_runtime;
      GRANT INSERT ON treewise_inquiry_events TO treewise_runtime;
      GRANT USAGE ON SEQUENCE treewise_inquiry_events_id_seq TO treewise_runtime;
    `);

    runtimeUrl.username = "treewise_runtime";
    runtimeUrl.password = runtimePassword;
    const runtime = new pg.Client({ connectionString: runtimeUrl.href, connectionTimeoutMillis: 5_000 });
    try {
      await runtime.connect();
      const { rows: [privileges] } = await runtime.query(`
        SELECT current_user AS role,
               has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_objects,
               has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_schemas
      `);
      assert.deepEqual(privileges, {
        role: "treewise_runtime", can_create_objects: false, can_create_schemas: false
      });
    } finally {
      await runtime.end();
    }

    const username = "synthetic_staff";
    const password = randomBytes(24).toString("hex");
    const staff = await createStaff(admin, { username, password, displayName: "Synthetic Staff" });

    stage = "start unmodified treeWISE HTTP server";
    const reservation = createServer();
    reservation.listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const { port } = reservation.address();
    await new Promise((resolve, reject) => {
      reservation.close(error => error ? reject(error) : resolve());
    });

    const app = spawn(process.execPath, ["server.mjs"], {
      cwd: new URL("../", import.meta.url),
      env: {
        ...process.env, PORT: String(port), DATABASE_URL: runtimeUrl.href,
        TREEWISE_STORAGE: "postgres", ENABLE_INQUIRY_INTAKE: "true"
      },
      stdio: "ignore"
    });
    const appClosed = new Promise(resolve => app.once("close", resolve));
    let spawnError;
    app.on("error", error => { spawnError = error.code || error.name; });
    t.after(async () => {
      app.kill();
      await appClosed;
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const configPath = "/api/inquiry/config";
    const deadline = Date.now() + 10_000;
    let ready;
    while (Date.now() < deadline) {
      if (spawnError || app.exitCode !== null || app.signalCode !== null) {
        assert.fail("treeWISE exited before becoming ready");
      }
      ready = await fetch(baseUrl + configPath, { signal: AbortSignal.timeout(500) }).catch(() => null);
      if (ready) break;
      await delay(100);
    }
    assert.equal(ready?.status, 200, "Inquiry config readiness status");
    assert.deepEqual(await ready.json(), {
      enabled: true, photosSupported: false, delivery: "private-database"
    });

    async function request(method, path, expected, { token, body } = {}) {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body) headers["Content-Type"] = "application/json";
      const response = await fetch(baseUrl + path, {
        method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5_000)
      });
      assert.equal(response.status, expected, `${method} ${path}`);
      return response.json();
    }

    stage = "submit synthetic inquiry and reject anonymous staff access";
    const inquiry = await request("POST", "/api/inquiries", 201, { body: {
      name: "Synthetic Customer", email: "customer@example.invalid",
      description: "Synthetic inquiry for the PostgreSQL HTTP test.", consent: true
    } });
    assert.equal(inquiry.status, "saved-to-database");
    assert.equal(inquiry.deliveredToOffice, false);
    const staffPath = "/api/staff/inquiries";
    await request("GET", staffPath, 401);

    stage = "sign in, review inquiry and verify audit record";
    const login = () => request("POST", "/api/staff/login", 200, { body: { username, password } });
    const { token, staff: signedIn } = await login();
    assert.equal(signedIn.id, staff.id);
    const { items } = await request("GET", staffPath, 200, { token });
    assert.equal(items.find(item => item.id === inquiry.reference)?.status, "pending");
    const change = { status: "reviewing", note: "Synthetic review started" };
    await request("PATCH", `${staffPath}/${inquiry.reference}`, 200, { token, body: change });
    const audit = await admin.query(`
      SELECT e.inquiry_id, e.staff_id, e.status, e.note, i.status AS inquiry_status
      FROM treewise_inquiry_events AS e JOIN treewise_inquiries AS i ON i.id = e.inquiry_id
      WHERE e.inquiry_id = $1
    `, [inquiry.reference]);
    assert.deepEqual(audit.rows, [{
      inquiry_id: inquiry.reference, staff_id: staff.id, ...change, inquiry_status: "reviewing"
    }]);

    stage = "revoke logged-out session";
    const logout = await request("POST", "/api/staff/logout", 200, { token });
    assert.equal(logout.loggedOut, true);
    await request("GET", staffPath, 401, { token });
    const deleted = await admin.query("SELECT 1 FROM treewise_sessions WHERE token_hash = $1", [sessionHash(token)]);
    assert.equal(deleted.rowCount, 0);

    stage = "reject a separately expired session";
    const fresh = await login();
    await request("GET", staffPath, 200, { token: fresh.token });
    const expired = await admin.query(
      "UPDATE treewise_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE token_hash = $1",
      [sessionHash(fresh.token)]
    );
    assert.equal(expired.rowCount, 1);
    await request("GET", staffPath, 401, { token: fresh.token });
  } catch (error) {
    // Avoid exposing connection details from driver errors.
    if (error instanceof assert.AssertionError) {
      throw new Error(`${stage}: ${error.message}`);
    }
    throw new Error(`${stage} failed (${error.code || error.name})`);
  }
});
