/**
 * "על הלשון" — אליאס בתורות.
 */
import type { GameCtx, GameInstance } from "../engine";
import type { AliasClientMsg, GameClientMsg } from "../../../shared/protocol";
import { resolveDeck, deckLabel, type DeckConfig } from "../decks";

const TURN_MS = 45_000;
const ROUNDS_PER_PLAYER = 2;

export function createAlias(ctx: GameCtx): GameInstance {
  const chosen = resolveDeck((ctx.config ?? {}) as DeckConfig, ctx.lang);
  const deck = [...chosen.cards].sort(() => Math.random() - 0.5);
  let deckPos = 0;
  const players = ctx.connectedPlayers().map((p) => p.id);
  const order = [...players].sort(() => Math.random() - 0.5);
  const scores: Record<string, number> = Object.fromEntries(players.map((p) => [p, 0]));
  let turnIdx = -1;
  let turnsPlayed = 0;
  let describer = "";
  let turnUntil = 0;
  let currentWord = "";
  let turnTimer: NodeJS.Timeout | undefined;
  let over = false;

  function nextWord() { currentWord = deck[deckPos % deck.length]; deckPos += 1; ctx.sendTo(describer, { a: "al_word", word: currentWord }); }

  function nextTurn() {
    if (over) return;
    clearTimeout(turnTimer!);
    if (turnsPlayed > 0) ctx.roundDone(); // תור של מתאר הושלם
    if (turnsPlayed >= order.length * ROUNDS_PER_PLAYER) return finish();
    // מי שהטלפון שלו מנותק לא מקבל תור — קודם כל החדר חיכה 45 שניות מול מסך ריק, פעמיים לכל מי שעזב.
    // התור שלו עדיין נספר, כדי שהמשחק ייגמר בזמן. אם אף אחד לא מחובר, לא מדלגים.
    const online = (p: string) => ctx.connectedPlayers().some((x) => x.id === p);
    turnIdx = (turnIdx + 1) % order.length;
    if (order.some(online)) while (!online(order[turnIdx])) {
      turnsPlayed += 1;
      if (turnsPlayed >= order.length * ROUNDS_PER_PLAYER) return finish();
      turnIdx = (turnIdx + 1) % order.length;
    }
    describer = order[turnIdx];
    turnsPlayed += 1;
    turnUntil = ctx.now() + TURN_MS;
    ctx.broadcast({ a: "al_turn", pid: describer, deckName: deckLabel("alias", chosen), until: turnUntil });
    nextWord();
    turnTimer = ctx.timer(TURN_MS, () => { ctx.broadcast({ a: "al_turnend", pid: describer, got: 0 }); turnTimer = ctx.timer(2500, nextTurn); });
  }

  function finish() {
    if (over) return;
    over = true;
    const ranked = [...players].sort((a, b) => scores[b] - scores[a]);
    const top = scores[ranked[0]] ?? 0;
    const winnerIds = ranked.filter((p) => (scores[p] ?? 0) === top);
    const low = scores[ranked[ranked.length - 1]] ?? 0;
    const lowIds = ranked.filter((p) => (scores[p] ?? 0) === low);
    const loser = lowIds.length === 1 && low < top ? lowIds[0] : undefined;
    ctx.end({ title: { k: "alias.end.title" }, winnerId: winnerIds[0], winnerIds, loserId: loser, scores: { ...scores } });
  }

  return {
    onStart() { ctx.timer(1500, nextTurn); },
    onMessage(pid: string, d: GameClientMsg) {
      if (over || pid !== describer) return;
      const m = d as AliasClientMsg;
      if (m.a === "al_correct") { scores[describer] = (scores[describer] ?? 0) + 1; ctx.broadcast({ a: "al_scored", pid: describer, total: scores[describer] }); nextWord(); }
      else if (m.a === "al_skip") { ctx.broadcast({ a: "al_skipped", pid: describer }); nextWord(); }
    },
    onRejoin(pid: string) {
      if (over || !describer) return;
      ctx.sendTo(pid, { a: "al_turn", pid: describer, deckName: deckLabel("alias", chosen), until: turnUntil });
      if (pid === describer && currentWord) ctx.sendTo(pid, { a: "al_word", word: currentWord });
    },
    onLeave(pid: string) { if (pid === describer) nextTurn(); },
    dispose() { clearTimeout(turnTimer!); over = true; },
  };
}
