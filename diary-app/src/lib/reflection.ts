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

function newer(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

// ツッコミを作り直すきっかけになる「入力の更新時刻」。
// 明日の一手がAI案そのもの（[AI案にする]で採用しただけ）なら、その更新は数えない。
// PC側（段階2）もこの関数と同じ判定を使うこと。
export function reflectionInputUpdatedAt(r: {
  tomorrow_action: string;
  ai_action: string;
  updated_at: {
    reflection_text: string | null;
    tomorrow_action: string | null;
    ai_comment: string | null;
  };
}): string | null {
  const { reflection_text, tomorrow_action, ai_comment } = r.updated_at;
  if (r.ai_action && r.tomorrow_action === r.ai_action) {
    return newer(reflection_text, ai_comment);
  }
  return newer(reflection_text, tomorrow_action);
}

// 入力欄の中身を、読み直した保存値で入れ替えてよいか。打ちかけ（保存済みと違う）なら残す。
export function nextDraft(draft: string, oldSaved: string, newSaved: string): string {
  return draft === oldSaved ? newSaved : draft;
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

// ツッコミへの返信（会話）。daily_notes の field "chat" に JSON 配列で保存する。
export const CHAT_FIELD = "chat";
export const CHAT_TEXT_MAX = 1000;
export const CHAT_MAX_MESSAGES = 30;
export const CHAT_ROLES = ["user", "ai"] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];
export interface ChatMessage {
  role: ChatRole;
  text: string;
  at: string;
}

function isChatMessage(v: unknown): v is ChatMessage {
  const m = v as ChatMessage;
  return (
    typeof m === "object" && m !== null &&
    (CHAT_ROLES as readonly string[]).includes(m.role) &&
    typeof m.text === "string" && typeof m.at === "string"
  );
}

// 保存値を読む。壊れていたら空の会話として扱う。
export function parseChat(raw: string | null | undefined): ChatMessage[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(isChatMessage) : [];
  } catch {
    return [];
  }
}

// 1件足した保存値を返す。役割・本文が不正、または会話が上限に達していたら null。
export function appendChat(raw: string | null | undefined, role: unknown, text: unknown, at: string): string | null {
  if (typeof role !== "string" || !(CHAT_ROLES as readonly string[]).includes(role)) return null;
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > CHAT_TEXT_MAX) return null;
  const chat = parseChat(raw);
  // 本人の発言は最後の1枠を残して止める（AIの返事が書けずに毎回やり直しになるのを防ぐ）
  const limit = role === "user" ? CHAT_MAX_MESSAGES - 1 : CHAT_MAX_MESSAGES;
  if (chat.length >= limit) return null;
  return JSON.stringify([...chat, { role: role as ChatRole, text: trimmed, at }]);
}

// 最後の発言が本人なら、AIの返事待ち。
export function chatAwaitingReply(chat: ChatMessage[]): boolean {
  return chat.length > 0 && chat[chat.length - 1].role === "user";
}
