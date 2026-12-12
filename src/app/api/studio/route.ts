import { NextResponse } from "next/server";

import { validateGitHubProject } from "@/lib/office/github";
import {
  sanitizeStudioGatewaySettings,
  sanitizeStudioSettings,
  type StudioSettingsPatch,
} from "@/lib/studio/settings";
import {
  applyStudioSettingsPatch,
  loadLocalGatewayDefaults,
  loadStudioSettings,
} from "@/lib/studio/settings-store";

export const runtime = "nodejs";

const isPatch = (value: unknown): value is StudioSettingsPatch =>
  Boolean(value && typeof value === "object");

export async function GET() {
  try {
    const settings = loadStudioSettings();
    const localGatewayDefaults = loadLocalGatewayDefaults();
    return NextResponse.json(
      {
        settings: sanitizeStudioSettings(settings),
        localGatewayDefaults: sanitizeStudioGatewaySettings(localGatewayDefaults),
        // gatewayPrivate and localGatewayDefaultsPrivate are intentionally omitted.
        // Upstream tokens must not cross the browser API boundary — the Studio proxy
        // (server/gateway-proxy.js) injects the server-side token into connect frames.
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    const error = "Failed to load Studio settings.";
    console.error(error);
    return NextResponse.json({ error }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const rawBody = await request.text();
    if (!rawBody.trim()) {
      return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
    }
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
    }
    if (!isPatch(body)) {
      return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
    }
    for (const preference of Object.values(body.office ?? {})) {
      if (preference?.activeProject === null || preference?.activeProject === undefined) continue;
      try {
        validateGitHubProject(preference.activeProject);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Invalid GitHub project.";
        return NextResponse.json({ error: message }, { status: 400 });
      }
    }
    const settings = applyStudioSettingsPatch(body);
    return NextResponse.json(
      {
        settings: sanitizeStudioSettings(settings),
        localGatewayDefaults: sanitizeStudioGatewaySettings(loadLocalGatewayDefaults()),
        // gatewayPrivate intentionally omitted — see GET handler comment.
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    const error = "Failed to save Studio settings.";
    console.error(error);
    return NextResponse.json({ error }, { status: 500 });
  }
}
