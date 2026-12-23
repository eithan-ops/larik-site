/**
 * LARIK — מונים לפי משחק: כמה הותחלו, כמה הגיעו לסוף, וכמה המארח החזיר ללובי באמצע.
 *
 * למה: ב-GA יש רק סכומים (game_started / game_ended / game_aborted) בלי מזהה משחק,
 * ובלי זה אי אפשר לבחור אילו משחקים לשים בראש המדף. כאן נספר לפי משחק ולפי יום,
 * בלי שום מזהה של שחקן או חדר.
 *
 * קובץ טהור, בלי צד־אפקטים, כדי שאפשר יהיה לבדוק את המיזוג ישירות.
 */

/** [התחילו, הסתיימו, ננטשו] */
export type GameCounts = [number, number, number];
/** יום (YYYY-MM-DD) → מזהה משחק → מונים */
export type GamesByDay = Record<string, Record<string, GameCounts>>;

export const GAME_DAYS_KEPT = 90;

export type GameEvent = "start" | "end" | "abort";
const SLOT: Record<GameEvent, 0 | 1 | 2> = { start: 0, end: 1, abort: 2 };

export function bumpGame(byDay: GamesByDay, day: string, gameId: string, ev: GameEvent): void {
  const d = (byDay[day] ??= {});
  const c = (d[gameId] ??= [0, 0, 0]);
  c[SLOT[ev]] += 1;
}

function sane(v: unknown): GamesByDay {
  const out: GamesByDay = {};
  if (!v || typeof v !== "object") return out;
  for (const [day, games] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !games || typeof games !== "object") continue;
    for (const [id, c] of Object.entries(games as Record<string, unknown>)) {
      if (!Array.isArray(c)) continue;
      (out[day] ??= {})[id] = [Number(c[0]) || 0, Number(c[1]) || 0, Number(c[2]) || 0];
    }
  }
  return out;
}

/** מיזוג היסטוריה שמורה עם הדלתא מאז העלייה: סכום לכל תא, ושמירה של 90 הימים האחרונים */
export function mergeGamesByDay(saved: unknown, live: unknown): GamesByDay {
  const out: GamesByDay = {};
  for (const src of [sane(saved), sane(live)]) {
    for (const [day, games] of Object.entries(src)) {
      for (const [id, c] of Object.entries(games)) {
        const t = ((out[day] ??= {})[id] ??= [0, 0, 0]);
        t[0] += c[0]; t[1] += c[1]; t[2] += c[2];
      }
    }
  }
  const keep = Object.keys(out).sort().slice(-GAME_DAYS_KEPT);
  return Object.fromEntries(keep.map((d) => [d, out[d]]));
}

/** סכום לכל משחק בטווח ימים (כולל), מהגבוה לנמוך לפי התחלות */
export function totalsByGame(byDay: GamesByDay, from = "0000-00-00", to = "9999-99-99"): [string, GameCounts][] {
  const t: Record<string, GameCounts> = {};
  for (const [day, games] of Object.entries(byDay)) {
    if (day < from || day > to) continue;
    for (const [id, c] of Object.entries(games)) {
      const x = (t[id] ??= [0, 0, 0]);
      x[0] += c[0]; x[1] += c[1]; x[2] += c[2];
    }
  }
  return Object.entries(t).sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]));
}
