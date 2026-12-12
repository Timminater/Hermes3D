"use strict";

const fs = require("fs");
const net = require("net");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const { validateStoredTeamRun } = require("./hermes-adapter-team-runs");
const { validateStoredHr } = require("./hr");

const STATE_VERSION = 2;
const STATE_NAME = "hermes3d-adapter-state.json";

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const stateFields = {
  agentRegistry: (value, key) => isRecord(value) && value.id === key
    && typeof value.name === "string" && typeof value.workspace === "string"
    && isRecord(value.settings),
  agentFiles: (value) => typeof value === "string",
  sessionSettings: isRecord,
  cronJobs: (value, key) => isRecord(value) && value.id === key,
  conversationHistory: (value) => Array.isArray(value) && value.every((message) =>
    isRecord(message) && ["user", "assistant"].includes(message.role) && typeof message.content === "string"),
  runReceipts: (value) => isRecord(value) && typeof value.fingerprint === "string"
    && ["started", "completed", "aborted", "failed"].includes(value.status),
  teamRuns: validateStoredTeamRun,
  hr: validateStoredHr,
};

function parseEntries(entries, field) {
  if (!Array.isArray(entries)) throw new Error(`${field} must be an array`);
  const values = new Map();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string"
      || values.has(entry[0]) || !stateFields[field](entry[1], entry[0])) {
      throw new Error(`${field} contains an invalid entry`);
    }
    values.set(...entry);
  }
  return values;
}

function readJson(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function syncDirectory(directory) {
  // Windows does not allow Node to open a directory for fsync.
  if (process.platform === "win32") return;
  const descriptor = fs.openSync(directory, "r");
  try { fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}

function ensureDirectory(directory) {
  const firstCreated = fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!firstCreated) return;
  const existingParent = path.dirname(firstCreated);
  for (let parent = path.dirname(directory); ; parent = path.dirname(parent)) {
    syncDirectory(parent);
    if (parent === existingParent) break;
  }
}

function publishSnapshot(file, state, defaultAgent) {
  const data = Object.fromEntries(Object.entries(stateFields).map(([field]) => [field, [...state[field]]]));
  data.agentRegistry = data.agentRegistry.filter(([, agent]) => agent !== defaultAgent);
  const temporary = `${file}.${randomUUID()}.tmp`;
  let published = false;
  try {
    const descriptor = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify({ version: STATE_VERSION, ...data })}\n`, "utf8");
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    fs.renameSync(temporary, file);
    published = true;
    syncDirectory(path.dirname(file));
  } catch (error) {
    if (published) error.snapshotPublished = true;
    else fs.rmSync(temporary, { force: true });
    throw error;
  }
}

async function acquireWriter(directory) {
  const key = createHash("sha256").update(directory).digest("hex");
  // Linux abstract sockets and Windows named pipes are released by the OS even on SIGKILL.
  // Use loopback on other platforms, where a filesystem socket can remain after a crash.
  let address = { host: "127.0.0.1", port: 1024 + (parseInt(key.slice(0, 8), 16) % (65536 - 1024)) };
  if (process.platform === "linux") address = `\0hermes3d-state-${key}`;
  if (process.platform === "win32") address = `\\\\.\\pipe\\hermes3d-state-${key}`;
  const writer = net.createServer((socket) => socket.destroy());
  try {
    await new Promise((resolve, reject) => {
      writer.once("error", reject);
      writer.listen(address, resolve);
    });
  } catch (error) {
    if (error.code === "EADDRINUSE") throw new Error("The writer lock for this adapter state directory is already in use.");
    throw error;
  }
  writer.unref();
  return writer;
}

function restoreState(data, defaults) {
  if (!isRecord(data) || !Number.isInteger(data.version)) throw new Error("Invalid adapter state");
  if (data.version !== 1 && data.version !== STATE_VERSION) {
    const error = new Error(`Unsupported adapter state version ${data.version}`);
    error.unsupportedVersion = true;
    throw error;
  }
  const restored = Object.fromEntries(Object.keys(stateFields).map((field) => {
    if (["teamRuns", "hr"].includes(field) && data[field] === undefined) return [field, defaults[field]];
    if (data.version === 1 && ["conversationHistory", "runReceipts"].includes(field)) return [field, defaults[field]];
    return [field, parseEntries(data[field], field)];
  }));
  for (const [id, agent] of defaults.agentRegistry) {
    if (!restored.agentRegistry.has(id)) restored.agentRegistry.set(id, agent);
  }
  return restored;
}

async function openAdapterState({ directory, legacyHistory, defaultAgent, warn }) {
  directory = path.resolve(directory);
  ensureDirectory(directory);
  directory = fs.realpathSync(directory);
  const writer = await acquireWriter(directory);
  try {
    const stateFile = path.join(directory, STATE_NAME);
    for (const name of fs.readdirSync(directory)) {
      if (/^hermes3d-adapter-state\.json\.[\da-f-]{36}\.tmp$/i.test(name)) {
        fs.rmSync(path.join(directory, name), { force: true });
      }
    }
    let state = Object.fromEntries(Object.keys(stateFields).map((field) => [field, new Map()]));
    state.agentRegistry.set(defaultAgent.id, defaultAgent);
    const data = readJson(stateFile);
    let migrate = data === undefined;
    if (data !== undefined) {
      try {
        state = restoreState(data, state);
        migrate = data.version === 1;
      } catch (error) {
        if (error.unsupportedVersion) throw error;
        const quarantine = `${stateFile}.corrupt-${randomUUID()}`;
        fs.renameSync(stateFile, quarantine);
        fs.chmodSync(quarantine, 0o600);
        syncDirectory(directory);
        warn("Corrupt adapter state was moved aside. Starting with defaults.");
        publishSnapshot(stateFile, state, defaultAgent);
      }
    }
    if (migrate) {
      const history = readJson(legacyHistory);
      if (isRecord(history)) {
        for (const [key, messages] of Object.entries(history)) {
          if (stateFields.conversationHistory(messages)) state.conversationHistory.set(key, messages);
        }
        const mainHistory = state.conversationHistory.get("main");
        if (mainHistory) {
          const canonical = `agent:${defaultAgent.id}:main`;
          state.conversationHistory.set(canonical, [...mainHistory, ...(state.conversationHistory.get(canonical) || [])]);
          state.conversationHistory.delete("main");
        }
      } else if (history !== undefined) {
        warn("Could not import legacy adapter history.");
      }
      if (history !== undefined || data?.version === 1) publishSnapshot(stateFile, state, defaultAgent);
    }

    let durabilityError;
    return {
      get: () => state,
      change(fields, edit) {
        if (durabilityError) throw durabilityError;
        const next = { ...state };
        for (const field of fields) next[field] = new Map(next[field]);
        const result = edit(next);
        try {
          publishSnapshot(stateFile, next, defaultAgent);
        } catch (error) {
          if (error.snapshotPublished) {
            state = next;
            durabilityError = new Error("Adapter state directory could not be synced. Restart the adapter after restoring storage.");
            throw durabilityError;
          }
          throw error;
        }
        state = next;
        return result;
      },
    };
  } catch (error) {
    writer?.close();
    throw error;
  }
}

module.exports = { openAdapterState };
