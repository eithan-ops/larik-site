/** דף הבית שגוגל קורא: h1 אחד, קישורים לדפים שקיימים ונמצאים ב-sitemap, ו-/conquer/ מפנה ב-canonical לדף המשחק */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HOME_LINKS, SITE, isSearchBot, withHomeContent } from "../../shared/seo";

const read = (p: string) => readFileSync(new URL(`../../client/${p}`, import.meta.url), "utf-8");
const html = withHomeContent(read("index.html"));
const sitemap = read("public/sitemap.xml");

assert.equal(html.match(/<h1>/g)?.length, 1);
const hrefs = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
assert.equal(hrefs.length, 15);
for (const h of hrefs) assert.ok(sitemap.includes(`<loc>${SITE}${h}</loc>`), `${h} missing from sitemap`);

// הטקסט של קישור למשחק = ה-h1 של הדף שלו, עד המקף
for (const [href, text] of HOME_LINKS[0].links) {
  const h1 = read(`public${href}.html`).match(/<h1[^>]*>([^<]*)/)![1];
  assert.equal(text, h1.split(" — ")[0], href);
}

assert.ok(!sitemap.includes("larik.ai/conquer/"));
const conquer = read("public/conquer/index.html");
assert.match(conquer, /<html lang="he" dir="rtl">/);
assert.ok(conquer.includes('<link rel="canonical" href="https://larik.ai/games/conquer">'));

assert.ok(isSearchBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"));
assert.ok(isSearchBot("Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)"));
assert.ok(!isSearchBot("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"));
console.log("home-seo: ok");
