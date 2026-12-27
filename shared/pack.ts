/**
 * חפיסה אישית 🎉 — המארח כותב שאלות על בעל/ת השמחה, וכל החדר משחק עליהן בטריוויה.
 *
 * פרטיות (תנאי Legal, idea-larik-2026-11-13): השאלות הן מידע על אדם שלישי. הן חיות אך ורק בזיכרון
 * של החדר בשרת ונמחקות כשהוא נסגר. לכן:
 *   • הן לא נכנסות ל-RoomSnapshot — רק השם ומספר השאלות; הטיוטה חוזרת רק לטלפון של מי שכתב.
 *   • הן לא נשמרות באחסון של הטלפון, לא נרשמות בלוג ולא נשלחות לאנליטיקה.
 */
export const PACK_SIZE = 10;
/** אפשר להתחיל גם לפני שכל ה-10 מלאות — שאלה שלא נגעו בה פשוט לא נכנסת למשחק */
export const PACK_MIN = 5;
export const PACK_WRONG = 3;
export const PACK_NAME_MAX = 20;
export const PACK_Q_MAX = 90;
export const PACK_A_MAX = 40;
/** הנושא בטריוויה שמשחק את החפיסה: gameConfig.cat */
export const PACK_CAT = "pack";

/** שאלה כפי שהמארח רואה אותה. q ריק = עוד לא נגע בתבנית */
export interface PackItem { q: string; a: string; w: string[] }
export interface PackDraft { name: string; items: PackItem[] }
/** מה שכל החדר יודע על החפיסה — בלי אף שאלה */
export interface PackInfo { name: string; count: number; by: string }

export const emptyItem = (): PackItem => ({ q: "", a: "", w: Array.from({ length: PACK_WRONG }, () => "") });
export const emptyDraft = (): PackDraft => ({ name: "", items: Array.from({ length: PACK_SIZE }, emptyItem) });

const str = (x: unknown, max: number): string =>
  typeof x === "string" ? [...x.replace(/\s+/g, " ")].slice(0, max).join("") : "";

/** מנקה קלט מהרשת לצורה ידועה. לא מוחק חלקים חסרים — טיוטה מותר לה להיות חלקית */
export function cleanDraft(raw: unknown): PackDraft {
  const r = (raw ?? {}) as { name?: unknown; items?: unknown };
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    name: str(r.name, PACK_NAME_MAX),
    items: Array.from({ length: PACK_SIZE }, (_, i) => {
      const it = (items[i] ?? {}) as { q?: unknown; a?: unknown; w?: unknown };
      const w = Array.isArray(it.w) ? it.w : [];
      return { q: str(it.q, PACK_Q_MAX), a: str(it.a, PACK_A_MAX), w: Array.from({ length: PACK_WRONG }, (_, k) => str(w[k], PACK_A_MAX)) };
    }),
  };
}

/** להשוואה בלבד: "פיצה" = " פיצה! " */
const norm = (s: string) => s.trim().toLowerCase().replace(/[\s.,!?'"׳״]+/g, " ").trim() || s.trim();

export type ItemState = "empty" | "partial" | "dup" | "ok";
/**
 * empty = אף תשובה לא נכתבה (השאלה לא תשוחק) · partial = חסרה שאלה או תשובה · dup = שתי תשובות זהות.
 * `q` = הטקסט הסופי של השאלה (אחרי התבנית).
 */
export function itemState(q: string, it: PackItem): ItemState {
  const answers = [it.a, ...it.w].map((x) => x.trim());
  if (answers.every((x) => !x)) return "empty";
  if (!q.trim() || answers.some((x) => !x)) return "partial";
  return new Set(answers.map(norm)).size < answers.length ? "dup" : "ok";
}

export type PackProblem = "name" | "few" | "partial" | "dup" | "dup_q";
/** null = אפשר לשחק. `at` = השאלה שצריך לתקן (0 = הראשונה) */
export function packProblem(d: PackDraft): { why: PackProblem; at?: number } | null {
  if (!d.name.trim()) return { why: "name" };
  const states = d.items.map((it) => itemState(it.q, it));
  for (const why of ["partial", "dup"] as const) {
    const at = states.indexOf(why);
    if (at >= 0) return { why, at };
  }
  const seen = new Set<string>();
  for (let i = 0; i < d.items.length; i++) {
    if (states[i] !== "ok") continue;
    const k = norm(d.items[i].q);
    if (seen.has(k)) return { why: "dup_q", at: i };
    seen.add(k);
  }
  return seen.size < PACK_MIN ? { why: "few" } : null;
}

export const playable = (d: PackDraft): PackItem[] => d.items.filter((it) => itemState(it.q, it) === "ok");
