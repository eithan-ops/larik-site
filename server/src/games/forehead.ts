/**
 * "על המצח" — לוגיקת השרת
 * כולם עם קלף על המצח; שאלות כן/לא בתורות; ניחוש נשפט בהצבעת החברים.
 * האחרון שלא ניחש — הליצן.
 */
import type { GameCtx, GameInstance } from "../engine";
import type { ForeheadClientMsg, GameClientMsg } from "../../../shared/protocol";
import { resolveDeck, deckLabel, type DeckConfig } from "../decks";

const TURN_MS = 45_000;
const VOTE_MS = 12_000;
/** כמה מחכים בשלב ההנחה לטלפון שהתנתק לפני שמתחילים בלעדיו */
const LEAVE_GRACE_MS = 10_000;

export function createForehead(ctx: GameCtx): GameInstance {
  const chosen = resolveDeck((ctx.config ?? {}) as DeckConfig, ctx.lang);
  const deck = [...chosen.cards].sort(() => Math.random() - 0.5);

  const players = ctx.connectedPlayers().map((p) => p.id);
  const cards = new Map<string, string>();
  const placed = new Set<string>();
  const saved = new Set<string>();
  const votes = new Map<string, boolean>();
  const peeks = new Map<string, number>(); // מי נתפס מציץ וכמה — לתואר "נתפס מציץ 🐀"
  let order: string[] = [...players].sort(() => Math.random() - 0.5);
  let turnIdx = -1;
  let stage: "placing" | "starting" | "playing" | "voting" | "judged" | "done" = "placing";
  let voterPid = ""; // מי מנחש כרגע
  let turnTimer: NodeJS.Timeout | undefined;
  let rank = 0;
  let stageUntil = 0; // דדליין השלב הנוכחי (תור/הצבעה) — ל-resync

  function dealCards() {
    players.forEach((pid, i) => {
      cards.set(pid, deck[i % deck.length]);
      ctx.sendTo(pid, { a: "fh_deal", card: deck[i % deck.length], deckName: deckLabel("forehead", chosen) });
    });
  }

  function activePlayers() { return order.filter((p) => !saved.has(p)); }
  /** התנתק ולא חזר תוך זמן החסד — מפסיקים לחכות לו בשלב ההנחה */
  const gone = new Set<string>();
  const online = (pid: string) => ctx.participants().some((p) => p.id === pid && p.connected);

  /**
   * מתחילים כשכל מי שמחובר הניח את הטלפון. מי שהתנתק או עזב לא מעכב —
   * קודם חיכינו לו לנצח, והמשחק לא התחיל. חזר? הוא במשחק ומקבל את התור שלו.
   */
  const expected = () => order.filter((p) => !gone.has(p));
  function maybeBegin() {
    if (stage !== "placing") return;
    const waiting = expected();
    if (waiting.length < 2 || !waiting.every((p) => placed.has(p))) return;
    stage = "starting";
    ctx.cue(1000, { a: "fh_begin" });
    ctx.timer(1000, nextTurn);
  }
  const sendPlaced = () => ctx.broadcast({ a: "fh_wait_placed", placed: expected().filter((p) => placed.has(p)), total: expected().length });

  function nextTurn() {
    if (stage === "done") return;
    stage = "playing";
    votes.clear();
    const active = activePlayers();
    if (active.length <= 1) return finish();
    // מתקדמים לתור הבא בין הפעילים, ומדלגים על מי שהטלפון שלו מנותק — אחרת כל סיבוב מחכה לו 45 שניות. אם אף אחד לא מחובר, לא מדלגים.
    const skipOffline = active.some(online);
    do turnIdx = (turnIdx + 1) % order.length;
    while (saved.has(order[turnIdx]) || (skipOffline && !online(order[turnIdx])));
    const pid = order[turnIdx];
    const until = ctx.now() + TURN_MS;
    stageUntil = until;
    ctx.broadcast({ a: "fh_turn", pid, until });
    clearTimeout(turnTimer!);
    turnTimer = ctx.timer(TURN_MS, nextTurn);
  }

  function startVote(pid: string) {
    stage = "voting";
    voterPid = pid;
    votes.clear();
    clearTimeout(turnTimer!);
    const until = ctx.now() + VOTE_MS;
    stageUntil = until;
    const card = cards.get(pid)!;
    // כולם חוץ מהמנחש מקבלים את מסך ההצבעה (הם רואים את הקלף שלו)
    for (const p of ctx.connectedPlayers()) {
      if (p.id !== pid) ctx.sendTo(p.id, { a: "fh_vote_req", pid, card, until });
    }
    turnTimer = ctx.timer(VOTE_MS, resolveVote);
  }

  function resolveVote() {
    if (stage !== "voting") return;
    stage = "judged"; // הצבעה מאוחרת לא שופטת שוב את אותו ניחוש
    const yes = [...votes.values()].filter(Boolean).length;
    const no = votes.size - yes;
    const correct = yes > no;
    const pid = voterPid;
    if (correct) {
      saved.add(pid);
      ctx.roundDone(); // שחקן ניחש את הקלף שלו
      rank += 1;
      ctx.broadcast({ a: "fh_saved", pid, rank, card: cards.get(pid)! });
      const active = activePlayers();
      if (active.length <= 1) return finish();
    } else {
      ctx.broadcast({ a: "fh_wrong", pid });
    }
    clearTimeout(turnTimer!);
    turnTimer = ctx.timer(2000, nextTurn);
  }

  function finish() {
    stage = "done";
    const loser = saved.size ? activePlayers()[0] : undefined; // כולם עזבו לפני ההתחלה? אין ליצן
    const winner = [...saved][0]; // הראשון שניצל
    const scores: Record<string, number> = {};
    [...saved].forEach((pid, i) => (scores[pid] = saved.size - i));
    if (loser) scores[loser] = 0;
    const facts: Record<string, { guessed?: number; peeks?: number }> = {};
    for (const pid of saved) facts[pid] = { guessed: 1 };
    for (const [pid, n] of peeks) facts[pid] = { ...(facts[pid] ?? {}), peeks: n };
    ctx.end({ title: { k: "forehead.end.title" }, winnerId: winner, loserId: loser, scores, facts });
  }

  return {
    onStart() {
      dealCards();
      ctx.broadcast({ a: "fh_wait_placed", placed: [], total: players.length });
    },

    onMessage(pid: string, d: GameClientMsg) {
      const m = d as ForeheadClientMsg;
      switch (m.a) {
        case "fh_placed":
          if (stage !== "placing") return;
          placed.add(pid);
          sendPlaced();
          maybeBegin(); // כולם על המצח — פתיחה מסונכרנת בעוד שנייה
          return;
        case "fh_removed":
          if (stage === "placing") {
            placed.delete(pid);
            sendPlaced();
          }
          return;
        case "fh_guess":
          // רק בעל התור, רק בשלב משחק
          if (stage === "playing" && order[turnIdx] === pid && !saved.has(pid)) startVote(pid);
          return;
        case "fh_vote":
          if (stage === "voting" && pid !== voterPid && !votes.has(pid)) {
            votes.set(pid, m.ok);
            // רק מי שבמשחק — מי שהצטרף באמצע רואה מסך המתנה ולא יכול להצביע
            const voters = order.filter((p) => p !== voterPid && online(p)).length;
            if (votes.size >= voters) resolveVote();
          }
          return;
        case "fh_peek":
          // הג'ירו תפס הצצה — אזעקה מסונכרנת אצל כולם, וגם תעודת אופי לכרטיס הסיום
          if (stage === "playing" || stage === "voting") {
            peeks.set(pid, (peeks.get(pid) ?? 0) + 1);
            ctx.cue(400, { a: "fh_cheater", pid });
          }
          return;
      }
    },

    onRejoin(pid: string) {
      const card = cards.get(pid);
      if (!card) return;
      gone.delete(pid);
      ctx.sendTo(pid, { a: "fh_deal", card, deckName: deckLabel("forehead", chosen) });
      // משחזרים את מי שכבר ניצל
      for (const s of saved) ctx.sendTo(pid, { a: "fh_saved", pid: s, rank: 0, card: cards.get(s) ?? "" });
      if (stage === "placing") {
        sendPlaced();
      } else if (stage === "playing") {
        ctx.sendTo(pid, { a: "fh_begin" });
        ctx.sendTo(pid, { a: "fh_turn", pid: order[turnIdx], until: stageUntil });
      } else if (stage === "voting" && pid !== voterPid) {
        ctx.sendTo(pid, { a: "fh_vote_req", pid: voterPid, card: cards.get(voterPid)!, until: stageUntil });
      }
    },

    onLeave(pid: string, permanent?: boolean) {
      // ניתוק רגעי לא מוחק את "הנחתי על המצח" — אחרת מי שחזר נאלץ להניח שוב והשלב נתקע
      const hisTurn = (stage === "playing" && order[turnIdx] === pid) || (stage === "voting" && voterPid === pid);
      if (permanent) {
        placed.delete(pid);
        // יוצא מהסדר לגמרי. מצביעים על הקודם לו, כדי שהתור הבא יהיה של מי שאחריו
        const i = order.indexOf(pid);
        if (i >= 0) { order = order.filter((p) => p !== pid); if (i <= turnIdx) turnIdx -= 1; }
      }
      if (stage === "placing") {
        // בעזיבה מרצון ההודעה מגיעה לפני שהשחקן נמחק מהחדר, אבל הוא כבר לא ב-order
        if (order.length < 2) return finish();
        sendPlaced();
        if (permanent) return maybeBegin();
        // ניתוק: מסך שננעל לרגע לא מוציא אף אחד. לא חזר — ממשיכים בלי לחכות לו
        ctx.timer(LEAVE_GRACE_MS, () => {
          if (stage !== "placing" || online(pid)) return;
          gone.add(pid); sendPlaced(); maybeBegin();
        });
      } else if (hisTurn) {
        stage = "playing";
        nextTurn();
      } else if (stage === "playing" && activePlayers().length <= 1) {
        finish();
      }
    },

    dispose() { clearTimeout(turnTimer!); },
  };
}
