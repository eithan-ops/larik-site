/**
 * טלפון שנעלם באמצע לא תוקע את החדר. שעון מדומה, קוד השרת האמיתי.
 * הרצה: npx tsx test/dropouts.test.ts
 */
import { mock } from "node:test";
mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
import assert from "node:assert";
import { Room, RoomManager, type GameFactory } from "../src/engine";
import { createForehead } from "../src/games/forehead";
import { createAlias } from "../src/games/alias";
import { createImpostor } from "../src/games/impostor";
import { createSpods } from "../src/games/spods";
import type { ServerMsg, RoomSnapshot } from "../../shared/protocol";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
}
const wait = (s: number) => { for (let i = 0; i < s * 10; i++) mock.timers.tick(100); };

function table(gameId: string, factory: GameFactory, pids: string[]) {
  const log = new Map<string, ServerMsg[]>(pids.map((p) => [p, []]));
  const outcomes: string[] = [];
  const r = new Room("TEST", { send: (pid, m) => { log.get(pid)?.push(m); } }, { [gameId]: factory }, () => Date.now(), { gameOutcome: (_g, ev) => outcomes.push(ev) });
  pids.forEach((p) => r.join(p, p, "🙂"));
  const say = (pid: string, d: unknown) => r.onMessage(pid, { t: "game", d } as never);
  /** כל הודעות המשחק (כולל cue) שהטלפון קיבל, מסוג מסוים */
  const got = (pid: string, a: string) => log.get(pid)!.flatMap((m) => ((m.t === "game" || m.t === "cue") && (m.d as { a: string }).a === a ? [m.d as unknown as Record<string, never>] : []));
  const snap = (): RoomSnapshot => r.snapshot();
  r.onMessage(pids[0], { t: "select_game", gameId, config: {} });
  r.onMessage(pids[0], { t: "start_game" });
  assert.equal(snap().phase, "game", "המשחק לא התחיל");
  return { r, say, got, snap, outcomes };
}
const P4 = ["p1", "p2", "p3", "p4"];

console.log("טלפון שנעלם:");

test("על המצח: שחקן שהתנתק בשלב ההנחה לא מונע מהמשחק להתחיל", () => {
  const g = table("forehead", createForehead, P4);
  for (const p of ["p1", "p2", "p4"]) g.say(p, { a: "fh_placed" });
  g.r.disconnect("p3");
  wait(5); assert.equal(g.got("p1", "fh_turn").length, 0, "התחיל לפני זמן החסד");
  wait(10); assert.ok(g.got("p1", "fh_turn").length > 0, "המשחק לא התחיל");
});

test("על המצח: שחקן שיצא בשלב ההנחה לא מונע מהמשחק להתחיל, ולא מקבל תור", () => {
  const g = table("forehead", createForehead, P4);
  g.r.onMessage("p3", { t: "leave" });
  for (const p of ["p1", "p2", "p4"]) g.say(p, { a: "fh_placed" });
  wait(400);
  const turns = g.got("p1", "fh_turn").map((t) => t.pid as string);
  assert.ok(turns.length >= 6); assert.ok(!turns.includes("p3"), "מי שיצא קיבל תור");
  assert.deepEqual(new Set(turns), new Set(["p1", "p2", "p4"]));
});

test("על המצח: ניתוק קצר בשלב ההנחה — ממשיכים לחכות לו", () => {
  const g = table("forehead", createForehead, P4);
  g.r.disconnect("p3"); wait(4); g.r.join("p3", "p3", "🙂");
  for (const p of ["p1", "p2", "p4"]) g.say(p, { a: "fh_placed" });
  wait(30); assert.equal(g.got("p1", "fh_turn").length, 0);
  g.say("p3", { a: "fh_placed" }); wait(3);
  assert.equal(g.got("p1", "fh_turn").length, 1);
});

test("על המצח: מנותק שחזר מקבל שוב תור, והמשחק נגמר", () => {
  const g = table("forehead", createForehead, P4);
  for (const p of P4) g.say(p, { a: "fh_placed" });
  wait(2); g.r.disconnect("p3"); wait(120); g.r.join("p3", "p3", "🙂");
  const from = g.got("p1", "fh_turn").length;
  wait(200);
  assert.ok(g.got("p1", "fh_turn").slice(from).some((t) => t.pid === "p3"), "לא חזר לסדר");
  for (let i = 0; i < 40 && g.snap().phase === "game"; i++) {
    const pid = g.got("p1", "fh_turn").at(-1)!.pid as string;
    g.say(pid, { a: "fh_guess" }); for (const p of P4) if (p !== pid) g.say(p, { a: "fh_vote", ok: true });
    wait(3);
  }
  assert.deepEqual(g.outcomes, ["end"]);
});

test("על המצח: כשנשאר שחקן אחד המשחק נסגר", () => {
  const g = table("forehead", createForehead, ["p1", "p2", "p3"]);
  g.r.onMessage("p2", { t: "leave" }); g.r.onMessage("p3", { t: "leave" }); wait(1);
  assert.equal(g.snap().phase, "ceremony");
});

test("על הלשון: מי שיצא לא מקבל תור של 45 שניות מול מסך ריק", () => {
  const g = table("alias", createAlias, P4);
  g.r.onMessage("p3", { t: "leave" }); wait(400);
  const turns = g.got("p1", "al_turn").map((t) => t.pid as string);
  assert.ok(!turns.includes("p3")); assert.equal(turns.length, 6);
  assert.deepEqual(g.outcomes, ["end"]);
});

test("המתחזה: 'סיבוב חדש' עובד גם כשכל השאר עם מסך נעול, ומי שחוזר מקבל קלף", () => {
  const g = table("impostor", createImpostor, P4);
  g.say("p1", { a: "im_expose" });
  for (const p of ["p2", "p3", "p4"]) g.r.disconnect(p);
  g.say("p1", { a: "im_next" });
  assert.equal(g.got("p1", "im_role").at(-1)!.round, 2, "הכפתור לא עשה כלום");
  g.r.join("p2", "p2", "🙂");
  assert.equal(g.got("p2", "im_role").at(-1)!.round, 2);
});

test("המתחזה: חזרה ללובי אחרי חשיפה נספרת כסיום, ולפניה כנטישה", () => {
  const a = table("impostor", createImpostor, P4);
  a.say("p1", { a: "im_expose" });
  assert.deepEqual([a.snap().roundsStarted, a.snap().gameRounds], [1, 1]);
  a.r.onMessage("p1", { t: "back_to_lobby" });
  assert.deepEqual(a.outcomes, ["end"]);
  const b = table("impostor", createImpostor, P4);
  b.r.onMessage("p1", { t: "back_to_lobby" });
  assert.deepEqual(b.outcomes, ["abort"]);
});

test("ספורט פודים: המאמן נעלם — השלט עובר למארח החדש ועובד", () => {
  const g = table("sp_colors", (c) => createSpods(c, "colors"), P4);
  g.r.disconnect("p1"); wait(61);
  const host = g.snap().hostId; assert.notEqual(host, "p1");
  g.say(host, { a: "sp_ctl", op: "start" }); wait(8);
  const s = g.got(host, "sp_state").at(-1)!.s as unknown as { phase: string; pods: string[]; aths: { pid: string }[] };
  assert.notEqual(s.phase, "setup", "הכפתור 'התחל' של המאמן החדש לא עבד");
  assert.ok(!s.pods.includes(host)); assert.ok(!s.aths.some((x) => x.pid === host));
});

test("המארח יוצא בזמן שכולם עם מסך נעול — הראשון שחוזר הוא המארח", () => {
  const g = table("impostor", createImpostor, P4);
  g.r.onMessage("p1", { t: "back_to_lobby" });
  for (const p of ["p2", "p3", "p4"]) g.r.disconnect(p);
  g.r.onMessage("p1", { t: "leave" });
  g.r.join("p3", "p3", "🙂"); g.r.join("p2", "p2", "🙂");
  assert.equal(g.snap().hostId, "p3", "החדר נשאר בלי מארח");
  assert.equal(g.snap().players.filter((p) => p.isHost).length, 1);
  g.r.join("p4", "p4", "🙂"); g.r.onMessage("p3", { t: "start_game" });
  assert.equal(g.snap().phase, "game");
});

test("קוד של חדר שנסגר מובחן מקוד שגוי", () => {
  const m = new RoomManager({ send() {} }, {});
  const code = m.createRoom().code;
  m.cleanup(); wait(21 * 60); m.cleanup();
  assert.equal(m.get(code), undefined);
  assert.equal(m.wasClosed(code), true); assert.equal(m.wasClosed("QQQQ"), false);
});

if (failed) { console.error(`${failed} נכשלו`); process.exit(1); }
console.log("הכול עבר");
process.exit(0);
