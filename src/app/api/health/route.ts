import { NextResponse } from "next/server";

import { loadBuildId } from "../../../../server/build-identity";

export const runtime = "nodejs";

export async function GET() {
  const buildId = loadBuildId();
  return NextResponse.json(
    {
      ok: true,
      service: "hermes3d",
      buildId,
    },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Hermes3D-Build": buildId,
      },
    },
  );
}
