import {
  loadOfficeWorkspacePreferences,
  saveOfficeWorkspacePreferences,
} from "@/lib/office/layoutSnapshotStore";
import {
  isPreferenceObject,
  MAX_WORKSPACE_PREFERENCES_BYTES,
  parseOfficeFurniture,
} from "@/lib/office/workspacePreferences";

export const runtime = "nodejs";
const respond = (value: unknown, status = 200) => Response.json(value, {
  status,
  headers: { "Cache-Control": "no-store" },
});

export function GET() {
  try {
    return respond({ preferences: loadOfficeWorkspacePreferences() });
  } catch (error) {
    console.error("Could not read shared office preferences.", error);
    return respond({ error: "Could not read shared office preferences." }, 500);
  }
}

export async function PUT(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return respond({ error: "Office preferences are required." }, 400);
  let payload: unknown;
  try {
    const decoder = new TextDecoder();
    let body = "";
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_WORKSPACE_PREFERENCES_BYTES) {
        await reader.cancel();
        return respond({ error: "The office layout is too large." }, 413);
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    payload = JSON.parse(body + decoder.decode());
  } catch {
    return respond({ error: "Invalid office preferences JSON." }, 400);
  } finally {
    reader.releaseLock();
  }

  if (!isPreferenceObject(payload)) return respond({ error: "Invalid office preferences." }, 400);
  const { expectedRevision, expectedFurnitureRevision, onboardingCompleted, furniture } = payload;
  const items = furniture === undefined ? undefined : parseOfficeFurniture(furniture);
  if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
    (onboardingCompleted !== undefined && typeof onboardingCompleted !== "boolean") ||
    items === null || (items === undefined && onboardingCompleted === undefined) ||
    (expectedFurnitureRevision !== undefined && (typeof expectedFurnitureRevision !== "number" ||
      !Number.isSafeInteger(expectedFurnitureRevision) || expectedFurnitureRevision < 0 ||
      items === undefined || onboardingCompleted !== undefined))) {
    return respond({ error: "Provide a valid revision and office layout or onboarding state." }, 400);
  }

  try {
    const result = saveOfficeWorkspacePreferences(expectedRevision, {
      ...(items === undefined ? {} : { furniture: items }),
      ...(onboardingCompleted === undefined ? {} : { onboardingCompleted }),
    }, expectedFurnitureRevision);
    return result.conflict
      ? respond({ error: "The shared office changed in another session.", preferences: result.preferences }, 409)
      : respond({ preferences: result.preferences });
  } catch (error) {
    console.error("Could not save shared office preferences.", error);
    return respond({ error: "Could not save shared office preferences." }, 500);
  }
}
