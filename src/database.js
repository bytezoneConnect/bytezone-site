const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const initSqlJs = require("sql.js");

const configuredDatabasePath = path.resolve(process.env.BYTEZONE_DATABASE_PATH || "./data/bytezone.sqlite");
fs.mkdirSync(path.dirname(configuredDatabasePath), { recursive: true, mode: 0o700 });
const canonicalDatabaseDirectory = fs.realpathSync(path.dirname(configuredDatabasePath));
const canonicalConfiguredPath = path.join(canonicalDatabaseDirectory, path.basename(configuredDatabasePath));
const databasePath = fs.existsSync(configuredDatabasePath)
  ? fs.realpathSync(configuredDatabasePath)
  : canonicalConfiguredPath;
const writerLockPath = `${databasePath}.lock`;
const writerLockToken = `${process.pid}:${crypto.randomUUID()}`;
let writerLockDescriptor;

try {
  writerLockDescriptor = fs.openSync(writerLockPath, "wx", 0o600);
  fs.writeFileSync(writerLockDescriptor, writerLockToken);
  fs.fsyncSync(writerLockDescriptor);
} catch (error) {
  if (writerLockDescriptor !== undefined) {
    fs.closeSync(writerLockDescriptor);
    writerLockDescriptor = undefined;
    fs.unlinkSync(writerLockPath);
  }
  if (error.code === "EEXIST") {
    throw new Error("The database is already open by another process. Stop all writers before running maintenance.");
  }
  throw error;
}

function releaseWriterLock() {
  if (writerLockDescriptor === undefined) return;
  const descriptor = writerLockDescriptor;
  writerLockDescriptor = undefined;
  let releaseError;

  try {
    fs.closeSync(descriptor);
  } catch (error) {
    releaseError = error;
  }

  try {
    const owner = fs.readFileSync(writerLockPath, "utf8");
    if (owner === writerLockToken) fs.unlinkSync(writerLockPath);
    else releaseError = new Error("Database writer lock ownership changed unexpectedly.");
  } catch (error) {
    if (error.code !== "ENOENT") releaseError = error;
  }

  if (releaseError) throw releaseError;
}

process.on("exit", () => {
  try {
    releaseWriterLock();
  } catch (error) {
    process.stderr.write(`Unable to release database writer lock: ${error.message}\n`);
  }
});

let database;
let transactionDepth = 0;
const ready = initSqlJs({ locateFile: (file) => require.resolve(`sql.js/dist/${file}`) }).then((SQL) => {
  const saved = fs.existsSync(databasePath) ? fs.readFileSync(databasePath) : null;
  database = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();
  database.run("PRAGMA foreign_keys = ON");
});

function persist() {
  const temporaryPath = `${databasePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, Buffer.from(database.export()), { mode: 0o600 });
  fs.renameSync(temporaryPath, databasePath);
}

function statement(sql) {
  return {
    all(...parameters) {
      const prepared = database.prepare(sql);
      try {
        if (parameters.length) prepared.bind(parameters);
        const rows = [];
        while (prepared.step()) rows.push(prepared.getAsObject());
        return rows;
      } finally {
        prepared.free();
      }
    },
    get(...parameters) {
      return this.all(...parameters)[0];
    },
    run(...parameters) {
      try {
        database.run(sql, parameters);
      } catch (error) {
        if (/UNIQUE constraint failed/i.test(error.message)) error.code = "SQLITE_CONSTRAINT_UNIQUE";
        throw error;
      }
      const changes = database.getRowsModified();
      const lastInsertRowid = database.exec("SELECT last_insert_rowid() AS id")[0]?.values[0][0];
      if (transactionDepth === 0) persist();
      return { changes, lastInsertRowid };
    },
  };
}

const db = {
  exec(sql) {
    database.exec(sql);
    if (transactionDepth === 0) persist();
  },
  prepare: statement,
  transaction(callback) {
    return (...args) => {
      database.run("BEGIN");
      transactionDepth += 1;
      let result;
      try {
        result = callback(...args);
        database.run("COMMIT");
        transactionDepth -= 1;
      } catch (error) {
        if (transactionDepth > 0) {
          database.run("ROLLBACK");
          transactionDepth -= 1;
        }
        throw error;
      }
      if (transactionDepth === 0) persist();
      return result;
    };
  },
  async ready() {
    await ready;
  },
  async close() {
    try {
      await ready;
      if (database) {
        database.close();
        database = null;
      }
    } finally {
      releaseWriterLock();
    }
  },
};

async function migrate() {
  await ready;
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
  const migrationDirectory = path.resolve(__dirname, "..", "migrations");
  const applied = new Set(db.prepare("SELECT name FROM schema_migrations").all().map((row) => row.name));
  const files = fs.readdirSync(migrationDirectory).filter((file) => file.endsWith(".sql")).sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationDirectory, file), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(file, new Date().toISOString());
    })();
  }
}

module.exports = { db, migrate };
