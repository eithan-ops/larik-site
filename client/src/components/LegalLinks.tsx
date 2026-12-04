import { t } from "../lib/locale";

/** שורת "פרטיות · תנאים · נגישות" — בתחתית דף הבית ובמסך הכניסה לחדר. הדפים עצמם סטטיים (public/*.html), בעברית */
export default function LegalLinks() {
  return (
    <nav className="sub legal-links" aria-label={`${t("legal.privacy")} · ${t("legal.terms")} · ${t("legal.a11y")}`}
      style={{ textAlign: "center", fontSize: 12, marginTop: 10 }}>
      <a href="/privacy">{t("legal.privacy")}</a>{" · "}
      <a href="/terms">{t("legal.terms")}</a>{" · "}
      <a href="/accessibility">{t("legal.a11y")}</a>
    </nav>
  );
}
