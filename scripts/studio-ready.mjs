import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import nextEnv from "@next/env";

const isStudioHealth = (value) => value?.ok === true && value.service === "hermes3d";

export async function waitForStudioReady({ origin, token, timeoutMs = 90_000, pollMs = 500 }) {
  const deadline = Date.now() + timeoutMs;
  const send = async (path, options = {}) => {
    try {
      return await fetch(new URL(path, origin), {
        ...options,
        redirect: "manual",
        signal: AbortSignal.timeout(Math.max(1, Math.min(5_000, deadline - Date.now()))),
      });
    } catch {
      return null;
    }
  };
  let cookie;
  while (Date.now() < deadline) {
    const health = await send("/api/health", { headers: cookie ? { cookie } : {} });
    if (health?.status === 200) {
      if (isStudioHealth(await health.json().catch(() => null))) return;
    } else {
      await health?.body?.cancel();
      if (health?.status === 401) {
        if (!token || cookie) throw new Error("Studio health requires a valid Studio access token.");
        const login = await send("/studio-login", {
          method: "POST",
          headers: { origin: new URL(origin).origin },
          body: new URLSearchParams({ token }),
        });
        await login?.body?.cancel();
        if (login) {
          const issuedCookie = login.headers.get("set-cookie")?.split(";", 1)[0];
          if (login.status !== 303 || !issuedCookie) throw new Error("Studio sign-in failed while checking readiness.");
          cookie = issuedCookie;
          continue;
        }
      }
    }
    await sleep(Math.max(0, Math.min(pollMs, deadline - Date.now())));
  }
  throw new Error("Studio did not report a healthy application in time.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  nextEnv.loadEnvConfig(process.cwd(), true);
  try {
    await waitForStudioReady({
      origin: process.argv[2],
      token: process.env.STUDIO_ACCESS_TOKEN?.trim(),
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
