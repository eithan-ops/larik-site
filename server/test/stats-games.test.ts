/**
 * מונים לפי משחק (22.12.2026): התחילו / הסתיימו / ננטשו, לפי יום.
 * הרצה: npx tsx test/stats-games.test.ts
 */
import assert from "node:assert";
import { bumpGame, mergeGamesByDay, totalsByGame, GAME_DAYS_KEPT, type GamesByDay } from "../src/stats-games";
import { Room, type GameFactory, type GameInstance } from "../src/engine";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
}
console.log("מונים לפי משחק:");

test("bumpGame סופר לפי יום, משחק וסוג", () => {
  const b: GamesByDay = {};
  bumpGame(b, "2026-12-05", "wall", "start");
  bumpGame(b, "2026-12-05", "wall", "start");
  bumpGame(b, "2026-12-05", "wall", "end");
  bumpGame(b, "2026-12-05", "trivia", "abort");
  assert.deepStrictEqual(b, { "2026-12-05": { wall: [2, 1, 0], trivia: [0, 0, 1] } });
});

test("מיזוג סוכם תאים בין עליות ולא מאבד היסטוריה", () => {
  const saved = { "2026-12-05": { wall: [3, 2, 1] }, "2026-12-06": { trivia: [1, 1, 0] } };
  const live = { "2026-12-06": { trivia: [2, 0, 1], wall: [1, 1, 0] } };
  assert.deepStrictEqual(mergeGamesByDay(saved, live), {
    "2026-12-05": { wall: [3, 2, 1] },
    "2026-12-06": { trivia: [3, 1, 1], wall: [1, 1, 0] },
  });
});

test("מסמך ישן בלי השדה, או זבל, לא מפיל", () => {
  assert.deepStrictEqual(mergeGamesByDay(undefined, null), {});
  assert.deepStrictEqual(mergeGamesByDay({ "x": { a: [1] }, "2026-12-07": { b: "no", c: [1, "2", null] } }, {}), { "2026-12-07": { c: [1, 2, 0] } });
});

test(`נשמרים רק ${GAME_DAYS_KEPT} הימים האחרונים`, () => {
  const saved: GamesByDay = {};
  for (let i = 0; i < GAME_DAYS_KEPT + 5; i++) bumpGame(saved, new Date(Date.UTC(2026, 0, 1) + i * 864e5).toISOString().slice(0, 10), "wall", "start");
  const out = mergeGamesByDay(saved, {});
  assert.strictEqual(Object.keys(out).length, GAME_DAYS_KEPT);
  assert.ok(!out["2026-01-01"]);
});

test("totalsByGame סוכם בטווח וממיין לפי התחלות", () => {
  const b = { "2026-12-04": { wall: [9, 9, 0] as [number, number, number] }, "2026-12-05": { wall: [1, 1, 0] as [number, number, number], abyss: [4, 1, 2] as [number, number, number] }, "2026-12-13": { wall: [2, 0, 1] as [number, number, number] } };
  assert.deepStrictEqual(totalsByGame(b, "2026-12-05", "2026-12-13"), [["abyss", [4, 1, 2]], ["wall", [3, 1, 1]]]);
});

test("החדר מדווח abort כשהמארח חוזר ללובי באמצע משחק, ו-end כשהמשחק נגמר", () => {
  const seen: string[] = [];
  let endNow: (() => void) | undefined;
  const stub: GameFactory = (ctx) => {
    endNow = () => ctx.end({ title: "x", scores: {} } as never);
    return { onStart() {}, onMessage() {}, onJoin() {}, onLeave() {}, dispose() {} } as unknown as GameInstance;
  };
  const room = new Room("TEST", { send() {} }, { forehead: stub }, () => Date.now(), {
    gameStarted: (g) => seen.push(`start:${g}`),
    gameOutcome: (g, ev) => seen.push(`${ev}:${g}`),
  });
  ["p1", "p2", "p3"].forEach((p, i) => room.join(p, "שחקן" + i, "🙂"));
  room.onMessage("p1", { t: "select_game", gameId: "forehead", config: { deck: "animals" } } as never);
  room.onMessage("p1", { t: "start_game" } as never);
  room.onMessage("p1", { t: "back_to_lobby" } as never);
  room.onMessage("p1", { t: "back_to_lobby" } as never); // בלובי — לא נספר שוב
  room.onMessage("p1", { t: "start_game" } as never);
  endNow!();
  assert.deepStrictEqual(seen, ["start:forehead", "abort:forehead", "start:forehead", "end:forehead"]);
});

if (failed) { console.error(`${failed} נכשלו`); process.exit(1); }
console.log("הכול עבר");
