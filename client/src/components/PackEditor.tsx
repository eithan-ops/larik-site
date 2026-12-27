import { useEffect, useRef, useState } from "react";
import {
  PACK_A_MAX, PACK_MIN, PACK_NAME_MAX, PACK_Q_MAX, PACK_SIZE,
  emptyDraft, itemState, packProblem, playable, type PackDraft, type PackInfo, type PackItem,
} from "../../../shared/pack";
import { t, currentLang } from "../lib/locale";
import { useNs } from "../lib/useNs";
import { Sfx, vibrate } from "../lib/audio";
import "../pack.css";

/**
 * חפיסה אישית 🎉 — המארח כותב 10 שאלות על בעל/ת השמחה.
 *
 * שאלה אחת במסך: 50 שדות ברצף בטלפון הם טופס, לא משחק. הטיוטה נשמרת כל הזמן בזיכרון
 * של החדר בשרת (לא בטלפון), כך שנעילת מסך או רענון לא מוחקים אותה — ואחרי שהחדר נסגר אין ממנה זכר.
 */

/** בינתיים רק בעברית: הנוסח שמתחת לשדות ומדיניות הפרטיות נבדקו משפטית רק בעברית */
export const packAvailable = () => currentLang() === "he";

const BLANK = " "; // המארח מחק את השאלה כדי לכתוב אחרת (ריק ממש = עוד לא נגע בתבנית)
const questionText = (it: PackItem, i: number, name: string) =>
  it.q === "" ? t(`pack.tpl.${i + 1}`, { name: name.trim() || "___" }) : it.q;

/** הנוסח שהחדר ישחק: תבניות שלא נערכו מקבלות את השם */
export function resolvePack(d: PackDraft): PackDraft {
  return { name: d.name.trim(), items: d.items.map((it, i) => ({ ...it, q: questionText(it, i, d.name) })) };
}

/** הכניסה מהלובי */
export function PackEntry({ pack, selected, onClick }: { pack?: PackInfo; selected: boolean; onClick: () => void }) {
  if (!packAvailable()) return null;
  return (
    <button className={"pack-entry" + (selected ? " on" : "")} onClick={onClick}>
      <span className="pe-ic">🎉</span>
      <span>
        <b>{pack ? t("lobby.pack_name", { name: pack.name }) : t("lobby.pack_btn")}</b>
        <span className="pe-sub">{pack ? t("lobby.pack_have", { n: pack.count }) : t("lobby.pack_sub")}</span>
      </span>
    </button>
  );
}

export default function PackEditor({ draft, online, exists, onChange, onSave, onBack, onClear, onDone }: {
  draft: PackDraft | null;
  online: boolean;
  exists: boolean;
  onChange: (d: PackDraft) => void;
  onSave: (d: PackDraft) => void;
  onBack: () => void;
  onClear: () => void;
  onDone: (d: PackDraft) => void;
}) {
  const ready = useNs("pack");
  const d = draft ?? emptyDraft();
  const [step, setStep] = useState(() => (d.name.trim() ? 1 : 0)); // 0 = השם, 1..10 = השאלות
  const [err, setErr] = useState("");
  const [asking, setAsking] = useState(false);
  const top = useRef<HTMLElement>(null);

  // שמירה שוטפת לזיכרון החדר, וגם רגע לפני שהמסך ננעל
  const latest = useRef({ draft, onSave });
  latest.current = { draft, onSave };
  useEffect(() => {
    if (!draft || !online) return;
    const h = setTimeout(() => onSave(draft), 500);
    return () => clearTimeout(h);
  }, [draft, online]);
  useEffect(() => {
    const flush = () => { const l = latest.current; if (document.visibilityState === "hidden" && l.draft) l.onSave(l.draft); };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, []);
  useEffect(() => { top.current?.scrollIntoView({ block: "start" }); }, [step]);

  if (!ready) return <main />;

  const full = resolvePack(d);
  const have = playable(full).length;
  const i = step - 1;
  const it = d.items[i];

  function patch(p: Partial<PackItem>) {
    setErr("");
    onChange({ ...d, items: d.items.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  }
  function go(n: number) { setErr(""); setStep(Math.max(0, Math.min(PACK_SIZE, n))); }

  function finish() {
    const bad = packProblem(full);
    if (bad) {
      if (bad.why === "name") setStep(0);
      else if (bad.at !== undefined) setStep(bad.at + 1);
      setErr(t(`pack.bad.${bad.why}`, { i: (bad.at ?? 0) + 1, n: PACK_MIN, have }));
      vibrate(60);
      return;
    }
    if (!online) { setErr(t("pack.offline")); return; }
    Sfx.fanfare(); vibrate([40, 30, 80]);
    onDone(d);
  }

  return (
    <main ref={top} className="pack">
      <div className="pack-head">
        <button className="chip" onClick={() => { if (draft && online) onSave(draft); onBack(); }}>{t("pack.back")}</button>
        <span className="chip">{t("pack.count", { n: have, of: PACK_SIZE })}</span>
      </div>
      <h1>{t("pack.title")}{step > 0 ? <> <bdi>{d.name.trim()}</bdi></> : "…"}</h1>

      {step === 0 ? (
        <div className="card">
          <label htmlFor="pk-name">{t("pack.name")}</label>
          <input id="pk-name" className="input" value={d.name} maxLength={PACK_NAME_MAX} placeholder={t("pack.name_ph")}
            autoComplete="off" enterKeyHint="next" aria-describedby="pk-note"
            onChange={(e) => { setErr(""); onChange({ ...d, name: e.target.value }); }}
            onKeyDown={(e) => { if (e.key === "Enter" && d.name.trim()) go(1); }} />
          <Note />
          <p className="pack-how">{t("pack.how", { n: PACK_MIN })}</p>
        </div>
      ) : (
        <>
          <div className="pack-dots" role="group" aria-label={t("pack.q_all")}>
            {full.items.map((x, k) => {
              const s = itemState(x.q, x);
              return (
                <button key={k} className={`pack-dot ${s}${k === i ? " cur" : ""}`} aria-current={k === i || undefined}
                  aria-label={t("pack.q_n", { i: k + 1, of: PACK_SIZE }) + (s === "ok" ? " ✓" : "")} onClick={() => go(k + 1)}>
                  {s === "ok" ? "✓" : k + 1}
                </button>
              );
            })}
          </div>
          <div className="card" key={i}>
            <label htmlFor="pk-q">{t("pack.q_n", { i: step, of: PACK_SIZE })}</label>
            <textarea id="pk-q" className="input" rows={2} maxLength={PACK_Q_MAX} autoComplete="off"
              value={questionText(it, i, d.name).replace(/^ $/, "")}
              onChange={(e) => patch({ q: e.target.value.replace(/\n/g, " ") || BLANK })}
              onBlur={() => { if (it.q !== "" && !it.q.trim()) patch({ q: "" }); }} />
            <label htmlFor="pk-a">{t("pack.right")}</label>
            <input id="pk-a" className="input right" value={it.a} maxLength={PACK_A_MAX} autoComplete="off" enterKeyHint="next"
              onChange={(e) => patch({ a: e.target.value })} />
            <label htmlFor="pk-w0">{t("pack.wrong")}</label>
            {it.w.map((w, k) => (
              <input key={k} id={`pk-w${k}`} className="input" value={w} maxLength={PACK_A_MAX} autoComplete="off" enterKeyHint="next"
                aria-label={t("pack.wrong_n", { i: k + 1 })} placeholder={t("pack.wrong_n", { i: k + 1 })}
                onChange={(e) => patch({ w: it.w.map((x, j) => (j === k ? e.target.value : x)) })} />
            ))}
            <Note />
          </div>
        </>
      )}

      {err && <p className="pack-err" role="alert">{err}</p>}

      <div className="pack-nav">
        {step > 0 && <button className="btn ghost" onClick={() => go(step - 1)}>{t("pack.prev")}</button>}
        {step < PACK_SIZE && (
          <button className={"btn" + (have >= PACK_MIN ? " ghost" : " gold")} disabled={step === 0 && !d.name.trim()} onClick={() => go(step + 1)}>
            {step === 0 ? t("pack.start") : t("pack.next")}
          </button>
        )}
      </div>
      {step > 0 && (have >= PACK_MIN || step === PACK_SIZE) && (
        <button className="btn gold" onClick={finish}>{t("pack.done")}</button>
      )}

      {(exists || draft) && (asking ? (
        <div className="pack-nav">
          <button className="btn danger" onClick={onClear}>{t("pack.clear_yes")}</button>
          <button className="btn ghost" onClick={() => setAsking(false)}>{t("pack.clear_no")}</button>
        </div>
      ) : (
        <button className="pack-clear" onClick={() => setAsking(true)}>{t("pack.clear")}</button>
      ))}
    </main>
  );
}

/** הנוסח של Legal, מילה במילה — לא לערוך בלי לחזור אליהם */
function Note() {
  return <p id="pk-note" className="pack-note">{t("pack.legal")}</p>;
}
