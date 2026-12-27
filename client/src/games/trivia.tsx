/**
 * "טריוויה" — צד לקוח. שאלה מגיעה כ-cue מסונכרן; עונים מהר, ניקוד לפי מהירות.
 */
import { useEffect, useRef, useState } from "react";
import type { TriviaServerMsg } from "../../../shared/protocol";
import type { GameViewProps } from "./registry";
import { Sfx, vibrate } from "../lib/audio";
import { t } from "../lib/locale";
import { markSeen } from "../lib/seen";

interface Q { qId: number; q: string; options: string[]; index: number; total: number; at: number; until: number }
const OPT_COLORS = ["#ff4d9d", "#5c8aff", "#ffce3c", "#34e89e"];
const ANSWER_MS = 12_000;

export default function TriviaView({ room, me, conn, hub }: GameViewProps) {
  const [q, setQ] = useState<Q | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [reveal, setReveal] = useState<{ correct: number; tally: number[]; gained: Record<string, number> } | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [answered, setAnswered] = useState(0);
  // חפיסה אישית: על מי משחקים, והאם אני זה שכתב את השאלות (מנחה — רואה ולא עונה)
  const [pack, setPack] = useState<{ about: string; mine: boolean } | null>(null);
  const [, setTick] = useState(0);
  const qRef = useRef<Q | null>(null);
  qRef.current = q;

  const nameOf = (pid: string) => room.players.find((p) => p.id === pid)?.name ?? "";

  useEffect(() => hub.subscribe((d, at) => {
    const m = d as TriviaServerMsg;
    switch (m.a) {
      case "tv_begin": setPack(m.about ? { about: m.about, mine: m.host === me } : null); return;
      case "tv_q":
        // מסמנים את השאלה כנראתה — כדי שלא תחזור בסולו או בערב הבא
        if (typeof m.bankId === "number") markSeen(m.bankId);
        setQ({ qId: m.qId, q: m.q, options: m.options, index: m.index, total: m.total, at, until: at + ANSWER_MS });
        setChosen(null); setReveal(null); setAnswered(0);
        Sfx.goBeep(); vibrate(40);
        return;
      case "tv_answered": setAnswered(m.count); return;
      case "tv_reveal":
        setReveal({ correct: m.correct, tally: m.tally, gained: m.gained });
        setScores(m.scores);
        if (pack?.mine) { Sfx.pop(); return; }
        if (chosen === m.correct) { Sfx.fanfare(); vibrate([40, 30, 80]); } else { Sfx.sadTrombone(); }
        return;
    }
  }), [hub, chosen, pack, me]);

  useEffect(() => {
    let raf = 0;
    const step = () => { setTick((t) => t + 1); raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  function answer(i: number) {
    if (!q || chosen !== null || reveal || pack?.mine) return;
    setChosen(i);
    conn.sendGame({ a: "tv_answer", qId: q.qId, choice: i, atServer: conn.serverNow() });
    vibrate(30);
  }

  if (!q) {
    return (
      <main className="fullscreen">
        <div style={{ fontSize: 56 }} className="pulse">🧠</div>
        <div className="big" style={{ marginTop: 8 }}>{pack ? t("trivia.pack.title", { name: pack.about }) : t("games.trivia.name")}</div>
        <p className="sub" style={{ marginTop: 8 }}>{pack?.mine ? t("trivia.pack.host") : t("trivia.preparing")}</p>
      </main>
    );
  }

  const secs = Math.max(0, Math.ceil((q.until - conn.serverNow()) / 1000));
  const gained = reveal?.gained[me];

  return (
    <main style={{ minHeight: "100dvh", padding: 16, display: "flex", flexDirection: "column" }}>
      {/* paddingLeft משאיר מקום לכפתור היציאה הצף (אצל המארח הוא רחב יותר: "סיום משחק") */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingLeft: me === room.hostId ? 140 : 96 }}>
        <span className="chip">{q.index + 1}/{q.total}</span>
        {!reveal ? <span className="chip" style={{ color: secs <= 4 ? "#ff8a8a" : undefined }}>⏱️ {secs}s</span>
          : <span className="chip">{t("trivia.answered_n", { n: answered })}</span>}
      </div>
      <div className="card" style={{ marginTop: 14, textAlign: "center", padding: "22px 16px" }}>
        <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.4 }}>{q.q}</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 8 }}>
        {q.options.map((opt, i) => {
          const isCorrect = reveal && i === reveal.correct;
          const isMine = chosen === i;
          const dim = reveal && !isCorrect;
          return (
            <button key={i} onPointerDown={() => answer(i)} disabled={chosen !== null || !!reveal || pack?.mine}
              style={{
                border: isMine ? "3px solid #fff" : "none", borderRadius: 16, padding: "20px 10px", fontSize: 16, fontWeight: 800,
                color: "#0c0817", background: OPT_COLORS[i], opacity: dim ? 0.35 : 1, minHeight: 74,
                boxShadow: isCorrect ? "0 0 24px #34e89e" : "none", transition: "opacity .2s",
                position: "relative",
              }}>
              {opt}
              {isCorrect && <span style={{ position: "absolute", top: 4, left: 6, fontSize: 18 }}>✓</span>}
              {reveal && <span style={{ position: "absolute", bottom: 2, right: 8, fontSize: 12, color: "#0c0817aa" }}>{reveal.tally[i]}</span>}
            </button>
          );
        })}
      </div>
      {reveal ? (
        <div style={{ textAlign: "center", marginTop: 14 }}>
          {pack?.mine ? null : chosen === reveal.correct
            ? <div className="big popin" style={{ color: "var(--money)", fontSize: 26 }}>+{gained} 🎉</div>
            : <div className="big" style={{ color: "#ff8a8a", fontSize: 22 }}>{chosen === null ? t("trivia.no_answer") : t("trivia.wrong")} 😬</div>}
          <div className="card" style={{ marginTop: 12, maxWidth: 300, margin: "12px auto 0", padding: 10 }}>
            {Object.entries(scores).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pid, s], idx) => (
              <div key={pid} style={{ display: "flex", justifyContent: "space-between", fontSize: 14, padding: "3px 4px" }}>
                <span>{idx === 0 ? "👑 " : ""}{nameOf(pid)}{pid === me ? ` ${t("trivia.me")}` : ""}</span>
                <b style={{ color: "var(--money)" }}>{s}</b>
              </div>
            ))}
          </div>
        </div>
      ) : pack?.mine ? (
        <p className="sub" style={{ textAlign: "center", marginTop: 16 }}>{t("trivia.pack.host")} {t("trivia.answered_n", { n: answered })}</p>
      ) : chosen !== null ? (
        <p className="sub" style={{ textAlign: "center", marginTop: 16 }}>{t("trivia.locked", { n: answered })}</p>
      ) : (
        <p className="sub" style={{ textAlign: "center", marginTop: 16 }}>{t("trivia.tap_hint")}</p>
      )}
    </main>
  );
}
