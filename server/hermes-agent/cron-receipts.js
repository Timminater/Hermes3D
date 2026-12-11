const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { resolveStateDir } = require("../studio-settings");
const { runOnce, UncertainHermesWrite } = require("./replay");

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const confirmedRejection = (error) => [401, 403, 404, 405, 422].includes(error?.status);

const syncDirectory = async (directory) => {
  if (process.platform === "win32") return;
  const handle = await fs.open(directory, "r");
  try { await handle.sync(); }
  finally { await handle.close(); }
};

const writeReceipt = async (file, receipt) => {
  const handle = await fs.open(file, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(receipt));
    await handle.sync();
  } finally {
    await handle.close();
  }
};

/**
 * Hermes Cron REST does not accept a client operation ID. Reserve it durably
 * before submission, so a failed bridge or missing response cannot replay a
 * write. A pending receipt deliberately requires manual reconciliation.
 * Receipts contain hashes and IDs, never cron content or credentials.
 */
const createCronReceipts = (url, stateDir = resolveStateDir()) => {
  const directory = path.join(stateDir, "hermes3d", "native-cron-receipts");
  const origin = new URL(url).origin;

  return (agent, action, key, body, execute, replay) => {
    const scope = digest([directory, origin, agent.id, agent.workspace, action]);
    return runOnce(scope, key, body, async () => {
      const created = await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      if (created) {
        const firstParent = path.dirname(created);
        for (let parent = path.dirname(directory); ; parent = path.dirname(parent)) {
          await syncDirectory(parent);
          if (parent === firstParent) break;
        }
      }
      const file = path.join(directory, `${digest([scope, key])}.json`);
      const fingerprint = digest(body);
      try {
        await writeReceipt(file, { version: 1, fingerprint, status: "pending" });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        let receipt;
        try { receipt = JSON.parse(await fs.readFile(file, "utf8")); }
        catch { throw new UncertainHermesWrite("The operation receipt could not be read."); }
        if (receipt.version !== 1 || receipt.fingerprint !== fingerprint) {
          throw new Error("Operation receipt does not match this request.");
        }
        if (receipt.status !== "complete" || typeof receipt.id !== "string") {
          throw new UncertainHermesWrite("A previous attempt has no confirmed result.");
        }
        return replay(receipt.id);
      }
      await syncDirectory(directory);

      let result;
      try {
        result = await execute();
      } catch (error) {
        if (confirmedRejection(error)) {
          await fs.unlink(file);
          await syncDirectory(directory);
        } else {
          throw new UncertainHermesWrite(error.message);
        }
        throw error;
      }
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeReceipt(temporary, { version: 1, fingerprint, status: "complete", id: result.id });
        await fs.rename(temporary, file);
        await syncDirectory(directory);
      } finally {
        await fs.rm(temporary, { force: true });
      }
      return result;
    }, { nativeIdempotency: true });
  };
};

module.exports = { createCronReceipts };
