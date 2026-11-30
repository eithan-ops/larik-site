// "חנוכה עם המשפחה" (t-cto-family-hanukkah-block-2026-11-13). Run: npx tsx test/familyHanukkah.test.ts (from client/)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { familyHanukkahOn } from "../src/lib/familyHanukkah";

const at = (iso: string) => Date.parse(iso);
assert.equal(familyHanukkahOn(at("2026-11-30T23:59:00+02:00"), "he"), false);
assert.equal(familyHanukkahOn(at("2026-12-01T00:00:00+02:00"), "he"), true);
assert.equal(familyHanukkahOn(at("2026-12-13T23:59:00+02:00"), "he"), true);
assert.equal(familyHanukkahOn(at("2026-12-14T00:00:00+02:00"), "he"), false);
assert.equal(familyHanukkahOn(at("2026-12-05T12:00:00+02:00"), "en"), false, "Hebrew only");

const block = readFileSync(new URL("../src/components/FamilyHanukkah.tsx", import.meta.url), "utf8");
const links = [...block.matchAll(/href=\{`([^`?]+)\?\$\{UTM\}`\}/g)].map((m) => m[1]);
assert.deepEqual(links, ["https://maklidim.co.il/beginners", "https://fruit-fight.com/where-to-buy"]);
assert.ok(block.includes('"utm_source=family-hanukkah&utm_campaign=larik"'));
assert.ok(block.includes("להורים") && block.includes("קלפים אקראיים"));
assert.ok(!/\/order|קנו|בקשו|₪|kinreign|layla/i.test(block));
const home = readFileSync(new URL("../src/components/Home.tsx", import.meta.url), "utf8");
assert.ok(home.includes("<FamilyHanukkah />"));
console.log("familyHanukkah: 10 checks passed");
