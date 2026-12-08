/**
 * "מופע" 🕯️ — מדידה. מריצים: npx tsx test/show-rounds.test.ts
 * המופע לא נגמר מעצמו, והמפעיל יוצא ב"סיום משחק". אם רץ אפקט אחד לפחות,
 * החזרה ללובי צריכה להגיע ללקוח עם gameRounds > 0 (= game_ended, לא game_aborted).
 */
import { test } from "node:test";
import assert from "node:assert";
import { Room, Transport } from "../src/engine";
import { createShow } from "../src/games/show";
import type { ServerMsg, RoomSnapshot } from "../../shared/protocol";

function harness() {
  const inbox = new Map<string, ServerMsg[]>();
  const transport: Transport = { send(pid, msg) { if (!inbox.has(pid)) inbox.set(pid, []); inbox.get(pid)!.push(msg); } };
  const r = new Room("SHOW", transport, { show: createShow });
  const snap = (pid: string): RoomSnapshot =>
    ((inbox.get(pid) ?? []).filter((m: any) => m.t === "room").at(-1) as any).room as RoomSnapshot;
  ["p1", "p2", "p3"].forEach((p, i) => r.join(p, "שחקן" + i, "🙂"));
  r.onMessage("p1", { t: "select_game", gameId: "show" });
  r.onMessage("p1", { t: "start_game" });
  return { r, snap };
}

test("מופע שהמפעיל הפעיל בו אפקט וסיים — נספר כסבב שהושלם", () => {
  const { r, snap } = harness();
  assert.equal(snap("p2").phase, "game");
  r.onMessage("p1", { t: "game", d: { a: "sh_set", fx: "candles" } as never });
  r.onMessage("p1", { t: "game", d: { a: "sh_set", fx: "candles" } as never });
  r.onMessage("p1", { t: "back_to_lobby" });
  assert.equal(snap("p2").phase, "lobby");
  assert.equal(snap("p2").gameRounds, 1, "סבב אחד בלבד, לא אחד לכל אפקט");
});

test("מופע שנסגר בלי שהמפעיל הפעיל אפקט — נשאר נטישה", () => {
  const { r, snap } = harness();
  r.onMessage("p1", { t: "back_to_lobby" });
  assert.equal(snap("p2").gameRounds, undefined);
});

test("אפקט מטלפון שאינו המפעיל לא נספר", () => {
  const { r, snap } = harness();
  r.onMessage("p2", { t: "game", d: { a: "sh_set", fx: "candles" } as never });
  r.onMessage("p1", { t: "back_to_lobby" });
  assert.equal(snap("p3").gameRounds, undefined);
});
