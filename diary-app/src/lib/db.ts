import { createClient, type Client } from "@libsql/client";
import fs from "fs";
import path from "path";
import type { Category } from "./categories";
import { HABITS, NOTE_FIELDS, type Habit, type NoteField } from "./habits";
import {
  CHAT_FIELD,
  REFLECTION_FIELDS,
  appendChat,
  parseChat,
  type ChatMessage,
  previousDateKey,
  weekStartKey,
  type ReflectionField,
} from "./reflection";

// daily_notes に置く「振り返り本文（フリー）を最後に保存した時刻」の field 名
const REFLECTION_TEXT_AT = "reflection_text_at";

declare global {
  var __diaryDb: Client | undefined;
  var __diaryDbReady: Promise<void> | undefined;
}

async function ensureMemoColumn(client: Client): Promise<void> {
  const info = await client.execute(`PRAGMA table_info(diary_entries)`);
  const hasMemo = info.rows.some((r) => String(r.name) === "memo");
  if (hasMemo) return;
  await client.execute(`ALTER TABLE diary_entries ADD COLUMN memo TEXT`);
}

async function migrateLegacyTable(client: Client): Promise<void> {
  const info = await client.execute(`PRAGMA table_info(diary_entries)`);
  if (info.rows.length === 0) return; // table doesn't exist yet
  const hasCategory = info.rows.some((r) => String(r.name) === "category");
  if (hasCategory) return;

  await client.execute(`ALTER TABLE diary_entries RENAME TO diary_entries_legacy`);
  await client.execute(`
    CREATE TABLE diary_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      category TEXT NOT NULL,
      content_ja TEXT NOT NULL,
      content_en TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(date, category)
    );
  `);
  await client.execute(`
    INSERT INTO diary_entries (date, category, content_ja, content_en, updated_at)
    SELECT date, 'free', content_ja, content_en, updated_at FROM diary_entries_legacy
  `);
  await client.execute(`DROP TABLE diary_entries_legacy`);
}

async function getDb(): Promise<Client> {
  if (globalThis.__diaryDb) {
    await globalThis.__diaryDbReady;
    return globalThis.__diaryDb;
  }

  let url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url) {
    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(/* turbopackIgnore: true */ dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    url = `file:${path.join(dataDir, "diary.db")}`;
  }

  const client = createClient(
    authToken ? { url, authToken } : { url }
  );

  globalThis.__diaryDb = client;
  globalThis.__diaryDbReady = (async () => {
    await client.execute(`
      CREATE TABLE IF NOT EXISTS diary_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        category TEXT NOT NULL,
        content_ja TEXT NOT NULL,
        content_en TEXT,
        memo TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(date, category)
      );
    `);
    await migrateLegacyTable(client);
    await ensureMemoColumn(client);
    await client.execute(`
      CREATE TABLE IF NOT EXISTS habit_checks (
        date TEXT NOT NULL,
        habit TEXT NOT NULL,
        done INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(date, habit)
      );
    `);
    await client.execute(`
      CREATE TABLE IF NOT EXISTS daily_notes (
        date TEXT NOT NULL,
        field TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(date, field)
      );
    `);
    await client.execute(`
      CREATE TABLE IF NOT EXISTS weekly_focus (
        week_start TEXT PRIMARY KEY,
        focus TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  })();

  await globalThis.__diaryDbReady;
  return client;
}

export interface DiaryEntry {
  id: number;
  date: string;
  category: Category;
  content_ja: string;
  content_en: string | null;
  memo: string | null;
  updated_at: string;
}

function toEntry(row: Record<string, unknown>): DiaryEntry {
  return {
    id: Number(row.id),
    date: String(row.date),
    category: String(row.category) as Category,
    content_ja: String(row.content_ja),
    content_en: row.content_en === null ? null : String(row.content_en),
    memo: row.memo === null || row.memo === undefined ? null : String(row.memo),
    updated_at: String(row.updated_at),
  };
}

export async function getEntry(
  date: string,
  category: Category
): Promise<DiaryEntry | undefined> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT * FROM diary_entries WHERE date = ? AND category = ?",
    args: [date, category],
  });
  const row = result.rows[0];
  return row ? toEntry(row as unknown as Record<string, unknown>) : undefined;
}

export async function getEntriesForDate(date: string): Promise<DiaryEntry[]> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT * FROM diary_entries WHERE date = ?",
    args: [date],
  });
  return result.rows.map((r) => toEntry(r as unknown as Record<string, unknown>));
}

export async function upsertEntry(
  date: string,
  category: Category,
  contentJa: string
): Promise<DiaryEntry> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO diary_entries (date, category, content_ja, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(date, category) DO UPDATE SET content_ja = excluded.content_ja, updated_at = excluded.updated_at`,
    args: [date, category, contentJa, now],
  });
  if (category === "free") {
    // 振り返り本文の更新時刻。英訳・メモの保存では変わらないよう別に持つ
    await db.execute({
      sql: `INSERT INTO daily_notes (date, field, value, updated_at)
            VALUES (?, '${REFLECTION_TEXT_AT}', ?, ?)
            ON CONFLICT(date, field) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [date, now, now],
    });
  }
  return (await getEntry(date, category))!;
}

export async function saveTranslation(
  date: string,
  category: Category,
  contentEn: string
): Promise<DiaryEntry | undefined> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: "UPDATE diary_entries SET content_en = ?, updated_at = ? WHERE date = ? AND category = ?",
    args: [contentEn, now, date, category],
  });
  return getEntry(date, category);
}

export async function saveMemo(
  date: string,
  category: Category,
  memo: string
): Promise<DiaryEntry | undefined> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: "UPDATE diary_entries SET memo = ?, updated_at = ? WHERE date = ? AND category = ?",
    args: [memo, now, date, category],
  });
  return getEntry(date, category);
}

export async function listEntryDatesInRange(
  from: string,
  to: string
): Promise<string[]> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT DISTINCT date FROM diary_entries WHERE date BETWEEN ? AND ? ORDER BY date",
    args: [from, to],
  });
  return result.rows.map((r) => String(r.date));
}

export type HabitState = Record<Habit, boolean>;

export async function getHabitsForDate(date: string): Promise<HabitState> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT habit, done FROM habit_checks WHERE date = ?",
    args: [date],
  });
  const checks = Object.fromEntries(HABITS.map((h) => [h, false])) as HabitState;
  for (const row of result.rows) {
    const habit = String(row.habit) as Habit;
    if (habit in checks) checks[habit] = Number(row.done) === 1;
  }
  return checks;
}

export async function setHabit(
  date: string,
  habit: Habit,
  done: boolean
): Promise<HabitState> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO habit_checks (date, habit, done, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(date, habit) DO UPDATE SET done = excluded.done, updated_at = excluded.updated_at`,
    args: [date, habit, done ? 1 : 0, now],
  });
  return getHabitsForDate(date);
}

export type NoteState = Record<NoteField, string>;

export async function getNotesForDate(date: string): Promise<NoteState> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT field, value FROM daily_notes WHERE date = ?",
    args: [date],
  });
  const notes = Object.fromEntries(NOTE_FIELDS.map((f) => [f, ""])) as NoteState;
  for (const row of result.rows) {
    const field = String(row.field) as NoteField;
    if (field in notes) notes[field] = String(row.value);
  }
  return notes;
}

export async function setNote(
  date: string,
  field: NoteField,
  value: string
): Promise<NoteState> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO daily_notes (date, field, value, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(date, field) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [date, field, value, now],
  });
  return getNotesForDate(date);
}

export interface Reflection {
  date: string;
  today_action: string;
  tomorrow_action: string;
  action_result: string;
  ai_comment: string;
  ai_action: string;
  weekly_focus: string;
  chat: ChatMessage[];
  updated_at: Record<ReflectionField | "reflection_text", string | null>;
}

export async function getReflection(date: string): Promise<Reflection> {
  const db = await getDb();
  const placeholders = REFLECTION_FIELDS.map(() => "?").join(", ");
  const notes = await db.execute({
    sql: `SELECT field, value, updated_at FROM daily_notes WHERE date = ? AND field IN (${placeholders})`,
    args: [date, ...REFLECTION_FIELDS],
  });
  const prev = await db.execute({
    sql: "SELECT value FROM daily_notes WHERE date = ? AND field = 'tomorrow_action'",
    args: [previousDateKey(date)],
  });
  const text = await db.execute({
    sql: `SELECT updated_at FROM daily_notes WHERE date = ? AND field = '${REFLECTION_TEXT_AT}'`,
    args: [date],
  });
  const chat = await db.execute({
    sql: "SELECT value FROM daily_notes WHERE date = ? AND field = ?",
    args: [date, CHAT_FIELD],
  });

  const reflection: Reflection = {
    date,
    today_action: prev.rows[0] ? String(prev.rows[0].value) : "",
    tomorrow_action: "",
    action_result: "",
    ai_comment: "",
    ai_action: "",
    weekly_focus: await getWeeklyFocus(weekStartKey(date)),
    chat: parseChat(chat.rows[0] ? String(chat.rows[0].value) : ""),
    updated_at: {
      tomorrow_action: null,
      action_result: null,
      ai_comment: null,
      ai_action: null,
      reflection_text: text.rows[0] ? String(text.rows[0].updated_at) : null,
    },
  };
  for (const row of notes.rows) {
    const field = String(row.field) as ReflectionField;
    reflection[field] = String(row.value);
    reflection.updated_at[field] = String(row.updated_at);
  }
  return reflection;
}

export async function setReflectionField(
  date: string,
  field: ReflectionField,
  value: string
): Promise<Reflection> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO daily_notes (date, field, value, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(date, field) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [date, field, value, now],
  });
  return getReflection(date);
}

export async function getWeeklyFocus(weekStart: string): Promise<string> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT focus FROM weekly_focus WHERE week_start = ?",
    args: [weekStart],
  });
  return result.rows[0] ? String(result.rows[0].focus) : "";
}

export async function setWeeklyFocus(weekStart: string, focus: string): Promise<string> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO weekly_focus (week_start, focus, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(week_start) DO UPDATE SET focus = excluded.focus, updated_at = excluded.updated_at`,
    args: [weekStart, focus, now],
  });
  return getWeeklyFocus(weekStart);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + deltaDays);
  const yyyy = date.getFullYear();
  const mm = (date.getMonth() + 1).toString().padStart(2, "0");
  const dd = date.getDate().toString().padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export async function computeStreak(todayKey: string): Promise<number> {
  const db = await getDb();
  const result = await db.execute("SELECT DISTINCT date FROM diary_entries");
  const dateSet = new Set(result.rows.map((r) => String(r.date)));
  if (dateSet.size === 0) return 0;

  let cursor = dateSet.has(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
  let streak = 0;
  while (dateSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

// ツッコミへの返信を1件足す。不正・上限超えなら null。
export async function addChatMessage(date: string, role: unknown, text: unknown): Promise<Reflection | null> {
  const db = await getDb();
  const now = new Date().toISOString();
  const cur = await db.execute({
    sql: "SELECT value FROM daily_notes WHERE date = ? AND field = ?",
    args: [date, CHAT_FIELD],
  });
  const next = appendChat(cur.rows[0] ? String(cur.rows[0].value) : "", role, text, now);
  if (next === null) return null;
  await db.execute({
    sql: `INSERT INTO daily_notes (date, field, value, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(date, field) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [date, CHAT_FIELD, next, now],
  });
  return getReflection(date);
}
