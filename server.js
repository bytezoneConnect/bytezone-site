require("dotenv").config();
const { app } = require("./src/app");
const { db, migrate } = require("./src/database");
const { initializeVault } = require("./src/vault");
const { startRetentionCleanup } = require("./src/websiteAnalytics");

function registerGracefulShutdown(server, database, signalSource = process, logger = console, beforeDatabaseClose = () => {}) {
  let shutdownPromise;

  const shutdown = (signal) => {
    if (shutdownPromise) return shutdownPromise;

    logger.log(`Received ${signal}; waiting for active HTTP requests to finish.`);
    shutdownPromise = new Promise((resolve) => {
      server.close((error) => {
        if (error) {
          logger.error("Unable to stop the HTTP server; keeping the database lock.", error);
          signalSource.exitCode = 1;
          resolve();
          return;
        }

        Promise.resolve()
          .then(() => beforeDatabaseClose())
          .then(() => database.close())
          .then(() => logger.log("Database closed; shutdown complete."))
          .catch((closeError) => {
            logger.error("Unable to close the database cleanly.", closeError);
            signalSource.exitCode = 1;
          })
          .finally(resolve);
      });
    });

    return shutdownPromise;
  };

  signalSource.on("SIGTERM", () => { void shutdown("SIGTERM"); });
  signalSource.on("SIGINT", () => { void shutdown("SIGINT"); });
  return shutdown;
}

async function start() {
  if (process.env.NODE_ENV === "production") {
    if (!process.env.BYTEZONE_PROXY_SECRET || process.env.BYTEZONE_PROXY_SECRET.length < 32) {
      throw new Error("Production requires a 32-character BYTEZONE_PROXY_SECRET shared with Netlify.");
    }
    const configuredPublicOrigin = process.env.BYTEZONE_PUBLIC_ORIGIN || "";
    let publicOrigin;
    try {
      publicOrigin = new URL(configuredPublicOrigin);
    } catch {
      throw new Error("Production requires BYTEZONE_PUBLIC_ORIGIN set to the exact HTTPS site origin without a trailing slash.");
    }
    if (publicOrigin.protocol !== "https:" || publicOrigin.origin !== configuredPublicOrigin) {
      throw new Error("Production requires BYTEZONE_PUBLIC_ORIGIN set to the exact HTTPS site origin without a trailing slash.");
    }
  }
  await migrate();
  await initializeVault();
  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => {
    console.log(`ByteZone operations server listening on port ${port}`);
    const stopRetentionCleanup = startRetentionCleanup();
    registerGracefulShutdown(server, db, process, console, stopRetentionCleanup);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error("ByteZone server failed to start:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { registerGracefulShutdown, start };
