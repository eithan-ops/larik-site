/** 404 אמיתי: רק הנתיבים שהראוטר של האפליקציה מכיר מקבלים את ה-shell; כל השאר 404 (לא דף הבית ב-200) */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { isGamesAppPath } from "../../shared/seo";

for (const p of ["/", "/daily", "/play", "/mapper", "/show", "/show/ABCD", "/r/ABCD", "/r/abcd", "/en/", "/es", "/ko/", "/ar/"]) {
  assert.equal(isGamesAppPath(p), true, `${p} should serve the app shell`);
}
for (const p of ["/privacy-old", "/xyz", "/r/ABC", "/r/ABCDE", "/zz/", "/he/x", "/wp-login.php", "/games/nope", "/daily/x"]) {
  assert.equal(isGamesAppPath(p), false, `${p} should be 404`);
}

// הדפים המשפטיים קיימים כקבצים סטטיים (מוגשים ב-/privacy וכו' לפני בדיקת ה-404), בעברית ובכיוון ימין-לשמאל
for (const f of ["privacy", "terms", "accessibility", "404"]) {
  const file = new URL(`../../client/public/${f}.html`, import.meta.url);
  assert.ok(existsSync(file), `${f}.html missing`);
  const html = readFileSync(file, "utf-8");
  assert.match(html, /<html lang="he" dir="rtl">/);
  if (f !== "404") assert.match(html, new RegExp(`<link rel="canonical" href="https://larik.ai/${f}"/>`));
}
console.log("routes-404: ok");
