const { posix, win32 } = require("node:path");

const PROFILE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const FILES = new Map([
  ["AGENTS.md", "AGENTS.md"],
  ["SOUL.md", "SOUL.md"],
  ["IDENTITY.md", "IDENTITY.md"],
  ["USER.md", "memories/USER.md"],
  ["TOOLS.md", "TOOLS.md"],
  ["HEARTBEAT.md", "HEARTBEAT.md"],
  ["MEMORY.md", "memories/MEMORY.md"],
]);

const profileRows = (result) => {
  const rows = Array.isArray(result) ? result : result?.profiles;
  if (!Array.isArray(rows) || rows.some((row) => !PROFILE_NAME.test(row?.name ?? ""))) {
    throw new Error("Invalid Hermes profile response.");
  }
  if (new Set(rows.map((row) => row.name)).size !== rows.length) {
    throw new Error("Hermes returned duplicate profiles.");
  }
  return rows;
};

const profileNameFromDisplay = (display) => {
  const name = typeof display === "string" ? display.trim().toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) : "";
  if (!PROFILE_NAME.test(name)) throw new Error("Agent name must produce a valid Hermes profile name.");
  return name;
};

const scopePath = (path, profile) => {
  // Hermes treats these named selectors as aggregate or ambient scope even
  // if a profile directory with the same name exists.
  if (typeof profile !== "string" || !PROFILE_NAME.test(profile) || ["all", "current"].includes(profile)) {
    throw new Error("This Hermes profile name cannot be routed by the native REST selector.");
  }
  return `${path}?${new URLSearchParams({ profile })}`;
};

/** These are backend paths; the Studio filesystem must never see them. */
const profileFile = (agent, name) => {
  const relative = FILES.get(name);
  if (!relative) throw new Error("Unsupported Hermes profile filename.");
  const workspace = agent.workspace;
  const isWindows = /^[a-z]:[\\/]/i.test(workspace);
  const paths = isWindows ? win32 : posix;
  if (typeof workspace !== "string" || !paths.isAbsolute(workspace) ||
      workspace === paths.parse(workspace).root || workspace.includes("\0") ||
      workspace.split(/[\\/]/).some((part) => part === "." || part === "..")) {
    throw new Error("Hermes profile directory is unavailable.");
  }
  const path = paths.join(workspace, relative);
  const normalize = (value) => isWindows ? paths.normalize(value).toLowerCase() : value;
  const assertPath = (reported) => {
    if (typeof reported !== "string" || normalize(reported) !== normalize(path)) {
      throw new Error("Hermes profile file resolves outside its allowed path.");
    }
  };
  return { path, assertPath };
};

const createHermesProfileApi = (request) => {
  const listProfiles = async () => profileRows(await request("/api/profiles"));
  const listSkills = async (profile) => {
    const result = await request(scopePath("/api/skills", profile));
    if (!Array.isArray(result) || result.some((skill) =>
      typeof skill?.name !== "string" || !skill.name || typeof skill.enabled !== "boolean")) {
      throw new Error("Invalid Hermes skills response.");
    }
    return result;
  };

  const fileApiPath = (agent) => `/api/plugins/hermes3d-profile-files/v1/profile/${encodeURIComponent(agent.id)}`;
  const fileCapabilities = async (agent) => {
    const result = await request(`${fileApiPath(agent)}/capabilities`);
    if (result?.version !== 1 || result.profile !== agent.id || result.workspace !== agent.workspace ||
        !Array.isArray(result.files) || [...FILES.keys()].some((name) => !result.files.includes(name))) {
      throw new Error("Hermes did not confirm the profile file extension and workspace.");
    }
    return true;
  };
  const validateFile = (file, name, assertPath) => {
    assertPath(file?.path);
    if (file.name !== name || typeof file.missing !== "boolean" || typeof file.content !== "string") {
      throw new Error("Hermes returned an invalid profile file.");
    }
    return file;
  };
  const readFile = async (agent, name) => {
    const { assertPath } = profileFile(agent, name);
    const result = await request(`${fileApiPath(agent)}/files/${encodeURIComponent(name)}`);
    return validateFile(result, name, assertPath);
  };

  return {
    listProfiles,
    async createProfile(display) {
      const name = profileNameFromDisplay(display);
      if ((await listProfiles()).some((profile) => profile.name === name)) {
        throw new Error(`Hermes profile "${name}" already exists.`);
      }
      const result = await request("/api/profiles", { method: "POST", body: {
        name, clone_from_default: false, clone_all: false, share_auth: false, mirror_credentials: false,
      } });
      if (result?.ok !== true || result.name !== name) throw new Error("Hermes did not confirm profile creation.");
      return name;
    },
    async deleteProfile(agent) {
      const result = await request(`/api/profiles/${encodeURIComponent(agent.id)}`, { method: "DELETE" });
      if (result?.ok !== true || result.settlement_pending === true) {
        throw new Error("Hermes did not confirm profile deletion.");
      }
    },
    fileCapabilities,
    readFile,
    async listFiles(agent) {
      const files = await Promise.all([...FILES.keys()].map((name) => readFile(agent, name)));
      return { workspace: agent.workspace, files };
    },
    async writeFile(agent, name, content) {
      const { assertPath } = profileFile(agent, name);
      if (typeof content !== "string" || Buffer.byteLength(content) > 256 * 1024) {
        throw new Error("Profile file content must be text of at most 256 KiB.");
      }
      const written = await request(`${fileApiPath(agent)}/files/${encodeURIComponent(name)}`, {
        method: "PUT", body: { content },
      });
      validateFile(written, name, assertPath);
      const saved = await readFile(agent, name);
      if (written.missing || written.content !== content || saved.missing || saved.content !== content) {
        throw new Error("Hermes profile file readback did not match.");
      }
      return { ok: true, workspace: agent.workspace, file: saved };
    },
    async skillStatus(agent) {
      const skills = (await listSkills(agent.id)).map((skill) => ({
        name: skill.name, skillKey: skill.name, description: skill.description || "",
        source: "hermes-native", bundled: skill.provenance === "bundled",
        filePath: "", baseDir: "", always: false, disabled: !skill.enabled,
        blockedByAllowlist: false, eligible: skill.enabled,
        requirements: { bins: [], anyBins: [], env: [], config: [], os: [] },
        missing: { bins: [], anyBins: [], env: [], config: [], os: [] },
        configChecks: [], install: [],
      }));
      return { workspaceDir: agent.workspace, managedSkillsDir: "", skills };
    },
    async updateSkill(agent, { skillKey, enabled, apiKey = undefined }) {
      if (typeof skillKey !== "string" || typeof enabled !== "boolean" || apiKey !== undefined) {
        throw new Error("Native Hermes supports enabling or disabling an installed skill for a profile.");
      }
      const known = (await listSkills(agent.id)).some((skill) => skill.name === skillKey);
      if (!known) throw new Error(`Unknown skill "${skillKey}" for this Hermes profile.`);
      const result = await request(scopePath("/api/skills/toggle", agent.id), {
        method: "PUT", body: { name: skillKey, enabled },
      });
      const saved = (await listSkills(agent.id)).find((skill) => skill.name === skillKey);
      if (result?.ok !== true || result.name !== skillKey || result.enabled !== enabled || saved?.enabled !== enabled) {
        throw new Error("Hermes did not confirm the skill change.");
      }
      return { ok: true, skillKey, config: { enabled } };
    },
    request: (path, agent, options) => request(scopePath(path, agent.id), options),
  };
};

module.exports = { createHermesProfileApi, profileRows };
