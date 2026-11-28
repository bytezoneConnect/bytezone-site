const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "bytezone-reset-admin-test-"));
process.env.BYTEZONE_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
process.env.BYTEZONE_DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.NODE_ENV = "test";

const { db, migrate } = require("../src/database");
const { digest, encryptJson, hashPassword, normalizeEmail, verifyPassword } = require("../src/security");
const {
  assertExpectedDatabasePath,
  resetAdminPassword,
  verifyProductionDatabaseTarget,
  verifyVolumeIdentity,
} = require("../scripts/reset-admin-password");

test("reset target guard rejects non-production and non-canonical database configuration", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDatabasePath = process.env.BYTEZONE_DATABASE_PATH;
  try {
    process.env.NODE_ENV = "test";
    process.env.BYTEZONE_DATABASE_PATH = "/app/data/bytezone.sqlite";
    assert.throws(verifyProductionDatabaseTarget, /only in the production service environment/);

    process.env.NODE_ENV = "production";
    delete process.env.BYTEZONE_DATABASE_PATH;
    assert.throws(verifyProductionDatabaseTarget, /must point to the documented Railway production database/);

    process.env.BYTEZONE_DATABASE_PATH = "./data/bytezone.sqlite";
    assert.throws(verifyProductionDatabaseTarget, /must point to the documented Railway production database/);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalDatabasePath === undefined) delete process.env.BYTEZONE_DATABASE_PATH;
    else process.env.BYTEZONE_DATABASE_PATH = originalDatabasePath;
  }
});

test("reset target guard rejects paths that resolve outside the documented database file", () => {
  const expectedPath = path.join(temporaryDirectory, "expected.sqlite");
  assert.throws(
    () => assertExpectedDatabasePath(expectedPath, expectedPath, () => path.join(temporaryDirectory, "other.sqlite")),
    /must resolve directly to the documented database file/,
  );
});

test("reset target guard requires a regular matching production volume marker", () => {
  const markerPath = path.join(temporaryDirectory, ".bytezone-volume-id");
  fs.writeFileSync(markerPath, "railway-volume-123\n");
  assert.doesNotThrow(() => verifyVolumeIdentity("railway-volume-123", markerPath));
  assert.throws(
    () => verifyVolumeIdentity("different-volume", markerPath),
    /does not match BYTEZONE_EXPECTED_VOLUME_ID/,
  );
  assert.throws(
    () => verifyVolumeIdentity("", markerPath),
    /BYTEZONE_EXPECTED_VOLUME_ID must be configured/,
  );
});

test("production target guard validates path, SQLite file, mount, and volume marker together", () => {
  let mounted = true;
  let markerValue = "railway-volume-123\n";
  const fakeFileSystem = {
    realpathSync: (filePath) => filePath,
    openSync: () => 1,
    fstatSync: () => ({ isFile: () => true }),
    readSync: (descriptor, buffer, offset, length) => {
      Buffer.from("SQLite format 3\u0000").copy(buffer, offset, 0, length);
      return length;
    },
    closeSync: () => {},
    readFileSync: (filePath) => filePath === "/proc/self/mountinfo"
      ? mounted ? "1 0 0:1 / /app/data rw - ext4 /dev/railway-volume rw\n" : "1 0 0:1 / / rw - overlay overlay rw\n"
      : markerValue,
    lstatSync: () => ({
      isFile: () => true,
      isSymbolicLink: () => false,
      size: Buffer.byteLength(markerValue),
    }),
  };
  const options = {
    environment: {
      NODE_ENV: "production",
      BYTEZONE_DATABASE_PATH: "/app/data/bytezone.sqlite",
      BYTEZONE_EXPECTED_VOLUME_ID: "railway-volume-123",
    },
    fileSystem: fakeFileSystem,
    pathApi: path.posix,
  };

  assert.doesNotThrow(() => verifyProductionDatabaseTarget(options));
  mounted = false;
  assert.throws(() => verifyProductionDatabaseTarget(options), /volume is not mounted/);
  mounted = true;
  markerValue = "different-volume\n";
  assert.throws(() => verifyProductionDatabaseTarget(options), /does not match BYTEZONE_EXPECTED_VOLUME_ID/);
});

test("admin password reset updates only an existing administrator password hash", async (t) => {
  t.after(async () => {
    await db.close();
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  });
  await migrate();
  db.exec("CREATE TABLE analytics_safety_records (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
  db.prepare("INSERT INTO analytics_safety_records (id, payload) VALUES (?, ?)").run(1, "preserve-this-analytics-record");
  const analyticsBefore = db.prepare("SELECT * FROM analytics_safety_records").all();

  async function insertUser(email, role, password) {
    const normalizedEmail = normalizeEmail(email);
    const id = crypto.randomUUID();
    db.prepare(`
      INSERT INTO users (id, email_digest, encrypted_profile, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      id,
      digest(normalizedEmail),
      encryptJson({ email: normalizedEmail, name: role }),
      await hashPassword(password),
      role,
      new Date().toISOString(),
    );
    return id;
  }

  const adminId = await insertUser("admin@example.test", "admin", "old-admin-password-12");
  const customerId = await insertUser("customer@example.test", "customer", "customer-password-12");
  const adminBefore = db.prepare("SELECT * FROM users WHERE id = ?").get(adminId);
  const customerBefore = db.prepare("SELECT * FROM users WHERE id = ?").get(customerId);
  const userCountBefore = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;

  await resetAdminPassword({ email: " ADMIN@example.test ", password: "new-admin-password-34" });

  const adminAfter = db.prepare("SELECT * FROM users WHERE id = ?").get(adminId);
  const customerAfter = db.prepare("SELECT * FROM users WHERE id = ?").get(customerId);
  assert.equal(adminAfter.role, "admin");
  assert.ok(adminAfter.password_hash !== adminBefore.password_hash, "administrator password hash should change");
  assert.ok(await verifyPassword("new-admin-password-34", adminAfter.password_hash));
  assert.equal(await verifyPassword("old-admin-password-12", adminAfter.password_hash), false);
  assert.equal(adminAfter.id === adminBefore.id, true);
  assert.equal(adminAfter.email_digest === adminBefore.email_digest, true);
  assert.equal(adminAfter.encrypted_profile === adminBefore.encrypted_profile, true);
  assert.equal(adminAfter.created_at === adminBefore.created_at, true);
  assert.equal(customerAfter.password_hash === customerBefore.password_hash, true);
  assert.equal(customerAfter.encrypted_profile === customerBefore.encrypted_profile, true);
  assert.equal(customerAfter.role, customerBefore.role);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").get().count, userCountBefore);
  assert.deepEqual(db.prepare("SELECT * FROM analytics_safety_records").all(), analyticsBefore);

  const adminHashAfterReset = adminAfter.password_hash;
  await assert.rejects(
    resetAdminPassword({ email: "customer@example.test", password: "another-new-password-56" }),
    /No matching administrator account was updated/,
  );
  await assert.rejects(
    resetAdminPassword({ email: "missing@example.test", password: "another-new-password-56" }),
    /No matching administrator account was updated/,
  );

  assert.equal(db.prepare("SELECT password_hash FROM users WHERE id = ?").get(adminId).password_hash === adminHashAfterReset, true);
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE id = ?").get(customerId).password_hash === customerBefore.password_hash, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users").get().count, userCountBefore);

  const repositoryRoot = path.resolve(__dirname, "..");
  const blockedWriter = spawnSync(process.execPath, ["-e", "require('./src/database')"], {
    cwd: repositoryRoot,
    env: process.env,
    encoding: "utf8",
  });
  assert.notEqual(blockedWriter.status, 0);
  assert.match(blockedWriter.stderr, /already open by another process/);

  await db.close();
  const afterRelease = spawnSync(process.execPath, [
    "-e",
    "const { db } = require('./src/database'); db.ready().then(() => db.close()).catch((error) => { console.error(error.message); process.exitCode = 1; });",
  ], {
    cwd: repositoryRoot,
    env: process.env,
    encoding: "utf8",
  });
  assert.equal(afterRelease.status, 0);
});
