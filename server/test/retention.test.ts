/**
 * תקופות השמירה שמופיעות ב-/privacy (סעיף 6): חבורה — 12 חודשים מהמשחק האחרון,
 * טבלת האתגר היומי — 30 יום. ובלי Gemini: ספק ה-AI היחיד הוא Groq.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeMemoryStore, RETENTION } from "../src/store";
import { Groups } from "../src/groups";

const DAY = 24 * 3600 * 1000;
let t = Date.UTC(2026, 11, 6);
const clock = () => t;

async function main() {
  // 1) הזיכרון מכבד TTL, וכתיבה מחדשת אותו
  const s = makeMemoryStore(clock);
  await s.put("x", { a: 1 }, { ttlSec: 10 });
  assert.deepEqual(await s.get("x"), { a: 1 });
  t += 9_000; await s.put("x", { a: 2 }, { ttlSec: 10 });
  t += 9_000; assert.deepEqual(await s.get("x"), { a: 2 }, "כתיבה מחדשת את הספירה");
  t += 2_000; assert.equal(await s.get("x"), null, "פג אחרי 10 שניות מהכתיבה האחרונה");
  await s.put("y", 1); t += 1000 * DAY; assert.equal(await s.get("y"), 1, "בלי ttl — לא פג");

  // 2) חבורה נמחקת אחרי 12 חודשים בלי משחק, ומתחדשת בכל כתיבה
  const store = makeMemoryStore(clock);
  const groups = new Groups(store, clock);
  const g = await groups.create("חבורה", [{ pid: "p1", name: "א", emoji: "🙂" }, { pid: "p2", name: "ב", emoji: "😀" }]);
  t += 300 * DAY;
  assert.ok(await groups.get(g.id), "קיימת אחרי 300 יום");
  await groups.rename(g.id, "חדש");
  t += 300 * DAY;
  assert.ok(await groups.get(g.id), "כתיבה ביום 300 מחדשת — קיימת ביום 600");
  t += 70 * DAY;
  assert.equal(await groups.get(g.id), null, "נמחקת 365 יום אחרי הכתיבה האחרונה");
  assert.equal(RETENTION.groupSec, 365 * 24 * 3600);
  assert.equal(RETENTION.dailySec, 30 * 24 * 3600);

  // 3) Gemini לא נקרא יותר בשרת
  const src = readFileSync(new URL("../src/aideck.ts", import.meta.url), "utf8");
  assert.ok(!/generativelanguage\.googleapis\.com|GEMINI_API_KEY\b(?! לא נקרא)/.test(src.replace(/^ \*.*$/gm, "")), "אין קריאה ל-Gemini");
  console.log("retention ✓");
}
main().catch((e) => { console.error(e); process.exit(1); });
