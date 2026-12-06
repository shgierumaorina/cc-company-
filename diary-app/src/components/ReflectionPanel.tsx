"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Reflection } from "@/lib/db";
import {
  aiCommentStatus,
  CHAT_TEXT_MAX,
  chatAwaitingReply,
  nextDraft,
  reflectionInputUpdatedAt,
  weekStartKey,
  type ReflectionField,
} from "@/lib/reflection";

interface ReflectionPanelProps {
  date: string;
  todayKey: string;
  // 振り返り本文（DiaryPanel）が保存された時刻。変わったら読み直す
  reflectionTextUpdatedAt: string | null;
}

// 待っている間に読み直す間隔。PCは15秒おきに見ているので、届いたらすぐ出す
const POLL_MS = 10_000;

export default function ReflectionPanel({ date, todayKey, reflectionTextUpdatedAt }: ReflectionPanelProps) {
  const [data, setData] = useState<Reflection | null>(null);
  const [tomorrow, setTomorrow] = useState("");
  const [focusDraft, setFocusDraft] = useState("");
  const [editingFocus, setEditingFocus] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef(date);
  // 今出ているエラーが読み込みの失敗か（読み直せたら消してよいのはこれだけ。保存・送信の失敗は残す）
  const loadErrorRef = useRef(false);

  const savedTomorrowRef = useRef("");

  // 受け取ったデータを反映する。明日の一手の入力欄は、打ちかけなら残す（force のときは保存値に揃える）
  const apply = useCallback((json: Reflection, force = false) => {
    const oldSaved = savedTomorrowRef.current;
    savedTomorrowRef.current = json.tomorrow_action;
    setData(json);
    setTomorrow((prev) => (force ? json.tomorrow_action : nextDraft(prev, oldSaved, json.tomorrow_action)));
  }, []);

  const load = useCallback(async () => {
    const target = date;
    const res = await fetch(`/api/reflection/${target}`);
    if (!res.ok) throw new Error(`読み込みに失敗しました（${res.status}）`);
    const json = (await res.json()) as Reflection;
    if (dateRef.current !== target) return; // 古い日付の応答で上書きしない
    apply(json);
  }, [date, apply]);

  const showLoadError = useCallback((e: Error) => {
    loadErrorRef.current = true;
    setError(e.message || "読み込みに失敗しました");
  }, []);

  const loadWithError = useCallback(() => {
    load().catch(showLoadError);
  }, [load, showLoadError]);

  useEffect(() => {
    // 日付が変わった時の状態リセットは、親が key={date} で作り直して行う
    dateRef.current = date;
    loadWithError();
  }, [date, reflectionTextUpdatedAt, loadWithError]);

  const status = data
    ? aiCommentStatus({
        date,
        todayKey,
        inputUpdatedAt: reflectionInputUpdatedAt(data),
        aiCommentUpdatedAt: data.updated_at.ai_comment,
      })
    : "none";

  // 返事はPCが「その日」の分だけ書くので、過去の日付では待たない
  const awaitingReply = data ? date >= todayKey && chatAwaitingReply(data.chat) : false;

  // ツッコミ待ち・返事待ちの間は10秒おきに読み直す。読めたら前の読み込みエラーは消す
  useEffect(() => {
    if (status !== "waiting" && !awaitingReply) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return; // 裏に回っている間は通信しない
      load()
        .then(() => {
          if (!loadErrorRef.current) return;
          loadErrorRef.current = false;
          setError(null);
        })
        .catch(showLoadError);
    };
    const id = setInterval(tick, POLL_MS);
    // アプリを前に戻した時もすぐ読み直す（裏で止まっていた間の Failed to fetch を消す）
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [status, awaitingReply, load, showLoadError]);

  const save = async (field: ReflectionField, value: string) => {
    setError(null);
    loadErrorRef.current = false;
    try {
      const res = await fetch(`/api/reflection/${date}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field, value }),
      });
      if (!res.ok) throw new Error(`保存に失敗しました（${res.status}）`);
      const json = (await res.json()) as Reflection;
      if (dateRef.current === date) apply(json, field === "tomorrow_action");
    } catch (e) {
      setError((e as Error).message || "保存に失敗しました");
    }
  };

  const sendReply = async () => {
    if (!reply.trim() || sending) return;
    setError(null);
    loadErrorRef.current = false;
    setSending(true);
    try {
      const res = await fetch(`/api/reflection/${date}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "user", text: reply }),
      });
      if (!res.ok) throw new Error(`送信に失敗しました（${res.status}）`);
      const json = (await res.json()) as Reflection;
      if (dateRef.current === date) {
        apply(json);
        setReply("");
      }
    } catch (e) {
      setError((e as Error).message || "送信に失敗しました");
    } finally {
      setSending(false);
    }
  };

  const saveFocus = async () => {
    setError(null);
    loadErrorRef.current = false;
    try {
      const res = await fetch(`/api/weekly-focus/${weekStartKey(date)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ focus: focusDraft }),
      });
      if (!res.ok) throw new Error(`保存に失敗しました（${res.status}）`);
      setEditingFocus(false);
      await load();
    } catch (e) {
      setError((e as Error).message || "保存に失敗しました");
    }
  };

  if (!data) {
    return (
      <div className="reflection-panel">
        {error ? <p className="reflection-error">{error}</p> : "読み込み中…"}
      </div>
    );
  }

  const result = data.action_result;
  const showAiAction = status === "ready" && data.ai_action && data.ai_action !== data.tomorrow_action;

  return (
    <div className="reflection-panel">
      <section>
        <h3>🎯 今週の重点</h3>
        {data.weekly_focus && !editingFocus ? (
          <p>
            {data.weekly_focus}{" "}
            <button type="button" onClick={() => { setFocusDraft(data.weekly_focus); setEditingFocus(true); }}>
              変える
            </button>
          </p>
        ) : (
          <p>
            <input type="text" maxLength={100} value={focusDraft} placeholder="今週はこれ1つ"
              onChange={(e) => setFocusDraft(e.target.value)} />
            <button type="button" onClick={saveFocus}>決める</button>
          </p>
        )}
      </section>

      <section>
        <h3>☀️ 今日の一手</h3>
        {data.today_action ? (
          <>
            <p>{data.today_action}</p>
            <p>
              {(["done", "not_done"] as const).map((v) => (
                <button key={v} type="button" className={result === v ? "is-active" : undefined}
                  onClick={() => save("action_result", result === v ? "" : v)}>
                  {v === "done" ? "できた" : "できなかった"}
                </button>
              ))}
            </p>
          </>
        ) : (
          <p className="muted">昨夜の一手はありません</p>
        )}
      </section>

      <section>
        <h3>👉 明日の一手（15分でできること）</h3>
        <p>
          <input type="text" maxLength={200} value={tomorrow} onChange={(e) => setTomorrow(e.target.value)} />
          <button type="button" onClick={() => save("tomorrow_action", tomorrow)}>保存</button>
        </p>
      </section>

      {status !== "none" && (
        <section>
          <h3>🔥 AIのツッコミ</h3>
          {status === "waiting" && <p className="muted">考え中…（PCが1分ほどで書き込みます）</p>}
          {status === "stale" && <p className="muted">ツッコミが届いていません。PCが止まっていたかも</p>}
          {status === "ready" && <p className="reflection-ai">{data.ai_comment}</p>}
          {showAiAction && (
            <p>
              AI案：{data.ai_action}{" "}
              <button type="button" onClick={() => save("tomorrow_action", data.ai_action)}>AI案にする</button>
            </p>
          )}
          {(data.chat.length > 0 || (status === "ready" && date >= todayKey)) && (
            <div className="reflection-chat">
              {data.chat.map((m, i) => (
                <p key={i} className={m.role === "user" ? "chat-user" : "chat-ai"}>
                  {m.role === "user" ? "あなた：" : "AI："}{m.text}
                </p>
              ))}
              {awaitingReply && <p className="muted">返事を考え中…（PCが動いていれば1分ほどで書き込みます）</p>}
              {status === "ready" && date >= todayKey && (
                <>
                  <textarea rows={2} maxLength={CHAT_TEXT_MAX} value={reply} placeholder="ツッコミに返信"
                    onChange={(e) => setReply(e.target.value)} />
                  <button type="button" onClick={sendReply} disabled={sending || !reply.trim()}>
                    {sending ? "送信中…" : "返信"}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {error && <p className="reflection-error">{error}</p>}
    </div>
  );
}
