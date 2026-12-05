import { NextRequest, NextResponse } from "next/server";
import { getReflection, setReflectionField } from "@/lib/db";
import { isReflectionField, validateReflectionValue } from "@/lib/reflection";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Params = { params: Promise<{ date: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const { date } = await params;
  if (!DATE_RE.test(date)) {
    return NextResponse.json({ error: "invalid date" }, { status: 400 });
  }
  return NextResponse.json(await getReflection(date));
}

export async function PUT(request: NextRequest, { params }: Params) {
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

  const field = (body as { field?: unknown })?.field;
  if (!isReflectionField(field)) {
    return NextResponse.json({ error: "invalid field" }, { status: 400 });
  }

  const value = validateReflectionValue(field, (body as { value?: unknown })?.value);
  if (value === null) {
    return NextResponse.json({ error: "invalid value" }, { status: 400 });
  }

  return NextResponse.json(await setReflectionField(date, field, value));
}
