import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aiCommentStatus,
  appendChat,
  chatAwaitingReply,
  parseChat,
  logicalDateKey,
  nextDraft,
  previousDateKey,
  reflectionInputUpdatedAt,
  validateReflectionValue,
  weekStartKey,
} from "./reflection.ts";

test("logicalDateKey: 4時前は前日", () => {
  assert.equal(logicalDateKey(new Date(2026, 11, 6, 3, 59)), "2026-12-05");
  assert.equal(logicalDateKey(new Date(2026, 11, 6, 4, 0)), "2026-12-06");
  assert.equal(logicalDateKey(new Date(2027, 0, 1, 1, 0)), "2026-12-31");
});

test("previousDateKey: 月・年またぎ", () => {
  assert.equal(previousDateKey("2027-01-01"), "2026-12-31");
  assert.equal(previousDateKey("2026-03-01"), "2026-02-28");
});

test("weekStartKey: 日曜始まり", () => {
  assert.equal(weekStartKey("2026-12-05"), "2026-11-29");
  assert.equal(weekStartKey("2026-11-29"), "2026-11-29");
});

test("validateReflectionValue", () => {
  assert.equal(validateReflectionValue("tomorrow_action", "  メモする "), "メモする");
  assert.equal(validateReflectionValue("tomorrow_action", ""), "");
  assert.equal(validateReflectionValue("tomorrow_action", "あ".repeat(201)), null);
  assert.equal(validateReflectionValue("ai_comment", "あ".repeat(2000)), "あ".repeat(2000));
  assert.equal(validateReflectionValue("action_result", "done"), "done");
  assert.equal(validateReflectionValue("action_result", "yes"), null);
  assert.equal(validateReflectionValue("tomorrow_action", 1), null);
});

test("reflectionInputUpdatedAt: AI案の採用は書き直しと見なさない", () => {
  const t = (h: number) => `2026-12-05T${String(h).padStart(2, "0")}:00:00.000Z`;
  const r = (over: object) => ({
    tomorrow_action: "A",
    ai_action: "",
    updated_at: { reflection_text: null, tomorrow_action: t(10), ai_comment: null },
    ...over,
  });
  // 普通は本文と明日の一手の新しい方
  assert.equal(
    reflectionInputUpdatedAt(r({ updated_at: { reflection_text: t(11), tomorrow_action: t(10), ai_comment: null } })),
    t(11)
  );
  // AI案を採用（本文なし）→ ツッコミの時刻（= ready のまま）
  assert.equal(
    reflectionInputUpdatedAt(
      r({ ai_action: "A", updated_at: { reflection_text: null, tomorrow_action: t(13), ai_comment: t(12) } })
    ),
    t(12)
  );
  // AI案を採用した後に本文を書き直した → 本文の時刻
  assert.equal(
    reflectionInputUpdatedAt(
      r({ ai_action: "A", updated_at: { reflection_text: t(14), tomorrow_action: t(13), ai_comment: t(12) } })
    ),
    t(14)
  );
});

test("nextDraft: 打ちかけの入力は読み直しで消さない", () => {
  // 下書き＝保存済みと同じ → 新しい保存値に入れ替える
  assert.equal(nextDraft("A", "A", "B"), "B");
  // 打ちかけ（保存済みと違う）→ そのまま残す
  assert.equal(nextDraft("打ちかけ", "A", "A"), "打ちかけ");
  assert.equal(nextDraft("打ちかけ", "", "B"), "打ちかけ");
});

test("aiCommentStatus", () => {
  const base = { date: "2026-12-05", todayKey: "2026-12-05" };
  assert.equal(aiCommentStatus({ ...base, inputUpdatedAt: null, aiCommentUpdatedAt: null }), "none");
  assert.equal(
    aiCommentStatus({ ...base, inputUpdatedAt: "2026-12-05T13:00:00Z", aiCommentUpdatedAt: null }),
    "waiting"
  );
  assert.equal(
    aiCommentStatus({
      ...base,
      inputUpdatedAt: "2026-12-05T13:00:00Z",
      aiCommentUpdatedAt: "2026-12-05T13:05:00Z",
    }),
    "ready"
  );
  assert.equal(
    aiCommentStatus({
      ...base,
      inputUpdatedAt: "2026-12-05T13:10:00Z",
      aiCommentUpdatedAt: "2026-12-05T13:05:00Z",
    }),
    "waiting"
  );
  assert.equal(
    aiCommentStatus({
      date: "2026-12-05",
      todayKey: "2026-12-06",
      inputUpdatedAt: "2026-12-05T13:00:00Z",
      aiCommentUpdatedAt: null,
    }),
    "stale"
  );
});

test("parseChat: 壊れた値は空", () => {
  assert.deepEqual(parseChat(""), []);
  assert.deepEqual(parseChat("{oops"), []);
  assert.deepEqual(parseChat('{"role":"user"}'), []);
  assert.deepEqual(parseChat('[{"role":"x","text":"a","at":"t"},{"role":"ai","text":"b","at":"t"}]'), [
    { role: "ai", text: "b", at: "t" },
  ]);
});

test("appendChat: 追加・検証・上限", () => {
  const one = appendChat("", "user", "  釣り ", "2026-12-05T14:00:00Z");
  assert.deepEqual(parseChat(one), [{ role: "user", text: "釣り", at: "2026-12-05T14:00:00Z" }]);
  assert.equal(appendChat(one, "admin", "x", "t"), null);
  assert.equal(appendChat(one, "ai", "   ", "t"), null);
  assert.equal(appendChat(one, "ai", "あ".repeat(1001), "t"), null);
  assert.ok(appendChat(one, "ai", "あ".repeat(1000), "t"));
  let raw: string | null = "";
  for (let i = 0; i < 29; i++) raw = appendChat(raw, "user", `m${i}`, "t");
  assert.equal(appendChat(raw, "user", "over", "t"), null); // 本人は29件まで
  raw = appendChat(raw, "ai", "last", "t");
  assert.ok(raw); // AIの返事の枠は残る
  assert.equal(appendChat(raw, "ai", "over", "t"), null);
});

test("chatAwaitingReply", () => {
  assert.equal(chatAwaitingReply([]), false);
  assert.equal(chatAwaitingReply(parseChat(appendChat("", "user", "a", "t"))), true);
  const both = appendChat(appendChat("", "user", "a", "t"), "ai", "b", "t");
  assert.equal(chatAwaitingReply(parseChat(both)), false);
});
