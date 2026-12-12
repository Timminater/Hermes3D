import { NextResponse } from "next/server";
import { synthesizeVoiceReply, VoiceSynthesisError } from "@/lib/voiceReply/provider";
import { isCloudVoiceProvider } from "@/lib/voiceReply/types";

export const runtime = "nodejs";

const MAX_REPLY_CHARS = 5_000;
const MAX_VOICE_ID_CHARS = 256;

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid voice reply request." }, { status: 400 });
  }
  const { text: rawText, provider, voiceId, speed } = body as Record<string, unknown>;
  const text = typeof rawText === "string" ? rawText.replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > MAX_REPLY_CHARS) {
    return NextResponse.json({ error: `Voice reply text must be 1–${MAX_REPLY_CHARS} characters.` }, { status: 400 });
  }
  if (!isCloudVoiceProvider(provider)) {
    return NextResponse.json({ error: "Select ElevenLabs or MiniMax for server synthesis." }, { status: 400 });
  }
  if (voiceId != null && (typeof voiceId !== "string" || voiceId.length > MAX_VOICE_ID_CHARS)) {
    return NextResponse.json({ error: "Invalid voice ID." }, { status: 400 });
  }

  try {
    const response = await synthesizeVoiceReply({
      text,
      provider,
      voiceId,
      speed: typeof speed === "number" ? speed : undefined,
    }, request.signal);
    return new Response(response.body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": response.headers.get("content-type") ?? "audio/mpeg",
      },
    });
  } catch (error) {
    const message = error instanceof VoiceSynthesisError ? error.message : "Failed to synthesize the voice reply.";
    return NextResponse.json({ error: message }, { status: error instanceof VoiceSynthesisError ? error.status : 500 });
  }
}
