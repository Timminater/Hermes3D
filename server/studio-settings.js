const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const STATE_DIRNAME = ".hermes";

const resolveUserPath = (input) => {
  const trimmed = String(input ?? "").trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("~")) {
    const expanded = trimmed.replace(/^~(?=$|[\\/])/, os.homedir());
    return path.resolve(expanded);
  }
  return path.resolve(trimmed);
};

const resolveDefaultHomeDir = () => {
  const home = os.homedir();
  if (home) {
    try {
      if (fs.existsSync(home)) return home;
    } catch {}
  }
  return os.tmpdir();
};

const resolveStateDir = (env = process.env) => {
  const override = env.HERMES_STATE_DIR?.trim();
  if (override) return resolveUserPath(override);
  return path.join(resolveDefaultHomeDir(), STATE_DIRNAME);
};

const resolveStudioSettingsPath = (env = process.env) => {
  return path.join(resolveStateDir(env), "hermes3d", "settings.json");
};

const readJsonFile = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
};

const DEFAULT_GATEWAY_URL = "ws://localhost:18789";
const ADAPTER_TYPES = new Set(["hermes", "hermes-agent", "demo", "local", "hermes3d", "custom"]);
const trim = (value) => typeof value === "string" ? value.trim() : "";
const adapter = (value) => {
  const name = trim(value).toLowerCase();
  return ADAPTER_TYPES.has(name) ? name : "hermes";
};
const portUrl = (value) => {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? `ws://localhost:${port}` : "";
};
const sameEndpoint = (left, right) => {
  try {
    const endpoint = (value) => {
      const url = new URL(value);
      if (["127.0.0.1", "[::1]"].includes(url.hostname)) url.hostname = "localhost";
      return url.href;
    };
    return endpoint(left) === endpoint(right);
  } catch {
    return false;
  }
};

const readHermesGatewayDefaults = (env) => {
  try {
    const configPath = trim(env.HERMES_CONFIG_PATH)
      ? resolveUserPath(env.HERMES_CONFIG_PATH)
      : path.join(resolveStateDir(env), "hermes.json");
    const gateway = readJsonFile(configPath)?.gateway;
    if (!gateway) return null;
    return {
      url: portUrl(gateway.port) || DEFAULT_GATEWAY_URL,
      token: trim(gateway.auth?.token),
    };
  } catch {
    return null;
  }
};

const buildGatewayDefaults = (env = process.env) => {
  const hermes = readHermesGatewayDefaults(env);
  const localAdapter = portUrl(env.HERMES_ADAPTER_PORT);
  const demo = portUrl(env.DEMO_ADAPTER_PORT);
  const legacyUrl = trim(env.NEXT_PUBLIC_GATEWAY_URL);
  const deploymentUrl = trim(env.HERMES3D_GATEWAY_URL);
  const deploymentType = adapter(env.HERMES3D_GATEWAY_ADAPTER_TYPE);
  const profiles = {};
  if (hermes) profiles.hermes = hermes;
  if (localAdapter) {
    profiles.hermes = { url: localAdapter, token: trim(env.HERMES_ADAPTER_TOKEN) };
  }
  if (demo) profiles.demo = { url: demo, token: "" };
  if (deploymentUrl) {
    const profile = { url: deploymentUrl, token: trim(env.HERMES3D_GATEWAY_TOKEN) };
    profiles[deploymentType] = profile;
    return { ...profile, adapterType: deploymentType, profiles };
  }
  const adapterType = profiles.hermes ? "hermes" : profiles.demo ? "demo" : "hermes";
  const profile = profiles[adapterType] || (legacyUrl ? { url: legacyUrl, token: "" } : null);
  return profile ? { ...profile, adapterType, profiles } : null;
};

const resolveEffectiveGateway = (saved, env = process.env) => {
  const defaults = buildGatewayDefaults(env);
  if (trim(env.HERMES3D_GATEWAY_URL)) {
    return {
      ...defaults,
      profiles: { ...saved?.profiles, ...defaults.profiles },
    };
  }

  const url = trim(saved?.url);
  if (!url) return defaults;
  const adapterType = adapter(saved.adapterType);
  const defaultProfile = defaults?.profiles?.[adapterType];
  const token = trim(saved.token) ||
    (defaultProfile && sameEndpoint(url, defaultProfile.url) ? defaultProfile.token : "");
  return { ...saved, url, token, adapterType };
};

const loadUpstreamGatewaySettings = (env = process.env) => {
  const settingsPath = resolveStudioSettingsPath(env);
  const saved = trim(env.HERMES3D_GATEWAY_URL) ? null : readJsonFile(settingsPath)?.gateway;
  const gateway = resolveEffectiveGateway(saved, env);
  return {
    url: gateway?.url || DEFAULT_GATEWAY_URL,
    token: gateway?.token || "",
    adapterType: gateway?.adapterType || "hermes",
    settingsPath,
  };
};

module.exports = {
  buildGatewayDefaults,
  resolveEffectiveGateway,
  resolveStateDir,
  resolveStudioSettingsPath,
  loadUpstreamGatewaySettings,
};
