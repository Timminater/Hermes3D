const fs = require("node:fs");
const path = require("node:path");

const loadBuildId = (dev = process.env.NODE_ENV === "development") => {
  if (dev) return "development";
  const buildIdPath = path.join(process.cwd(), ".next", "BUILD_ID");
  try {
    return fs.readFileSync(buildIdPath, "utf8").trim() || "unknown";
  } catch {
    return "unknown";
  }
};

module.exports = { loadBuildId };
