/**
 * מדידת משחקים: לכל התחלה סגירה אחת, ושום משחק לא נספר פעמיים.
 * הרצה (מתוך server/): npx tsx ../client/test/gameTrack.test.ts
 */
import assert from "node:assert";
import { createGameTracker, gameEventName } from "../src/lib/gameTrack";
import { CATALOG } from "../../shared/protocol";
import type { RoomSnapshot } from "../../shared/protocol";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
}

/** טלפון אחד. אותו disk בשני טלפונים עוקבים = רענון של אותו מכשיר */
function phone(me: string, disk: { v: string | null } = { v: null }) {
  const events: string[] = [];
  const params: Record<string, Record<string, unknown>> = {};
  let games = 0;
  const tr = createGameTracker("ABCD", {
    fire: (e, p) => { events.push(e); params[e] = p; },
    finished: () => { games++; },
    load: () => disk.v, save: (v) => { disk.v = v; },
  });
  return { see: (s: Partial<RoomSnapshot>) => tr.update(snap(s), me), left: () => tr.left("guest"), events, params, disk, games: () => games };
}
const players = ["p1", "p2", "p3"].map((id) => ({ id, name: id, emoji: "🙂", armed: true, connected: true, isHost: id === "p1" }));
const snap = (s: Partial<RoomSnapshot>): RoomSnapshot => ({ code: "ABCD", phase: "lobby", hostId: "p1", players, ...s });
const inGame = (gameId: string, gameRun: number, x: Partial<RoomSnapshot> = {}) => ({ phase: "game" as const, gameId, gameRun, gamePids: ["p1", "p2", "p3"], ...x });
const over = (gameId: string, gameRun: number, x: Partial<RoomSnapshot> = {}) => ({ phase: "ceremony" as const, gameId, gameRun, ceremony: { title: "", winnerId: "p2", gamesPlayed: 1 } as never, ...x });

console.log("מדידת משחקים:");

test("טריוויה: המארח שולח גם את האירוע עם שם המשחק, אורח רק את הכללי", () => {
  const host = phone("p1"), guest = phone("p2");
  for (const p of [host, guest]) { p.see(inGame("trivia", 5)); p.see(inGame("trivia", 5)); p.see(over("trivia", 5)); p.see(over("trivia", 5)); }
  assert.deepEqual(host.events, ["game_started", "g_trivia_start", "game_ended", "g_trivia_end", "room_completed"]);
  assert.deepEqual(guest.events, ["game_started", "game_ended"]);
  assert.equal(guest.params.game_ended.result, "won");
});

test("המתחזה: סיום בחשיפה, בלי לחכות לחזרה ללובי; סבב נוסף = זוג נוסף", () => {
  const p = phone("p1");
  p.see(inGame("impostor", 9));
  p.see(inGame("impostor", 9, { roundsStarted: 1 }));
  assert.deepEqual(p.events, ["game_started", "g_impostor_start"]);
  p.see(inGame("impostor", 9, { roundsStarted: 1, gameRounds: 1 }));
  assert.deepEqual(p.events.slice(2), ["game_ended", "g_impostor_end", "room_completed"]);
  assert.equal(p.params.game_ended.end, "reveal");
  p.see(inGame("impostor", 9, { roundsStarted: 2, gameRounds: 1 }));
  p.see(inGame("impostor", 9, { roundsStarted: 2, gameRounds: 2 }));
  assert.deepEqual(p.events.slice(5), ["game_started", "g_impostor_start", "game_ended", "g_impostor_end"], "room_completed פעם אחת בלבד");
  p.see({ phase: "lobby", gameId: "impostor", gameRun: 9, roundsStarted: 2, gameRounds: 2 });
  assert.equal(p.events.length, 9, "החזרה ללובי אחרי חשיפה לא סופרת שוב");
  assert.equal(p.games(), 1);
});

test("המתחזה: המארח יוצא לפני החשיפה = נטישה", () => {
  const p = phone("p1");
  p.see(inGame("impostor", 9, { roundsStarted: 1 }));
  p.see({ phase: "lobby", gameId: "impostor", gameRun: 9, roundsStarted: 1 });
  assert.deepEqual(p.events, ["game_started", "g_impostor_start", "game_aborted", "g_impostor_abort"]);
});

test("'חדש' בלי חשיפה לא פותח התחלה שנייה בלי סגירה", () => {
  const p = phone("p2");
  p.see(inGame("impostor", 9, { roundsStarted: 1 }));
  p.see(inGame("impostor", 9, { roundsStarted: 2 }));
  p.see(inGame("impostor", 9, { roundsStarted: 2, gameRounds: 1 }));
  assert.deepEqual(p.events, ["game_started", "game_ended"]);
});

test("המתחזה למתקדמים: טקס אחרי הניקוד לא סופר סיום שני", () => {
  const p = phone("p1");
  p.see(inGame("undercover", 3, { roundsStarted: 1 }));
  p.see(inGame("undercover", 3, { roundsStarted: 1, gameRounds: 1 }));
  p.see(over("undercover", 3, { roundsStarted: 1, gameRounds: 1 }));
  assert.equal(p.events.filter((e) => e === "game_ended").length, 1);
  assert.equal(p.events.filter((e) => e === "room_completed").length, 1);
});

test("משחק בתורות שהמארח סגר אחרי תור שלם = סיום; לפני = נטישה", () => {
  const a = phone("p1"), b = phone("p1");
  a.see(inGame("alias", 4)); a.see({ phase: "lobby", gameId: "alias", gameRun: 4, gameRounds: 2 });
  assert.deepEqual(a.events, ["game_started", "g_alias_start", "game_ended", "g_alias_end", "room_completed"]);
  b.see(inGame("alias", 4)); b.see({ phase: "lobby", gameId: "alias", gameRun: 4 });
  assert.deepEqual(b.events, ["game_started", "g_alias_start", "game_aborted", "g_alias_abort"]);
});

test("רענון באמצע משחק לא סופר את אותו משחק פעמיים, והסיום עדיין נספר", () => {
  const before = phone("p2");
  before.see(inGame("wall", 7));
  const after = phone("p2", before.disk);
  after.see(inGame("wall", 7));
  after.see(over("wall", 7));
  assert.deepEqual([...before.events, ...after.events], ["game_started", "game_ended"]);
});

test("טלפון שפספס את הסוף וחזר למשחק הבא סופר את הבא", () => {
  const p = phone("p2");
  p.see(inGame("wall", 7)); p.see(inGame("trivia", 8)); p.see(over("trivia", 8));
  assert.deepEqual(p.events, ["game_started", "game_started", "game_ended"]);
  assert.equal(p.params.game_ended.game_id, "trivia");
});

test("שחקן שיצא באמצע סוגר את המשחק שלו; מי שצופה לא נספר", () => {
  const p = phone("p2");
  p.see(inGame("bombs", 2)); p.left();
  assert.deepEqual(p.events, ["game_started", "game_aborted"]);
  assert.equal(p.params.game_aborted.end, "left");
  const late = phone("p9");
  late.see(inGame("bombs", 2)); late.see(over("bombs", 2)); late.left();
  assert.deepEqual(late.events, []);
});

test("בחירת משחק בלובי נספרת פעם אחת, ורק אצל המארח", () => {
  const h = phone("p1"), g = phone("p2");
  for (const p of [h, g]) { p.see({}); p.see({ gameId: "trivia" }); p.see({ gameId: "trivia" }); p.see(inGame("trivia", 1)); p.see(over("trivia", 1)); p.see({ gameId: "trivia", gameRun: 1 }); }
  assert.equal(h.events.filter((e) => e === "game_selected").length, 1);
  assert.equal(g.events.filter((e) => e === "game_selected").length, 0);
});

test("שמות האירועים חוקיים לכל המשחקים בקטלוג", () => {
  for (const g of CATALOG) for (const k of ["start", "end", "abort"] as const) {
    const n = gameEventName(g.id, k);
    assert.match(n, /^g_[a-z0-9_]+_(start|end|abort)$/); assert.ok(n.length <= 40, n);
  }
});

if (failed) { console.error(`${failed} נכשלו`); process.exit(1); }
console.log("הכול עבר");
