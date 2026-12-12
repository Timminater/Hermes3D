import { fileURLToPath } from "node:url";

/** @type {import("next").NextConfig} */
const config = {
  turbopack: {
    root: fileURLToPath(new URL(".", import.meta.url)),
  },
  generateBuildId: async () => {
    const revision = process.env.HERMES3D_BUILD_ID?.trim();
    return revision && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(revision) ? revision : null;
  },
};

export default config;
