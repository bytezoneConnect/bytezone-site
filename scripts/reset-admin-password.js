require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const prompts = require("prompts");
const { digest, hashPassword, normalizeEmail } = require("../src/security");

const productionDatabasePath = "/app/data/bytezone.sqlite";
const productionVolumeMarkerPath = "/app/data/.bytezone-volume-id";

function assertExpectedDatabasePath(configuredPath, expectedPath, resolvePath = fs.realpathSync, pathApi = path) {
  if (!configuredPath || !pathApi.isAbsolute(configuredPath) || pathApi.resolve(configuredPath) !== expectedPath) {
    throw new Error("BYTEZONE_DATABASE_PATH must point to the documented Railway production database.");
  }
  if (resolvePath(configuredPath) !== expectedPath) {
    throw new Error("The configured production database path must resolve directly to the documented database file.");
  }
}

function verifyVolumeIdentity(
  expectedVolumeId = process.env.BYTEZONE_EXPECTED_VOLUME_ID,
  markerPath = productionVolumeMarkerPath,
  fileSystem = fs,
) {
  if (typeof expectedVolumeId !== "string" || !expectedVolumeId || expectedVolumeId.trim() !== expectedVolumeId) {
    throw new Error("BYTEZONE_EXPECTED_VOLUME_ID must be configured with the intended Railway volume ID.");
  }

  const markerStats = fileSystem.lstatSync(markerPath);
  if (!markerStats.isFile() || markerStats.isSymbolicLink() || markerStats.size > 256) {
    throw new Error("The Railway volume identity marker is missing or invalid.");
  }
  const markerVolumeId = fileSystem.readFileSync(markerPath, "utf8").trim();
  if (!markerVolumeId || markerVolumeId !== expectedVolumeId) {
    throw new Error("The mounted volume identity marker does not match BYTEZONE_EXPECTED_VOLUME_ID.");
  }
}

function verifyProductionDatabaseTarget({
  environment = process.env,
  fileSystem = fs,
  pathApi = path,
  mountInfoPath = "/proc/self/mountinfo",
} = {}) {
  if (environment.NODE_ENV !== "production") {
    throw new Error("Run this command only in the production service environment.");
  }

  const configuredPath = environment.BYTEZONE_DATABASE_PATH;
  assertExpectedDatabasePath(
    configuredPath,
    productionDatabasePath,
    (candidate) => fileSystem.realpathSync(candidate),
    pathApi,
  );

  const databaseDescriptor = fileSystem.openSync(configuredPath, "r");
  try {
    const stats = fileSystem.fstatSync(databaseDescriptor);
    const header = Buffer.alloc(16);
    const bytesRead = fileSystem.readSync(databaseDescriptor, header, 0, header.length, 0);
    if (!stats.isFile() || bytesRead !== 16 || header.toString("utf8") !== "SQLite format 3\u0000") {
      throw new Error("The configured production database is not an existing SQLite database file.");
    }
  } finally {
    fileSystem.closeSync(databaseDescriptor);
  }

  const mountInfo = fileSystem.readFileSync(mountInfoPath, "utf8");
  const mountPoints = mountInfo.split(/\r?\n/).map((line) => line.split(" ")[4]
    ?.replace(/\\040/g, " ")
    .replace(/\\011/g, "\t")
    .replace(/\\134/g, "\\"));
  if (!mountPoints.includes("/app/data")) {
    throw new Error("The documented Railway database volume is not mounted at /app/data.");
  }
  verifyVolumeIdentity(environment.BYTEZONE_EXPECTED_VOLUME_ID, productionVolumeMarkerPath, fileSystem);
}

async function resetAdminPassword({ email, password }, databaseModule) {
  const normalizedEmail = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("Enter a valid administrator email address.");
  }
  if (typeof password !== "string" || password.length < 12 || password.length > 200) {
    throw new Error("Password must be 12 to 200 characters.");
  }

  const { db } = databaseModule || require("../src/database");
  await db.ready();
  const passwordHash = await hashPassword(password);
  const updatePassword = db.transaction(() => {
    const result = db.prepare(`
      UPDATE users
      SET password_hash = ?
      WHERE email_digest = ? AND role = 'admin'
    `).run(passwordHash, digest(normalizedEmail));
    if (result.changes !== 1) {
      throw new Error("No matching administrator account was updated.");
    }
  });
  updatePassword();
}

async function main() {
  verifyProductionDatabaseTarget();
  const databaseModule = require("../src/database");
  try {
    await databaseModule.db.ready();
    if (!databaseModule.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()) {
      throw new Error("The configured production database does not contain the application users table.");
    }

    console.log(`Production database: ${productionDatabasePath}`);
    const confirmation = await prompts([{
      type: "text",
      name: "confirmDatabase",
      message: "Type RESET to confirm this database is the intended maintenance target",
    }]);
    if (confirmation.confirmDatabase !== "RESET") throw new Error("Password reset cancelled.");

    const answers = await prompts([
      {
        type: "text",
        name: "email",
        message: "Administrator email",
        validate: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value)) || "Enter a valid email address.",
      },
      {
        type: "password",
        name: "password",
        message: "New password (12-200 characters)",
        validate: (value) => value.length >= 12 && value.length <= 200 || "Use 12 to 200 characters.",
      },
      {
        type: "password",
        name: "confirmPassword",
        message: "Confirm new password",
      },
    ], {
      onCancel: () => { throw new Error("Password reset cancelled."); },
    });

    if (!answers.email || !answers.password || !answers.confirmPassword) {
      throw new Error("Password reset cancelled.");
    }
    if (answers.password !== answers.confirmPassword) {
      throw new Error("Passwords do not match.");
    }

    await resetAdminPassword({ email: answers.email, password: answers.password }, databaseModule);
    answers.password = "";
    answers.confirmPassword = "";
    console.log("Administrator password updated.");
  } finally {
    await databaseModule.db.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  assertExpectedDatabasePath,
  resetAdminPassword,
  verifyProductionDatabaseTarget,
  verifyVolumeIdentity,
};
