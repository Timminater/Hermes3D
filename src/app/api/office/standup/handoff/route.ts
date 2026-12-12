import { getStandupActionSources, isNativeBoard, isStandupNativeTaskId, MAX_STANDUP_ACTION_TITLE } from "@/lib/office/standup/handoff";
import {
  confirmStandupHandoff,
  getStandupGatewayKey,
  getStandupIdempotencyKey,
  listStandupHandoffs,
  prepareStandupHandoff,
} from "@/lib/office/standup/handoff-store";
import { loadStandupMeetingStore } from "@/lib/office/standup/store";

export const runtime = "nodejs";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function findCompletedMeeting(meetingId: string, gatewayUrl: unknown) {
  const { activeMeeting, lastMeeting } = loadStandupMeetingStore();
  return [activeMeeting, lastMeeting].find((meeting) =>
    meeting?.id === meetingId && meeting.phase === "complete" && Boolean(meeting.completedAt) &&
    meeting.handoffGatewayKey && meeting.handoffGatewayKey === getStandupGatewayKey(gatewayUrl));
}

const text = (input: unknown, max: number): input is string =>
  typeof input === "string" && input.trim().length > 0 && input.length <= max;

async function readBody(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === "object" ? body as Record<string, unknown> : {};
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const meetingId = searchParams.get("meetingId");
  if (!text(meetingId, 128)) return json({ error: "Select a completed stand-up." }, 400);
  try {
    if (!findCompletedMeeting(meetingId, request.headers.get("X-Studio-Standup-Gateway"))) {
      return json({ error: "This completed stand-up is unavailable on the current gateway." }, 409);
    }
    return json({ handoffs: listStandupHandoffs(meetingId) });
  } catch {
    return json({ error: "Could not read the saved stand-up handoff." }, 500);
  }
}

export async function POST(request: Request) {
  const { meetingId, gatewayUrl, sourceId, board, backendScope, title } = await readBody(request);
  if (!text(meetingId, 128) || !text(sourceId, 256) || !text(title, MAX_STANDUP_ACTION_TITLE) ||
      !isNativeBoard(board) || typeof backendScope !== "string" || !/^[a-f0-9]{64}$/.test(backendScope)) {
    return json({ error: "Select a source, enter an action title, and connect to a native Kanban board." }, 400);
  }
  try {
    const meeting = findCompletedMeeting(meetingId, gatewayUrl);
    const source = meeting && getStandupActionSources(meeting).find((entry) => entry.id === sourceId);
    if (!meeting || !source) {
      return json({ error: "This source is unavailable in the completed stand-up on the current gateway." }, 409);
    }
    const plan = prepareStandupHandoff({
      meetingId, sourceId, board, backendScope, title: title.trim(),
      profileId: source.profileId,
      description: [`Stand-up ${meeting.id}`, `${source.label} from ${source.profileName} (${source.profileId})`, source.evidence].join("\n\n"),
      idempotencyKey: getStandupIdempotencyKey(meetingId, source.id),
    });
    if (plan.board !== board || plan.backendScope !== backendScope) {
      return json({ error: `Reconnect to the original Hermes backend and Kanban board (${plan.board}) to retry.` }, 409);
    }
    if (plan.title !== title.trim()) {
      return json({ error: "This source already has a saved action. Refresh to see that action." }, 409);
    }
    return json({ handoff: plan });
  } catch {
    return json({ error: "Could not save the stand-up action. No task request was made." }, 500);
  }
}

export async function PATCH(request: Request) {
  const { meetingId, sourceId, board, backendScope, taskId } = await readBody(request);
  if (!text(meetingId, 128) || !text(sourceId, 256) || !isNativeBoard(board) ||
      typeof backendScope !== "string" || !/^[a-f0-9]{64}$/.test(backendScope) || !isStandupNativeTaskId(taskId, board)) {
    return json({ error: "Hermes did not confirm a task on the saved board." }, 400);
  }
  try {
    return json({ handoff: await confirmStandupHandoff({ meetingId, sourceId, board, backendScope, taskId }) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not confirm the stand-up task.";
    return json({ error: message }, 409);
  }
}
