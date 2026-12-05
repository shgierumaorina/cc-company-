import { NextRequest, NextResponse } from "next/server";
import { addChatMessage } from "@/lib/db";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Params = { params: Promise<{ date: string }> };

// ツッコミへの返信を1件足す。本人は role "user"、PCのAIは role "ai" で送る。
export async function POST(request: NextRequest, { params }: Params) {
  const { date } = await params;
  if (!DATE_RE.test(date)) {
    return NextResponse.json({ error: "invalid date" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const { role, text } = (body ?? {}) as { role?: unknown; text?: unknown };
  const result = await addChatMessage(date, role, text);
  if (result === null) {
    return NextResponse.json({ error: "invalid message or chat is full" }, { status: 400 });
  }
  return NextResponse.json(result);
}
