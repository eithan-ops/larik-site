// t-cto-larik-connection-lost-2026-11-26. Run: npx tsx test/netLoss.test.ts (from client/)
import assert from "node:assert/strict";
import { createLossWatch, LOSS_GRACE_MS, osFamily } from "../src/lib/netLoss";

let checks = 0;
const ok = (c: boolean, m: string) => { assert.ok(c, m); checks++; };

ok(osFamily("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1") === "ios", "iPhone");
ok(osFamily("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1") === "ios", "iPadOS");
ok(osFamily("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131 Mobile Safari/537.36") === "android", "Android");
ok(osFamily("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131") === "other", "desktop");

function rig() {
  let t = 0; const timers: { fn: () => void; at: number; id: number }[] = []; let nextId = 1;
  const fired: { e: string; down_ms?: number }[] = [];
  const w = createLossWatch((e, x) => fired.push({ e, ...x }), {
    now: () => t,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ fn, at: t + ms, id }); return id; },
    clearTimer: (h) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = (ms: number) => { t += ms; for (const x of [...timers]) if (x.at <= t) { timers.splice(timers.indexOf(x), 1); x.fn(); } };
  return { w, fired, advance };
}

{ // חזרה אחרי 2 שניות: recovered, לא lost
  const { w, fired, advance } = rig();
  w.closed(); advance(2000); w.open(); advance(LOSS_GRACE_MS * 2);
  ok(fired.length === 1 && fired[0].e === "connection_recovered" && fired[0].down_ms === 2000, "blip counted as recovered");
}
{ // לא חזר: lost אחרי 15 שניות, ובחזרה המאוחרת לא נספר שוב
  const { w, fired, advance } = rig();
  w.closed(); advance(LOSS_GRACE_MS - 1);
  ok(fired.length === 0, "nothing before grace");
  advance(1);
  ok(fired.length === 1 && fired[0].e === "connection_lost", "lost after grace");
  w.open();
  ok(fired.length === 1, "late return not double-counted");
}
{ // כמה closed ברצף = טיימר אחד
  const { w, fired, advance } = rig();
  w.closed(); w.closed(); advance(1000); w.closed(); w.open();
  ok(fired.length === 1 && fired[0].down_ms === 1000, "repeated closed = one window");
}
{ // open בלי closed לפני: כלום. stop מבטל
  const { w, fired, advance } = rig();
  w.open(); w.closed(); w.stop(); advance(LOSS_GRACE_MS * 2);
  ok(fired.length === 0, "open without closed / stop cancels");
}
console.log(`netLoss: ${checks} checks passed`);
