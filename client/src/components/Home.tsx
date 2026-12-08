import { useEffect, useState } from "react";
import LegalLinks from "./LegalLinks";
import { navigate } from "../App";
import { createRoom } from "../lib/connection";
import { track } from "../lib/analytics";
import QRScanner from "./QRScanner";
import { myGroups, openRoomForGroup, type SavedGroup } from "../lib/group";
import { loadStreak } from "../lib/daily";
import { openDailyRoom, dailyBoard, myDailyRun, type DailyBoard } from "../lib/wallDaily";
import { t } from "../lib/locale";
import LangSwitch from "./LangSwitch";
import FamilyHanukkah from "./FamilyHanukkah";

/**
 * מסך הבית — "אלבום המדבקות קם לחיים" 🎪
 * כפתור ענק אחד ששולט במסך (פתח חדר), מדף המשחקים ("מה משחקים כאן?"),
 * והצטרפות לחברים בעדיפות שלישית. הרקע חי: דמויות המשחקים מציצות מהקצוות.
 */
/** הטקסט שנשלח לחברים עם הקישור — בקול של המותג (לפי השפה) */
const SHARE_URL = "https://larik.ai";

export default function Home() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [joining, setJoining] = useState(false);
  const [err, setErr] = useState("");
  const [shared, setShared] = useState("");
  // נקרא פעם אחת — רשימת החבורות לא משתנה תוך כדי שהמסך פתוח
  const [groups] = useState<SavedGroup[]>(() => myGroups());
  const [streak] = useState(() => loadStreak());
  const [board, setBoard] = useState<DailyBoard | null>(null);
  const [mine] = useState(() => myDailyRun());

  // הטבלה נטענת ברקע — היא נחמדה, אבל אסור שהיא תעכב את מסך הבית
  useEffect(() => { void dailyBoard().then(setBoard); }, []);

  /** שיתוף: תמונת ההירו + משפט + קישור. נופל ברכות לוואטסאפ / העתקה. */
  async function share() {
    track("share_click");
    const SHARE_TEXT = t("app.share_text");
    try {
      // ניסיון לצרף את תמונת ההירו לשיתוף עצמו (נתמך ברוב הטלפונים)
      let files: File[] | undefined;
      try {
        const blob = await (await fetch("/og-share.jpg")).blob();
        const f = new File([blob], "larik.jpg", { type: "image/jpeg" });
        if (navigator.canShare?.({ files: [f] })) files = [f];
      } catch { /* בלי תמונה — עדיין משתפים */ }
      if (navigator.share) {
        await navigator.share({ title: "LARIK", text: `${SHARE_TEXT}\n${SHARE_URL}`, url: SHARE_URL, ...(files ? { files } : {}) });
        track("share_done");
        return;
      }
    } catch { /* המשתמש ביטל או שהשיתוף נכשל — לא נורא */ return; }
    // דפדפן בלי Web Share — וואטסאפ, ואם לא אז העתקה
    const wa = `https://wa.me/?text=${encodeURIComponent(`${SHARE_TEXT}\n${SHARE_URL}`)}`;
    const w = window.open(wa, "_blank");
    if (!w) {
      try {
        await navigator.clipboard.writeText(`${SHARE_TEXT}\n${SHARE_URL}`);
        setShared(t("app.share_copied"));
        setTimeout(() => setShared(""), 2500);
      } catch { /* אין מה לעשות */ }
    }
  }

  async function host() {
    setBusy(true);
    setErr("");
    try {
      const c = await createRoom();
      track("room_created", { from: "home" });
      navigate(`/r/${c}`);
    } catch {
      setErr(t("app.err_waking"));
    }
    setBusy(false);
  }

  /** האתגר היומי — השרת פותח חדר סולו שמתחיל מעצמו */
  async function wallDaily() {
    setBusy(true);
    setErr("");
    track("wall_daily_open");
    const c = await openDailyRoom();
    if (c) navigate(`/r/${c}`);
    else setErr(t("app.err_waking"));
    setBusy(false);
  }

  /** ערב נוסף לחבורה קיימת — הנקודות ייזקפו לאותה עונה */
  async function hostForGroup(g: SavedGroup) {
    setBusy(true);
    setErr("");
    const c = await openRoomForGroup(g.id);
    if (c) { track("room_created", { from: "group" }); navigate(`/r/${c}`); }
    else setErr(t("app.err_waking"));
    setBusy(false);
  }

  function onScan(text: string) {
    setScanning(false);
    const m = text.match(/\/r\/([a-zA-Z]{4})/) || text.match(/^([a-zA-Z]{4})$/);
    if (m) { setErr(""); navigate(`/r/${m[1].toUpperCase()}`); }
    else setErr(t("app.err_not_qr"));
  }

  return (
    <main className="home-live">
      {scanning && <QRScanner onScan={onScan} onClose={() => setScanning(false)} />}

      <button className="show-corner" onClick={() => { location.href = "/s"; }} aria-label={t("home.show")}>
        🕯️<small>{t("home.show")}</small>
      </button>

      <button className="share-corner" onClick={share} aria-label={t("home.share_aria")}>
        📤<small>{t("home.share")}</small>
      </button>
      <LangSwitch />
      {shared && <div className="share-toast popin">{shared}</div>}

      <div className="home-hero">
        <img className="logo-sticker" src="/stickers/logo-larik.webp" alt="LARIK" />
        <p className="logo-sub">{t("app.tagline")}</p>
        <p className="home-pitch">
          {t("app.pitch1")}
          <br />{t("app.pitch2")}
        </p>
      </div>

      <div className="home-actions">
        {/* חבורה שנשמרה עולה מעל "חדר חדש" — למי שכבר יש עונה, זו הפעולה שהוא בא בשבילה */}
        {groups.length > 0 && (
          <button className="mega-cta" onClick={() => hostForGroup(groups[0])} disabled={busy}>
            {busy ? t("home.opening") : t("home.group_evening", { name: groups[0].name })}
          </button>
        )}

        <button className={groups.length ? "shelf-cta" : "mega-cta"} onClick={host} disabled={busy}>
          {busy && !groups.length ? t("home.opening") : t("home.new_room")}
        </button>

        <button className="shelf-cta" onClick={() => { track("shelf_open"); navigate("/play"); }}>
          {t("home.whats_here")}
        </button>

        <button className="join-cta" onClick={() => { setErr(""); setJoining(!joining); }}>
          {t("home.join_friends")}
        </button>

        {/* סולו: הסיבה לפתוח את האפליקציה גם כשאין חבורה בסלון.
            החומה קודמת לטריוויה כי היא לא צורכת תוכן ואינסופית מעצם היותה משחק. */}
        <button className="join-cta" onClick={wallDaily} disabled={busy}>
          {t("home.wall_daily")}
          {mine?.date === board?.date && mine && t("home.your_best_today", { score: mine.score })}
        </button>

        <button className="join-cta" onClick={() => navigate("/daily")}>
          {t("home.daily_trivia")}{streak.days > 0 && t("home.streak", { days: streak.days })}
        </button>
      </div>

      {joining && (
        <div className="card join-panel popin">
          <button className="btn social" onClick={() => { setJoining(false); setScanning(true); }}>
            {t("home.scan_qr")}
          </button>
          <div className="divider">{t("home.or_code")}</div>
          <input
            className="input"
            placeholder="ABCD"
            maxLength={4}
            value={code}
            style={{ letterSpacing: 8, fontWeight: 900, fontSize: 24, textTransform: "uppercase" }}
            onChange={(e) => setCode(e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())}
          />
          <button className="btn ghost" style={{ marginTop: 8 }} disabled={code.length !== 4}
            onClick={() => navigate(`/r/${code}`)}>
            {t("home.join")}
          </button>
        </div>
      )}

      {err && (
        <p className="sub popin" style={{ textAlign: "center", marginTop: 10, color: "#ff8a8a", fontWeight: 700 }}>
          {err}
        </p>
      )}

      {/* שלושת הראשונים של היום — הוכחה חברתית קטנה שמישהו כבר שיחק */}
      {board && board.top.length > 0 && (
        <div className="card popin" style={{ marginTop: 12, width: "100%", maxWidth: 340 }}>
          <div className="sub" style={{ marginBottom: 4 }}>
            {t("home.today_runs", { n: board.runs })}
          </div>
          {board.top.slice(0, 3).map((e, i) => (
            <div key={i} style={{
              display: "flex", justifyContent: "space-between", fontSize: 14,
              padding: "3px 8px", fontWeight: i === 0 ? 800 : 500,
            }}>
              <span>{["🥇", "🥈", "🥉"][i]} {e.emoji} {e.name}</span>
              <b style={{ color: i === 0 ? "var(--gold)" : "var(--money)" }}>{e.score}</b>
            </div>
          ))}
        </div>
      )}

      <FamilyHanukkah />

      <p className="sub home-foot">{t("app.foot")}</p>
      <LegalLinks />
    </main>
  );
}
