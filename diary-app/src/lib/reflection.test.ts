import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aiCommentStatus,
  logicalDateKey,
  previousDateKey,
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
