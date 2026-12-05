// 振り返り帳の判定ロジック。node --test で直接読めるよう import を持たない。

export const REFLECTION_FIELDS = [
  "tomorrow_action",
  "action_result",
  "ai_comment",
  "ai_action",
] as const;
export type ReflectionField = (typeof REFLECTION_FIELDS)[number];

export const ACTION_RESULTS = ["done", "not_done"] as const;
export type ActionResult = (typeof ACTION_RESULTS)[number];

export const MAX_LENGTHS: Record<ReflectionField, number> = {
  tomorrow_action: 200,
  action_result: 20,
  ai_comment: 2000,
  ai_action: 200,
};

export const WEEKLY_FOCUS_MAX = 100;

// この時刻より前は「前の日」として扱う
const DAY_START_HOUR = 4;

export function isReflectionField(v: unknown): v is ReflectionField {
  return typeof v === "string" && (REFLECTION_FIELDS as readonly string[]).includes(v);
}

export function validateReflectionValue(field: ReflectionField, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > MAX_LENGTHS[field]) return null;
  if (
    field === "action_result" &&
    trimmed !== "" &&
    !(ACTION_RESULTS as readonly string[]).includes(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function formatKey(date: Date): string {
  const mm = (date.getMonth() + 1).toString().padStart(2, "0");
  const dd = date.getDate().toString().padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function parseKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function logicalDateKey(now: Date): string {
  const shifted = new Date(now);
  if (shifted.getHours() < DAY_START_HOUR) shifted.setDate(shifted.getDate() - 1);
  return formatKey(shifted);
}

export function previousDateKey(dateKey: string): string {
  const date = parseKey(dateKey);
  date.setDate(date.getDate() - 1);
  return formatKey(date);
}

export function weekStartKey(dateKey: string): string {
  const date = parseKey(dateKey);
  date.setDate(date.getDate() - date.getDay());
  return formatKey(date);
}

export type AiCommentStatus = "none" | "waiting" | "stale" | "ready";

export function aiCommentStatus(input: {
  date: string;
  todayKey: string;
  inputUpdatedAt: string | null;
  aiCommentUpdatedAt: string | null;
}): AiCommentStatus {
  const { date, todayKey, inputUpdatedAt, aiCommentUpdatedAt } = input;
  if (!inputUpdatedAt) return "none";
  if (aiCommentUpdatedAt && Date.parse(aiCommentUpdatedAt) >= Date.parse(inputUpdatedAt)) {
    return "ready";
  }
  return date < todayKey ? "stale" : "waiting";
}
