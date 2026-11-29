import { useState } from "react";
import { currentLang } from "../lib/locale";
import { familyHanukkahOn } from "../lib/familyHanukkah";

/**
 * "חנוכה עם המשפחה" — one small block, the same on the home pages of Larik,
 * HaPritzorim and Maklidim (HQ idea-company-2026-11-12, Legal 12.11).
 * Shown only 1.12–13.12 (Israel time), and only in Hebrew: the two sites it
 * links to are Hebrew-only. Speaks to parents, links to the two other family
 * sites with utm_source=family-hanukkah&utm_campaign=larik. No data collected.
 * Hebrew stays here on purpose (not in locales/): it is a dated Israeli block.
 */
const UTM = "utm_source=family-hanukkah&utm_campaign=larik";

export default function FamilyHanukkah() {
  const [now] = useState(() => Date.now());
  if (!familyHanukkahOn(now, currentLang())) return null;
  const link = { display: "block", padding: "10px 12px", minHeight: 44, borderRadius: 12, background: "var(--card2)", color: "inherit", textDecoration: "none", marginTop: 8 } as const;
  return (
    <section className="card popin" aria-labelledby="family-hanukkah-title" style={{ marginTop: 12, width: "100%", maxWidth: 340 }}>
      <h2 id="family-hanukkah-title" style={{ fontSize: 16, margin: 0 }}>
        חנוכה עם המשפחה <span className="sub">· להורים</span>
      </h2>
      <a href={`https://maklidim.co.il/beginners?${UTM}`} style={link}>
        <span aria-hidden="true">⌨️ </span><b>אתגר הקלדה לחופשה</b>
        <div className="sub">מקלידים: 10 דקות ביום, חינם</div>
      </a>
      <a href={`https://fruit-fight.com/where-to-buy?${UTM}`} style={link}>
        <span aria-hidden="true">🃏 </span><b>קלפי הפריצורים בחנויות</b>
        <div className="sub">איפה קונים לקראת החג. בכל חבילה קלפים אקראיים</div>
      </a>
    </section>
  );
}
