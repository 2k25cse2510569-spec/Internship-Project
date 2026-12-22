const mongoose = require("mongoose");
const { logger } = require("../utils/logger");
const { extractDbNameFromUri, maskMongoUri } = require("../utils/mongoUri");

let masterConnection = null;
let connectPromise = null;
let masterDbName = null;

async function connectMasterDb(config) {
  if (masterConnection && masterConnection.readyState === 1) {
    return masterConnection;
  }

  if (connectPromise) {
    return connectPromise;
  }

  masterDbName = extractDbNameFromUri(config.masterDbUri) || "tenantos_master";
  logger.info("Connecting to Master DB", {
    uri: maskMongoUri(config.masterDbUri),
    dbName: masterDbName,
  });

  const conn = mongoose.createConnection(config.masterDbUri, {
    maxPoolSize: 10,
    minPoolSize: 1,
    serverSelectionTimeoutMS: config.mongoServerSelectionTimeoutMs,
    autoIndex: !config.isProd,
  });

  conn.on("connected", () => {
    logger.info("Master DB connected", { dbName: conn.name || masterDbName });
  });

  conn.on("disconnected", () => {
    logger.warn("Master DB disconnected", { dbName: conn.name || masterDbName });
  });

  conn.on("error", (err) => {
    logger.error("Master DB error", { error: err });
  });

  connectPromise = conn
    .asPromise()
    .then(() => {
      masterConnection = conn;
      masterDbName = conn.name || masterDbName;
      connectPromise = null;
      return masterConnection;
    })
    .catch((err) => {
      connectPromise = null;
      throw err;
    });

  return connectPromise;
}

function getMasterConnection() {
  if (!masterConnection || masterConnection.readyState !== 1) {
    throw new Error("Master DB connection is not initialized.");
  }
  return masterConnection;
}

function getMasterDbName() {
  return masterDbName;
}

function isMasterConnected() {
  return Boolean(masterConnection && masterConnection.readyState === 1);
}

async function closeMasterDb() {
  if (connectPromise) {
    try {
      await connectPromise;
    } catch {
      // ignore failed pending connection on shutdown
    }
  }
  if (masterConnection) {
    const conn = masterConnection;
    masterConnection = null;
    await conn.close();
  }
}

module.exports = {
  connectMasterDb,
  getMasterConnection,
  getMasterDbName,
  isMasterConnected,
  closeMasterDb,
};
