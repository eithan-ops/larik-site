/**
 * ניתוק אמיתי מול "שיהוק" (t-cto-larik-connection-lost-2026-11-26).
 * עד 30.11 connection_lost נשלח על כל סגירה של הסוקט, גם כשהטלפון רק ננעל לרגע וחזר לבד אחרי שנייה.
 * מעכשיו: סגירה שחוזרת תוך LOSS_GRACE_MS נשלחת כ-connection_recovered (עם משך הנפילה),
 * ורק מי שלא חזר אחרי LOSS_GRACE_MS נספר כ-connection_lost.
 */
export const LOSS_GRACE_MS = 15000;

/** משפחת מערכת ההפעלה בלבד (בלי גרסה ובלי דפדפן), לפילוח הניתוקים לפי מכשיר */
export function osFamily(ua: string): "ios" | "android" | "other" {
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && /Mobile\//i.test(ua))) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

type Fire = (event: "connection_lost" | "connection_recovered", extra: { down_ms?: number }) => void;

/** עוקב אחרי closed → open. setTimer/clearTimer/now ניתנים להחלפה בבדיקות. */
export function createLossWatch(
  fire: Fire,
  opts: { now?: () => number; setTimer?: (fn: () => void, ms: number) => unknown; clearTimer?: (h: unknown) => void } = {},
) {
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let closedAt = 0;
  let timer: unknown = null;
  let lost = false;
  return {
    closed() {
      if (timer || lost) return;
      closedAt = now();
      timer = setTimer(() => { timer = null; lost = true; fire("connection_lost", {}); }, LOSS_GRACE_MS);
    },
    open() {
      if (lost) { lost = false; return; } // כבר נספר כניתוק; החזרה המאוחרת לא נספרת שוב
      if (!timer) return;
      clearTimer(timer); timer = null;
      fire("connection_recovered", { down_ms: now() - closedAt });
    },
    stop() { if (timer) clearTimer(timer); timer = null; },
  };
}
