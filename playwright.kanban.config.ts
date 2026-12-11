import { defineConfig } from "@playwright/test";
import path from "node:path";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3100);

export default defineConfig({
  testDir: "./tests/e2e",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
  },
  webServer: {
    command: "npm run dev",
    port,
    reuseExistingServer: false,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      STUDIO_ACCESS_TOKEN: "",
      HERMES3D_GATEWAY_URL: "",
      HERMES_CONFIG_PATH: path.resolve("./tests/fixtures/gateway-empty-state/hermes.json"),
      HERMES_ADAPTER_PORT: "",
      DEMO_ADAPTER_PORT: "",
      HERMES_STATE_DIR: path.resolve("./tests/fixtures/gateway-empty-state"),
      NEXT_PUBLIC_GATEWAY_URL: "",
    },
  },
});
