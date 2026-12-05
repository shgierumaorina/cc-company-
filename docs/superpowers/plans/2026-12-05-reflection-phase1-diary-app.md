# 振り返り帳 段階1（日記アプリの画面とデータ）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 日記アプリに「今週の重点」「今日の一手（できた/できなかった）」「明日の一手」「AIのツッコミ（読むだけ）」を足し、夜3分で書ける形にする。

**Architecture:** 判定ロジックは依存ゼロの `src/lib/reflection.ts` に集め、Node 標準のテストランナーで試す。保存は既存の `daily_notes` テーブル（field を追加）と新テーブル `weekly_focus`。API は新しく2本、画面は新コンポーネント `ReflectionPanel` を1つ足す。AIのツッコミを書き込むPC側は段階2（別の手順書）。

**Tech Stack:** Next.js 16（App Router）/ React 19 / TypeScript / @libsql/client（本番 Turso、手元は `data/diary.db`）/ Node 24 の `node --test`（型はそのまま読める）

**Spec:** `docs/superpowers/specs/2026-12-05-goal-reflection-design.md`（6.1・6.2 と 8章の決定事項）

## Global Constraints

- コードを書く前に `diary-app/node_modules/next/dist/docs/` の該当ページを読む（Next.js 16 は従来と API が違う。`diary-app/AGENTS.md`）
- 依存パッケージを追加しない（テストは `node --test`）
- 1コミット200行以内
- 日付はすべて端末の日本時間。**朝4時までは前の日**として扱う
- 文字数上限：`tomorrow_action` / `ai_action` 200字、`ai_comment` 2000字、`weekly_focus` 100字
- AIは `tomorrow_action` を書き換えない。採用はユーザーが [AI案にする] を押した時だけ
- 本番設定（Vercel 環境変数・Turso）に触らない。`git push`（＝本番デプロイ）はユーザーの指示があるまでしない
- 手元の `.env.local` には Turso の設定が無い（2026-12-05確認）ので、`npm run dev` は手元の `data/diary.db` を使う。`.env.local` は開かない・書き換えない

## Review Focus

1. 0時〜4時に開いた時 → 前の日のページが開く（Task 1 `logicalDateKey` のテスト）
2. 月またぎ・年またぎの「前の日」 → 2027-01-01 の前日は 2026-12-31（Task 1 `previousDateKey` のテスト）
3. 空文字の保存 → 「消す」として受け付ける。上限超え・不正な値は 400（Task 1 `validateReflectionValue` のテスト、Task 2 の curl 確認）
4. 振り返りを書き直した後の古いツッコミ → 「考え中…」に戻る（Task 1 `aiCommentStatus` のテスト）
5. 前の晩に明日の一手を書いていない日 → 「今日の一手」欄は「昨夜の一手はありません」と出て、ボタンは押せない（Task 3 の画面確認）

---

### Task 1: 判定ロジック（依存ゼロ）とテスト

**Files:**
- Create: `diary-app/src/lib/reflection.ts`
- Create: `diary-app/src/lib/reflection.test.ts`
- Modify: `diary-app/package.json`（scripts に `"test": "node --test \"src/lib/*.test.ts\""` を追加）
- Modify: `diary-app/tsconfig.json`（`compilerOptions` に `"allowImportingTsExtensions": true` を追加。テストが `./reflection.ts` と拡張子付きで import するため。`noEmit: true` は設定済み）

**Interfaces:**
- Produces（`reflection.ts`、import 無し）:
  - `REFLECTION_FIELDS = ["tomorrow_action", "action_result", "ai_comment", "ai_action"] as const` / `type ReflectionField`
  - `ACTION_RESULTS = ["done", "not_done"] as const` / `type ActionResult`
  - `MAX_LENGTHS: Record<ReflectionField, number>`（200 / 20 / 2000 / 200）
  - `WEEKLY_FOCUS_MAX = 100`
  - `isReflectionField(v: unknown): v is ReflectionField`
  - `validateReflectionValue(field: ReflectionField, value: unknown): string | null` — 文字列でなければ null、trim 後に上限超えなら null、`action_result` は `""`・`"done"`・`"not_done"` 以外 null。OK なら trim 後の文字列
  - `logicalDateKey(now: Date): string` — 端末時刻で4時前なら前日の `YYYY-MM-DD`
  - `previousDateKey(dateKey: string): string`
  - `weekStartKey(dateKey: string): string` — その週の日曜（既存 `getWeekDates` と同じ日曜始まり）
  - `type AiCommentStatus = "none" | "waiting" | "stale" | "ready"`
  - `aiCommentStatus(input: { date: string; todayKey: string; inputUpdatedAt: string | null; aiCommentUpdatedAt: string | null }): AiCommentStatus` — 入力（振り返り本文・明日の一手の新しい方）が無ければ `none`。ツッコミがあり、その更新時刻が入力以上なら `ready`。それ以外は、`date < todayKey`（翌日の4時を過ぎた）なら `stale`、そうでなければ `waiting`

- [ ] **Step 1: テストを書く**（`import { test } from "node:test"; import assert from "node:assert/strict"; import {...} from "./reflection.ts";`）

```ts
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
  assert.equal(weekStartKey("2026-12-05"), "2026-11-29"); // 土曜 → 前の日曜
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
  assert.equal(aiCommentStatus({ ...base, inputUpdatedAt: "2026-12-05T13:00:00Z", aiCommentUpdatedAt: null }), "waiting");
  assert.equal(aiCommentStatus({ ...base, inputUpdatedAt: "2026-12-05T13:00:00Z", aiCommentUpdatedAt: "2026-12-05T13:05:00Z" }), "ready");
  assert.equal(aiCommentStatus({ ...base, inputUpdatedAt: "2026-12-05T13:10:00Z", aiCommentUpdatedAt: "2026-12-05T13:05:00Z" }), "waiting");
  assert.equal(aiCommentStatus({ date: "2026-12-05", todayKey: "2026-12-06", inputUpdatedAt: "2026-12-05T13:00:00Z", aiCommentUpdatedAt: null }), "stale");
});
```

- [ ] **Step 2: 失敗を確認** — `cd diary-app && npm test` → `reflection.ts` が無いので FAIL
- [ ] **Step 3: `reflection.ts` を Interfaces の通りに実装**（日付計算は既存 `date.ts` と同じ `new Date(y, m-1, d)` 方式。ただし import はしない＝`node --test` が拡張子なし import を解決できないため）
- [ ] **Step 4: 成功を確認** — `npm test` → 5件 PASS
- [ ] **Step 5: コミット** — `git add diary-app/src/lib/reflection.ts diary-app/src/lib/reflection.test.ts diary-app/package.json diary-app/tsconfig.json && git commit -m "feat(diary): 振り返り帳の判定ロジックを追加"`

---

### Task 2: 保存と API

**Files:**
- Modify: `diary-app/src/lib/db.ts`（`weekly_focus` テーブル作成と関数4つを追加）
- Create: `diary-app/src/app/api/reflection/[date]/route.ts`
- Create: `diary-app/src/app/api/weekly-focus/[week]/route.ts`

**Interfaces:**
- Consumes: Task 1 の `REFLECTION_FIELDS`・`isReflectionField`・`validateReflectionValue`・`previousDateKey`・`weekStartKey`・`WEEKLY_FOCUS_MAX`（API からは `@/lib/reflection` で import してよい）
- Produces（`db.ts`）:
  - テーブル `weekly_focus(week_start TEXT PRIMARY KEY, focus TEXT NOT NULL, updated_at TEXT NOT NULL)`（`getDb` の初期化に `CREATE TABLE IF NOT EXISTS` を足す）
  - `interface Reflection { date: string; today_action: string; tomorrow_action: string; action_result: string; ai_comment: string; ai_action: string; weekly_focus: string; updated_at: { tomorrow_action: string | null; action_result: string | null; ai_comment: string | null; ai_action: string | null; reflection_text: string | null } }`
  - `getReflection(date: string): Promise<Reflection>` — 当日の `daily_notes` の4 field、前日の `tomorrow_action` を `today_action` に、`diary_entries`（category `free`）の `updated_at` を `reflection_text` に、`weekly_focus` は `weekStartKey(date)` の行。無いものは `""` / `null`
  - `setReflectionField(date: string, field: ReflectionField, value: string): Promise<Reflection>` — 既存 `setNote` と同じ upsert を `daily_notes` に
  - `getWeeklyFocus(weekStart: string): Promise<string>` / `setWeeklyFocus(weekStart: string, focus: string): Promise<string>`
- Produces（API、どちらも既存の Basic 認証の内側）:
  - `GET /api/reflection/YYYY-MM-DD` → `Reflection` の JSON
  - `PUT /api/reflection/YYYY-MM-DD` body `{ field, value }` → 更新後の `Reflection`。日付・field・値が不正なら 400 `{ error }`
  - `GET /api/weekly-focus/YYYY-MM-DD`（週の日曜）→ `{ week_start, focus }`
  - `PUT /api/weekly-focus/YYYY-MM-DD` body `{ focus }` → `{ week_start, focus }`。日曜でない日付・101字以上は 400

- [ ] **Step 1: `db.ts` に Interfaces の関数とテーブルを追加**（既存の `getNotesForDate` / `setNote` の書き方に合わせる）
- [ ] **Step 2: API 2本を追加**（既存 `src/app/api/notes/[date]/route.ts` と同じ形。`params` は `Promise` で受ける）
- [ ] **Step 3: 型とビルドの確認** — `npx tsc --noEmit` と `npm run lint` が エラー0
- [ ] **Step 4: 手元で動作確認** — `npm run dev` を起動し（手元 `data/diary.db` を使う）、別のシェルで:
  - `curl -s -X PUT localhost:3000/api/reflection/2026-12-04 -H "Content-Type: application/json" -d "{\"field\":\"tomorrow_action\",\"value\":\"トレード3回分をメモ\"}"` → 200
  - `curl -s localhost:3000/api/reflection/2026-12-05` → `today_action` が `トレード3回分をメモ`、`updated_at.ai_comment` が null
  - `field` に `weight`、`action_result` に `yes`、`tomorrow_action` に201字 → それぞれ 400
  - `curl -s -X PUT localhost:3000/api/weekly-focus/2026-11-29 -d "{\"focus\":\"FXの検証\"}" -H "Content-Type: application/json"` → 200、`2026-11-30` 宛ては 400
  - 確認で入れた手元データは `tomorrow_action` を `""` で上書きして戻す
- [ ] **Step 5: コミット** — `git commit -m "feat(diary): 振り返り帳の保存とAPIを追加"`（200行を超えたら db.ts と API で分ける）

---

### Task 3: 画面（ReflectionPanel）と4時区切り

**Files:**
- Create: `diary-app/src/components/ReflectionPanel.tsx`
- Modify: `diary-app/src/app/page.tsx`（`todayKey` を `logicalDateKey(new Date())` に変更、`<HabitChecks>` の上に `<ReflectionPanel date={selectedDate} todayKey={todayKey} />` を置く）
- Modify: `diary-app/src/app/page.module.css`（必要な分だけ）

**Interfaces:**
- Consumes: Task 2 の API 2本と `Reflection` 型、Task 1 の `aiCommentStatus`・`weekStartKey`
- Produces: `ReflectionPanel({ date, todayKey }: { date: string; todayKey: string })` — データの読み書きは自分で行う（page.tsx の状態は増やさない）

画面の中身（上から。文言はこのまま）:
1. `🎯 今週の重点` — 未設定なら入力欄と [決める]。設定済みなら文字＋ [変える]
2. `☀️ 今日の一手` — `today_action` を表示。空なら「昨夜の一手はありません」でボタン無し。あれば [できた] [できなかった]（押した方を強調、もう一度押すと `""` に戻す）
3. `👉 明日の一手（15分でできること）` — 1行入力＋ [保存]
4. `🔥 AIのツッコミ` — `aiCommentStatus` で出し分け：`none` は非表示、`waiting` は「考え中…（PCが数分で書き込みます）」、`stale` は「ツッコミが届いていません。PCが止まっていたかも」、`ready` は `ai_comment` 本文。`ai_action` があり `tomorrow_action` と違えば「AI案：◯◯」と [AI案にする]（押すと `tomorrow_action` に `ai_action` を保存）
5. 振り返り本文は既存の DiaryPanel のまま（動かさない）

`aiCommentStatus` に渡す `inputUpdatedAt` は `updated_at.reflection_text` と `updated_at.tomorrow_action` の新しい方。

- [ ] **Step 1: `ReflectionPanel.tsx` を作る**（既存 `HabitChecks.tsx` の見た目・書き方に合わせる。日付を切り替えたら読み直す。古い日付の応答で上書きしない＝page.tsx の `selectedDateRef` と同じ対策）
- [ ] **Step 2: page.tsx を変更**
- [ ] **Step 3: 型・lint・テスト** — `npx tsc --noEmit`、`npm run lint`、`npm test` がすべて成功
- [ ] **Step 4: 画面で確認**（`npm run dev`、ブラウザをスマホ幅 375px に）
  - 前日に明日の一手を保存 → 当日の「今日の一手」に出る / 前日が空 → 「昨夜の一手はありません」
  - [できた] → 再読み込みしても強調が残る
  - 振り返りを保存 → 「考え中…」が出る
  - `curl` で `ai_comment` と `ai_action` を PUT → 本文と [AI案にする] が出る → 押すと明日の一手が置き換わる
  - 振り返りを書き直す → 再び「考え中…」
  - 前の日付を開いてツッコミが無い → 「PCが止まっていたかも」
  - 確認後、手元データを `""` で戻す
- [ ] **Step 5: コミット** — `git commit -m "feat(diary): 振り返り帳の画面を追加"`

---

### 段階1の完了（DONE）と本番反映

- [ ] プロジェクト CLAUDE.md の DONE 手順（`npm test`・`tsc`・lint 成功 → 文脈を持たないAIに「設計書6.1・6.2を満たすか」だけ検証させる → bash 判定 exit 0）
- [ ] 本番反映（main への push）は**繁さんの指示を待つ**。push 後は `/api/health` と、スマホで画面を開いて確認する
- [ ] 結果を ObsidianVault の `wiki/log.md` に要約して記録

設計書6.2の `goals` テーブルは段階5（目標探し）で使うので、そちらの手順書で作る。

次の手順書：段階2（PCのClaude Codeがツッコミを書き込む）＋段階3（朝のDiscord通知）
