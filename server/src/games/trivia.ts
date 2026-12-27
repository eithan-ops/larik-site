/**
 * "טריוויה" — כולם עונים בו-זמנית; ניקוד לפי נכונות + מהירות.
 */
import type { GameCtx, GameInstance } from "../engine";
import type { TriviaClientMsg, GameClientMsg } from "../../../shared/protocol";
import { getTriviaBank } from "../triviaBank";
import type { BankQ } from "../triviaBank";
import { PACK_CAT, type PackItem } from "../../../shared/pack";

const Q_COUNT = 8;
const ANSWER_MS = 12_000;
const MAX_POINTS = 1000;

interface Config { cat?: string }
/** שאלה במשחק: מהמאגר (עם id יציב) או מהחפיסה האישית (בלי — אין מה לסמן כ"נראתה") */
type GameQ = Pick<BankQ, "q" | "options" | "correct"> & { id?: number };

function shuffled<T>(xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** התשובה הנכונה נכתבת תמיד ראשונה — מערבבים כדי שלא תמיד תהיה באותו כפתור */
function packQuestion(it: PackItem): GameQ {
  const order = shuffled([0, 1, 2, 3]);
  const options = order.map((k) => (k === 0 ? it.a : it.w[k - 1]).trim());
  return { q: it.q.trim(), options, correct: order.indexOf(0) };
}

export function createTrivia(ctx: GameCtx): GameInstance {
  const cat = ((ctx.config ?? {}) as Config).cat || "mix";
  // מסננים כל שאלה שמישהו מהנוכחים כבר ראה — בסולו או בערב קודם.
  // זה מה שמונע את "רגע, את השאלה הזאת כבר קיבלנו".
  const pack = cat === PACK_CAT ? ctx.pack : undefined;
  const qs: GameQ[] = pack
    ? shuffled(pack.items).map(packQuestion)
    : getTriviaBank(ctx.lang).pick(Q_COUNT, { cat, exclude: ctx.seenUnion() });
  // מי שכתב את החפיסה יודע את כל התשובות — הוא המנחה, לא מתחרה
  const players = ctx.connectedPlayers().map((p) => p.id).filter((id) => id !== pack?.by);
  const begin = () => ({ a: "tv_begin" as const, total: qs.length, ...(pack ? { host: pack.by, about: pack.name } : {}) });
  /** חפיסה אישית: המתחרים שעדיין כאן — בלי המנחה, בלי מי שנכנס באמצע ובלי מי שנפל */
  const here = (gone?: string) => players.filter((id) => id !== gone && ctx.connectedPlayers().some((p) => p.id === id));
  /** בודקים אדם-אדם ולא רק כמות: תשובה של מי שענה ונפל לא "תופסת" את המקום של מי שעוד חושב */
  const allIn = (gone?: string) =>
    pack ? here(gone).length > 0 && here(gone).every((id) => answers.has(id)) : answers.size >= ctx.connectedPlayers().length;
  const scores: Record<string, number> = Object.fromEntries(players.map((p) => [p, 0]));
  let qIdx = -1;
  let current: { id: number; correct: number; at: number; deadline: number } | null = null;
  const answers = new Map<string, { choice: number; atServer: number }>();
  const hits: Record<string, number> = {};   // תשובות נכונות — לתואר "המוח של הערב"
  const misses: Record<string, number> = {}; // תשובות שגויות — לתואר "ביטחון עצמי מופרז"
  let over = false;

  function nextQ() {
    if (over) return;
    qIdx += 1;
    if (qIdx >= qs.length) return finish();
    const q = qs[qIdx];
    answers.clear();
    const qId = qIdx + 1;
    const at = ctx.cue(900, { a: "tv_q", qId, bankId: q.id, q: q.q, options: q.options, index: qIdx, total: qs.length, at: 0, until: 0 } as never);
    current = { id: qId, correct: q.correct, at, deadline: at + ANSWER_MS };
    ctx.timer(at + ANSWER_MS - ctx.now(), () => reveal(qId));
  }

  function reveal(id: number) {
    if (over || !current || current.id !== id) return;
    const correct = current.correct;
    const tally = [0, 0, 0, 0];
    const gained: Record<string, number> = {};
    for (const [pid, ans] of answers) {
      if (ans.choice >= 0 && ans.choice < 4) tally[ans.choice] += 1;
      if (ans.choice === correct) {
        const elapsed = Math.max(0, ans.atServer - current.at);
        const frac = Math.max(0, 1 - elapsed / ANSWER_MS);
        const pts = Math.round(300 + (MAX_POINTS - 300) * frac);
        scores[pid] = (scores[pid] ?? 0) + pts;
        gained[pid] = pts;
        hits[pid] = (hits[pid] ?? 0) + 1;
      } else {
        misses[pid] = (misses[pid] ?? 0) + 1;
      }
    }
    current = null;
    ctx.broadcast({ a: "tv_reveal", qId: id, correct, tally, scores: { ...scores }, gained });
    ctx.timer(4500, nextQ);
  }

  function finish() {
    if (over) return;
    over = true;
    const ranked = [...players].sort((a, b) => scores[b] - scores[a]);
    // תיקו בפסגה = כולם מנצחים; ליצן רק אם הוא אחרון *יחיד*
    const top = scores[ranked[0]] ?? 0;
    const winnerIds = ranked.filter((p) => (scores[p] ?? 0) === top);
    const low = scores[ranked[ranked.length - 1]] ?? 0;
    const lowIds = ranked.filter((p) => (scores[p] ?? 0) === low);
    const loser = lowIds.length === 1 && low < top ? lowIds[0] : undefined;
    const facts: Record<string, { correct?: number; wrong?: number }> = {};
    for (const pid of players) {
      const f: { correct?: number; wrong?: number } = {};
      if (hits[pid]) f.correct = hits[pid];
      if (misses[pid]) f.wrong = misses[pid];
      if (f.correct || f.wrong) facts[pid] = f;
    }
    ctx.end({
      title: pack ? { k: "trivia.pack.title", p: { name: pack.name } } : { k: "trivia.end.title" },
      winnerId: winnerIds[0], winnerIds, loserId: loser, scores: { ...scores }, facts,
      // אותן נקודות ערב כמו תמיד, בלי נקודת השתתפות למנחה שלא ענה
      ...(pack ? { about: pack.name, points: Object.fromEntries(players.map((p) => [p, winnerIds.includes(p) ? 3 : p === loser ? 0 : 1])) } : {}),
    });
  }

  return {
    onStart() { ctx.broadcast(begin()); ctx.timer(2000, nextQ); },
    onMessage(pid: string, d: GameClientMsg) {
      const m = d as TriviaClientMsg;
      if (m.a !== "tv_answer" || over || !current || m.qId !== current.id) return;
      if (answers.has(pid) || (pack && !players.includes(pid))) return;
      answers.set(pid, { choice: m.choice, atServer: m.atServer });
      ctx.broadcast({ a: "tv_answered", count: answers.size, total: pack ? here().length : ctx.connectedPlayers().length });
      if (allIn()) reveal(current.id);
    },
    /** חפיסה אישית: האחרון שחיכינו לו התנתק — לא מחכים לו עד סוף הטיימר */
    onLeave(pid: string) {
      if (!pack || over || !current || answers.has(pid)) return;
      if (allIn(pid)) reveal(current.id);
    },
    /** חזר אחרי ניתוק — בלי זה המסך שלו נשאר ריק עד השאלה הבאה (ולפעמים עד הסוף) */
    onRejoin(pid: string) {
      if (over) return;
      ctx.sendTo(pid, begin());
      if (current && !answers.has(pid) && current.deadline - ctx.now() > 1500) {
        const q = qs[qIdx];
        ctx.cue(0, { a: "tv_q", qId: current.id, bankId: q.id, q: q.q, options: q.options, index: qIdx, total: qs.length, at: 0, until: 0 } as never, [pid]);
      }
    },
    dispose() { over = true; },
  };
}
