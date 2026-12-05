import { NextRequest, NextResponse } from "next/server";
import { getWeeklyFocus, setWeeklyFocus } from "@/lib/db";
import { WEEKLY_FOCUS_MAX, weekStartKey } from "@/lib/reflection";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Params = { params: Promise<{ week: string }> };

// 週の始まり（日曜）の日付だけを受け付ける
function isWeekStart(week: string): boolean {
  return DATE_RE.test(week) && weekStartKey(week) === week;
}

export async function GET(_request: NextRequest, { params }: Params) {
  const { week } = await params;
  if (!isWeekStart(week)) {
    return NextResponse.json({ error: "invalid week" }, { status: 400 });
  }
  return NextResponse.json({ week_start: week, focus: await getWeeklyFocus(week) });
}

export async function PUT(request: NextRequest, { params }: Params) {
  const { week } = await params;
  if (!isWeekStart(week)) {
    return NextResponse.json({ error: "invalid week" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const focus = (body as { focus?: unknown })?.focus;
  if (typeof focus !== "string" || focus.trim().length > WEEKLY_FOCUS_MAX) {
    return NextResponse.json({ error: "invalid focus" }, { status: 400 });
  }

  return NextResponse.json({ week_start: week, focus: await setWeeklyFocus(week, focus.trim()) });
}
