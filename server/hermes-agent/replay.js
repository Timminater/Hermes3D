const { createHash } = require("node:crypto");

const MAX_OPERATIONS = 2_048;
const RETENTION_MS = 60 * 60 * 1000;
const operations = new Map();
const hash = (value) => createHash("sha256").update(value).digest("hex");

/** Scope process-wide operation keys to one authenticated Hermes gateway. */
const backendIdentity = (url, token) => hash(JSON.stringify([new URL(url).origin, token ?? ""]));

class UncertainHermesWrite extends Error {
  constructor(message) {
    super(`Hermes may have applied the operation. Refresh its state before taking further action. ${message}`);
  }
}

const runOnce = (scope, key, body, run, { nativeIdempotency = false } = {}) => {
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(key)) {
    throw new Error("A valid idempotency key is required.");
  }
  const operationKey = `${scope}:${key}`;
  const fingerprint = hash(JSON.stringify(body));
  const previous = operations.get(operationKey);
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Error("Idempotency key reused for a different operation.");
    return previous.promise;
  }

  const now = Date.now();
  for (const [id, operation] of operations) {
    if (operation.expiresAt <= now) operations.delete(id);
  }
  if (operations.size >= MAX_OPERATIONS) throw new Error("Hermes write queue is full. Try again later.");

  const entry = { fingerprint, expiresAt: Infinity, promise: null };
  entry.promise = Promise.resolve().then(run).then((result) => {
    entry.expiresAt = Date.now() + RETENTION_MS;
    return result;
  }).catch((error) => {
    const confirmedRejection = [400, 401, 403, 404, 405, 409, 422, 429].includes(error?.status);
    if (confirmedRejection || nativeIdempotency) operations.delete(operationKey);
    if (confirmedRejection) throw error;
    throw error instanceof UncertainHermesWrite ? error : new UncertainHermesWrite(error.message);
  });
  operations.set(operationKey, entry);
  return entry.promise;
};

module.exports = { backendIdentity, runOnce, UncertainHermesWrite };
