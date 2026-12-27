/**
 * LARIK Games — שרת Node (ws + hono-style http מינימלי)
 * מגיש גם את קבצי הלקוח הבנויים (client/dist) — תהליך אחד לכל הפיילוט.
 *
 * פריסה: כל מקום שמריץ Node (מחשב בסלון + cloudflared tunnel, VPS, Fly, Railway).
 * לעתיד: adapter ל-PartyKit/Durable Objects — המנוע (engine.ts) לא משתנה.
 */
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "http";
import { readFileSync, existsSync, statSync } from "fs";
import { join, extname, resolve } from "path";
import { randomUUID } from "crypto";
import { RoomManager, Transport } from "./engine";
import { Groups } from "./groups";
import { generateAiDeck, generateSpKit, aiDeckAvailable, askModel } from "./aideck";
import { getStore, applyRetentionBackfill } from "./store";
import { getTriviaBank } from "./triviaBank";
import { WallDaily, dailyDate, dailySeed } from "./wallDaily";
import { statRoomCreated, statPlayerJoined, statGameStarted, statGameOutcome, statConcurrent, statsPage, STATS_KEY, stats } from "./stats";
import { CATALOG } from "../../shared/protocol";
import { langForCountry, dirOf, asLang, LANGS, type Lang } from "../../shared/i18n";
import { SEO, SITE, homeUrl, langFromPath, hreflangLinks, isGamesAppPath, isSearchBot, withHomeContent } from "../../shared/seo";
import geoip from "geoip-country";
import { createForehead } from "./games/forehead";
import { createPods } from "./games/pods";
import { createBombs } from "./games/bombs";
import { createColorRules } from "./games/colorrules";
import { createSimon } from "./games/simon";
import { createDeathTouch } from "./games/deathtouch";
import { createDemons } from "./games/demons";
import { createAlias } from "./games/alias";
import { createTrivia } from "./games/trivia";
import { createWhoMost } from "./games/whomost";
import { createShow } from "./games/show";
import { createImpostor } from "./games/impostor";
import { createUndercover } from "./games/undercover";
import { createWall } from "./games/wall";
import { createHofrim } from "./games/hofrim";
import { createThieves } from "./games/thieves";
import { createAbyss } from "./games/abyss";
import { createFloors } from "./games/floors";
import { createTanks } from "./games/tanks";
import { createMetro } from "./games/metro";
import { createSpods } from "./games/spods";
import { SP_GAME_IDS } from "../../shared/spods";
import type { ClientMsg } from "../../shared/protocol";
import type { GameCtx } from "./engine";

const PORT = Number(process.env.PORT || 8787);
const CLIENT_DIST = resolve(process.cwd(), "../client/dist");
const LOCALES_DIR = resolve(process.cwd(), "../client/src/locales");

/**
 * מחרוזות ה-<title>/description/מניפסט לפי שפה — מקור אחד: המפתחות meta.* ב-locales/<lang>/{common,show}.json
 * (הלקוח משתמש באותם מפתחות לכותרת הטאב). נטען פעם אחת בעלייה; אם הקובץ חסר — נופלים ל-SEO/אנגלית.
 */
const META: Partial<Record<Lang, Record<string, string>>> = {};
for (const l of LANGS) {
  for (const ns of ["common", "show"]) {
    try {
      const d = JSON.parse(readFileSync(join(LOCALES_DIR, l, `${ns}.json`), "utf-8")) as Record<string, unknown>;
      for (const [k, v] of Object.entries(d)) if (/^(show\.)?meta\./.test(k)) (META[l] ??= {})[k] = String(v);
    } catch { /* בלי meta לשפה — נופלים לאנגלית */ }
  }
}
function meta(l: Lang, key: string, params?: Record<string, string>): string {
  let s = META[l]?.[key] ?? META.en?.[key] ?? (key === "meta.title" ? SEO[l].title : "");
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(v);
  return s;
}

/* ---------- טרנספורט ws ---------- */
const sockets = new Map<string, WebSocket>(); // playerId -> socket

const transport: Transport = {
  send(playerId, msg) {
    const ws = sockets.get(playerId);
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  },
};

const groups = new Groups();
const wallDaily = new WallDaily();
const abyssDaily = new WallDaily(undefined, undefined, "abyss");   // התהום היומית — אותה מכניקה, טבלה נפרדת

const manager = new RoomManager(transport, {
  forehead: createForehead,
  pods: createPods,
  bombs: createBombs,
  colorrules: createColorRules,
  simon: createSimon,
  deathtouch: createDeathTouch,
  demons: createDemons,
  alias: createAlias,
  trivia: createTrivia,
  whomost: createWhoMost,
  show: createShow,
  impostor: createImpostor,
  undercover: createUndercover,
  wall: createWall,
  hofrim: createHofrim,
  thieves: createThieves,
  abyss: createAbyss,
  floors: createFloors,
  tanks: createTanks,
  metro: createMetro,
  // ספורט פודים 🏃 — עשרה מזהי קטלוג, מנוע אחד
  ...Object.fromEntries(SP_GAME_IDS.map((g) => [`sp_${g}`, (ctx: GameCtx) => createSpods(ctx, g)])),
}, {
  playerJoined: statPlayerJoined,
  gameStarted: statGameStarted,
  gameOutcome: statGameOutcome,
  dailyRun: (r) => {
    // הניקוד הגיע מהשרת שהריץ את המשחק — אין כאן קלט מהלקוח. הזרע: `<game>:<date>`
    const m = /^(wall|abyss):(\d{4}-\d{2}-\d{2})/.exec(r.seed);
    if (!m) return;
    const board = m[1] === "abyss" ? abyssDaily : wallDaily;
    for (const p of r.players) {
      void board.submit({ name: p.name, emoji: p.emoji, score: p.score, wave: r.wave }, m[2]);
    }
  },
}, groups);
setInterval(() => manager.cleanup(), 60_000);

/* ---------- HTTP: יצירת חדר + הגשת לקוח ---------- */
const MIME: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json",
  ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".webmanifest": "application/manifest+json", ".ico": "image/x-icon",
};

/** המדינה של הבקשה לפי IP (Render מעביר את ה-IP המקורי ב-X-Forwarded-For). לוקאלי/לא ידוע → "" */
function countryOf(req: import("http").IncomingMessage): string {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim().replace(/^::ffff:/, "");
  try { return geoip.lookup(ip)?.country ?? ""; } catch { return ""; }
}

/**
 * הזרקת שפה ל-HTML של האפליקציה — הכלל: שפה לפי המדינה שבה פותחים (ישראל→he, ארה"ב→en, אחרת→en).
 * ה-<html lang dir> נכון כבר בבייט הראשון (אין הבהוב של עברית/כיווניות), ו-window.__LARIK נותן ללקוח
 * את המדינה לחפיסות תוכן עתידיות. ?l= בקישור לחדר ובחירה ידנית (🌐) גוברים — זה קורה בלקוח.
 */
function localizeHtml(html: string, country: string, forced: Lang | null = null): string {
  // מדינה לא ידועה (IP פרטי/פיתוח מקומי) ≠ מדינה לא נתמכת: משאירים את ברירת המחדל של ה-HTML (עברית)
  const lang: Lang = forced ?? (country ? langForCountry(country) : "he");
  const boot = `<script>window.__LARIK=${JSON.stringify({ country, lang, forced: !!forced })}</script>`;
  return html
    .replace(/<html\s+lang="[^"]*"(\s+dir="[^"]*")?>/, `<html lang="${lang}" dir="${dirOf(lang)}">`)
    // המניפסט (שם האפליקציה במסך הבית, קיצורי דרך) בשפת הדף — מוגש מהשרת לפי ?l=
    .replace(/(<link rel="manifest" href="\/[a-z]+\.webmanifest)"/, `$1?l=${lang}"`)
    .replace("</head>", `${boot}</head>`);
}

/**
 * <title>/description/og של עמודי האפליקציה שמשתפים בקישור — חדר (/r/CODE), היומית (/daily),
 * לנדינג המופע (/s) וחדר מופע (/s/r/CODE, /s/t/CODE). הטקסטים מ-locales (meta.*), בשפת הקישור.
 * חדרים לא נכנסים לאינדקס (noindex) — הם חיים שעה; הקנוניקל נשאר דף הבית בשפה.
 */
type Page = { kind: "room" | "daily" | "show" | "showroom"; code?: string };
function pageHtml(html: string, lang: Lang, page: Page): string {
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const p = page.code ? { code: page.code } : undefined;
  const [title, desc, ogUrl, index] = page.kind === "room"
    ? [meta(lang, "meta.room", p), meta(lang, "meta.room_desc"), `${SITE}/r/${page.code}`, false]
    : page.kind === "daily"
      ? [meta(lang, "meta.daily"), meta(lang, "meta.daily_desc"), `${SITE}/daily`, true]
      : page.kind === "show"
        ? [meta(lang, "show.meta.title"), meta(lang, "show.meta.desc"), `${SITE}/s`, true]
        : [meta(lang, "show.meta.room", p), meta(lang, "show.meta.room_desc"), `${SITE}/s/r/${page.code}`, false];
  let out = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(desc)}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(desc)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${ogUrl}$2`)
    .replace(/(<meta property="og:locale" content=")[^"]*(")/, `$1${SEO[lang].locale}$2`)
    .replace(/("inLanguage":\s*")[^"]*(")/, `$1${lang}$2`);
  if (page.kind === "daily") out = out.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${ogUrl}" />`);
  else if (page.kind !== "show") out = out.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${page.kind === "room" ? homeUrl(lang) : `${SITE}/s`}" />`);
  if (!index) out = out.replace("</head>", `<meta name="robots" content="noindex" />\n  </head>`);
  return out;
}

/** המניפסט (PWA) בשפת הדף: שם, כיוון, קיצור הדרך ליומית — מהקובץ הסטטי + meta.* של השפה */
function manifestJson(file: string, lang: Lang): string {
  const m = JSON.parse(readFileSync(file, "utf-8")) as Record<string, unknown>;
  const show = file.endsWith("show.webmanifest");
  m.lang = lang; m.dir = dirOf(lang);
  if (show) {
    m.description = meta(lang, "show.meta.desc");
  } else {
    m.name = meta(lang, "meta.app_name");
    m.description = SEO[lang].og;
    if (Array.isArray(m.shortcuts) && m.shortcuts[0]) {
      const s = m.shortcuts[0] as Record<string, unknown>;
      s.name = meta(lang, "meta.daily").replace(/ — LARIK$/, "");
      s.short_name = meta(lang, "meta.daily_short");
    }
  }
  return JSON.stringify(m);
}

/**
 * SEO של דף הבית בשפה: /es/ /ko/ … (ועברית בשורש). גוגל סורק מארה"ב, אז בלי כתובת לכל שפה
 * הוא רואה גרסה אחת בלבד; כאן כל כתובת מקבלת <title>/description/og/JSON-LD בשפתה, canonical
 * ו-hreflang לכל הגרסאות (הדדי — אותו בלוק בכולן). ה-SPA עצמו מתורגם ב-locales/<lang>/common.json.
 */
function seoHtml(html: string, lang: Lang): string {
  const s = SEO[lang];
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const url = homeUrl(lang);
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(s.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(s.description)}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(s.title)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(s.og)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:locale" content=")[^"]*(")/, `$1${s.locale}$2`)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />\n    ${hreflangLinks()}`)
    // JSON-LD: השפה, הכתובת והתיאור של האפליקציה בשפת הדף
    .replace(/("inLanguage":\s*")[^"]*(")/, `$1${lang}$2`)
    .replace(/("url":\s*")https:\/\/larik\.ai\/(")/, `$1${url}$2`)
    .replace(/("description":\s*")[^"]*(")/, `$1${s.description.replace(/"/g, "'")}$2`);
}

const http = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  // הלקוח (PWA שנטען מהמטמון) שואל את המדינה — הזרקת ה-HTML לא זמינה לו
  if (url.pathname === "/api/geo") {
    const country = countryOf(req);
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ country, lang: langForCountry(country) }));
    return;
  }
  if (url.pathname === "/api/create-room") {
    // ?code=ARIEL — קוד קבוע לאירועים (מודפס על כרטיסים); אם החדר כבר קיים מחזירים אותו
    const wanted = (url.searchParams.get("code") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 10);
    let room;
    if (wanted.length >= 3) room = manager.get(wanted) ?? manager.createRoom(wanted);
    else room = manager.createRoom();
    // ?g=ABCDE — פתיחת חדר עבור חבורה קיימת, כך שהערב נזקף לעונה שלה
    const gid = (url.searchParams.get("g") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
    if (gid) void room.attachGroup(gid);
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ code: room.code, group: gid || undefined }));
    statRoomCreated();
    return;
  }
  // עמוד החבורה — טבלת עונה שאפשר לשתף בלי להיות בחדר
  if (url.pathname === "/api/group") {
    const gid = (url.searchParams.get("id") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
    groups.get(gid)
      .then((g) => {
        res.writeHead(g ? 200 : 404, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify(g ? groups.summarize(g) : { error: "err.group_missing" }));
      })
      .catch(() => { res.writeHead(503); res.end(JSON.stringify({ error: "err.store_down" })); });
    return;
  }
  /**
   * האתגר היומי של החומה.
   * GET /api/wall-daily        → הזרע של היום והטבלה
   * GET /api/wall-daily/room   → פותח חדר סולו שמתחיל מעצמו, מחזיר קוד
   */
  if (url.pathname === "/api/wall-daily" || url.pathname === "/api/wall-daily/room") {
    const date = dailyDate();
    if (url.pathname.endsWith("/room")) {
      const room = manager.createRoom();
      room.armSoloDaily("wall", { seed: dailySeed(date), solo: true, difficulty: "normal" });
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ code: room.code, date }));
      statRoomCreated();
      return;
    }
    wallDaily.board(date)
      .then((b) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify({ date, runs: b.runs, top: b.entries.slice(0, 20) }));
      })
      .catch(() => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ date, runs: 0, top: [] })); });
    return;
  }
  /**
   * התהום היומית 🕳️ — אותו פיר לכל הארץ, צניחה אחת, סולו.
   * GET /api/abyss-daily        → הטבלה של היום
   * GET /api/abyss-daily/room   → פותח חדר סולו שמתחיל מעצמו, מחזיר קוד
   */
  if (url.pathname === "/api/abyss-daily" || url.pathname === "/api/abyss-daily/room") {
    const date = dailyDate();
    if (url.pathname.endsWith("/room")) {
      const room = manager.createRoom();
      room.armSoloDaily("abyss", { seed: `abyss:${date}`, solo: true, descents: 1 });
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ code: room.code, date }));
      statRoomCreated();
      return;
    }
    abyssDaily.board(date)
      .then((b) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify({ date, runs: b.runs, top: b.entries.slice(0, 20) }));
      })
      .catch(() => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ date, runs: 0, top: [] })); });
    return;
  }
  if (url.pathname === "/api/health") {
    res.writeHead(200); res.end("ok"); return;
  }
  /**
   * מצב האחסון — בלי סודות, רק איזה ספק מחובר והאם כתיבה+קריאה עוברות.
   * זה מה שמאפשר לוודא מבחוץ שמשתני הסביבה נדבקו נכון, בלי לנחש.
   */
  if (url.pathname === "/api/store-status") {
    const store = getStore();
    // probe() עוקף את המטמון בכוונה — אחרת כתיבה שנכשלה נראית כמו הצלחה
    store.probe()
      .then((ok) => {
        res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify({
          kind: store.kind,
          writable: ok,
          persists: store.kind !== "memory" && ok,
          triviaBank: getTriviaBank().size(),
          triviaActive: getTriviaBank().active(),
          triviaPending: getTriviaBank().pendingCount(),
        }));
      })
      .catch((e) => {
        res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify({ kind: store.kind, writable: false, persists: false, error: String(e).slice(0, 200) }));
      });
    return;
  }
  /** הטריוויה היומית — אותן שאלות לכל השחקנים באותו יום */
  if (url.pathname === "/api/daily-trivia") {
    const day = (url.searchParams.get("d") || "").match(/^\d{4}-\d{2}-\d{2}$/)
      ? url.searchParams.get("d")!
      : new Date().toISOString().slice(0, 10);
    const bank = getTriviaBank(url.searchParams.get("l") || "he");
    bank.load().then(() => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify({ date: day, lang: bank.lang, questions: bank.daily(day, 10), bankSize: bank.size() }));
    });
    return;
  }
  /** מפעל השאלות — מוגן במפתח הסטטיסטיקות, כדי שלא כל אחד ישרוף לך מכסת מודל */
  if (url.pathname === "/api/trivia/grow") {
    if (url.searchParams.get("k") !== STATS_KEY) { res.writeHead(403); res.end("no"); return; }
    const n = Math.min(50, Math.max(1, Number(url.searchParams.get("n")) || 20));
    const cat = (url.searchParams.get("cat") || "weird") as "israel" | "world" | "science" | "weird";
    getTriviaBank(url.searchParams.get("l") || "he").grow(n, cat, askModel)
      .then((r) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(r));
      })
      .catch((e) => { res.writeHead(500); res.end(String(e).slice(0, 200)); });
    return;
  }
  /**
   * תור האישור — שום שאלה שנוצרה לא מגיעה לשחקנים לפני שאדם קרא אותה.
   * GET /api/trivia/pending?k=...            → מה מחכה
   * GET /api/trivia/approve?k=...&pids=a,b   → להכניס למאגר
   * GET /api/trivia/drop?k=...&pids=a,b      → למחוק מהתור
   */
  if (url.pathname.startsWith("/api/trivia/pending")
   || url.pathname.startsWith("/api/trivia/approve")
   || url.pathname.startsWith("/api/trivia/drop")) {
    if (url.searchParams.get("k") !== STATS_KEY) { res.writeHead(403); res.end("no"); return; }
    const bank = getTriviaBank(url.searchParams.get("l") || "he");
    const pids = (url.searchParams.get("pids") || "").split(",").map((x) => x.trim()).filter(Boolean);
    const action =
      url.pathname.endsWith("/approve") ? bank.approve(pids)
      : url.pathname.endsWith("/drop") ? bank.rejectPending(pids)
      : bank.pendingList();
    action
      .then((r) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify(r));
      })
      .catch((e) => { res.writeHead(500); res.end(String(e).slice(0, 200)); });
    return;
  }
  /**
   * הוצאת שאלות משימוש. לא מוחק — מזהה שאלה הוא מיקום במערך, ומחיקה
   * הייתה מזיזה את כל המזהים שאחריה והופכת את זיכרון ה"נראה" לשקר.
   * GET /api/trivia/retire?k=...&ids=30,33,35
   */
  if (url.pathname === "/api/trivia/retire") {
    if (url.searchParams.get("k") !== STATS_KEY) { res.writeHead(403); res.end("no"); return; }
    const ids = (url.searchParams.get("ids") || "").split(",").map(Number).filter(Number.isInteger);
    getTriviaBank(url.searchParams.get("l") || "he").retire(ids)
      .then((r) => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(r));
      })
      .catch((e) => { res.writeHead(500); res.end(String(e).slice(0, 200)); });
    return;
  }
  // חפיסה אישית ✨ — פרוקסי ל-LLM (המפתח נשאר בשרת). GET /api/ai-deck?topic=...
  if (url.pathname === "/api/ai-deck") {
    const topic = url.searchParams.get("topic") || "";
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();
    generateAiDeck(topic, ip, url.searchParams.get("l") || "he")
      .then(({ status, body }) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify(body));
      })
      .catch(() => { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "deck.err.internal" })); });
    return;
  }
  // ✨ בונה האימון של ספורט-פודים — GET /api/sp-kit?topic=...&l=xx → {moves:[{ic,txt,sub}]}
  if (url.pathname === "/api/sp-kit") {
    const topic = url.searchParams.get("topic") || "";
    const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim();
    generateSpKit(topic, ip, url.searchParams.get("l") || "he")
      .then(({ status, body }) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" }); res.end(JSON.stringify(body)); })
      .catch(() => { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "deck.err.internal" })); });
    return;
  }
  // הלקוח שואל אם הפיצ'ר מופעל (יש מפתח בסביבה) — כדי להציג/להסתיר את האופציה
  if (url.pathname === "/api/ai-deck-available") {
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ available: aiDeckAvailable() }));
    return;
  }
  // דף סטטיסטיקות פרטי — larik.ai/stats?k=<מפתח>
  if (url.pathname === "/stats" || url.pathname === "/api/stats") {
    if (url.searchParams.get("k") !== STATS_KEY) { res.writeHead(404); res.end("not found"); return; }
    const liveRooms = [...manager.rooms.values()].filter((r) => !r.isEmpty).length;
    if (url.pathname === "/api/stats") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...stats, liveRooms, liveSockets: sockets.size }));
    } else {
      const names = Object.fromEntries(CATALOG.map((g) => [g.id, `${g.icon} ${g.name}`]));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(statsPage(names, liveRooms, sockets.size));
    }
    return;
  }
  // הגשת קבצי הלקוח — שתי אפליקציות מאותו dist:
  // דומיין show.* או נתיב /s → אפליקציית המופע (show.html); כל השאר → משחקים (index.html)
  if (existsSync(CLIENT_DIST)) {
    const host = String(req.headers.host || "");
    const isShowApp = host.startsWith("show.") || url.pathname === "/s" || url.pathname.startsWith("/s/");
    let file = join(CLIENT_DIST, url.pathname);
    // URLs נקיים לעמודי תוכן סטטיים: /games/trivia → games/trivia.html, /games → games/index.html
    if (existsSync(file) && statSync(file).isDirectory() && existsSync(join(file, "index.html"))) {
      file = join(file, "index.html");
    } else if ((!existsSync(file) || statSync(file).isDirectory()) && url.pathname !== "/" && existsSync(file + ".html")) {
      file = file + ".html";
    }
    // נכס חתום-hash שלא קיים (למשל chunk של גרסה אחרת בזמן החלפה) = 404 אמיתי, לא ה-shell —
    // אחרת ה-service worker שומר HTML בתור JS והאפליקציה נתקעת עד ניקוי המטמון
    if (url.pathname.startsWith("/assets/") && !existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      // כתובת שלא קיימת = 404 אמיתי (לא דף הבית ב-200): גוגל לא מאנדקס כפילויות, ו-/privacy וכו' לא "קיימים" בטעות.
      // אפליקציית המופע נשארת כמו שהייתה; באפליקציית המשחקים — רק הנתיבים שהראוטר ב-App.tsx מכיר
      if (!isShowApp && !isGamesAppPath(url.pathname)) {
        const nf = join(CLIENT_DIST, "404.html");
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(existsSync(nf) ? readFileSync(nf) : "not found");
        return;
      }
      file = join(CLIENT_DIST, isShowApp ? "show.html" : "index.html");
    }
    // המניפסט בשפה (?l= מוזרק ל-<link rel="manifest"> לפי שפת הדף; הלקוח מעדכן אחרי בחירה ידנית)
    if (/^\/(manifest|show)\.webmanifest$/.test(url.pathname) && existsSync(file)) {
      const l = asLang(url.searchParams.get("l")) ?? langForCountry(countryOf(req));
      res.writeHead(200, { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" });
      res.end(manifestJson(file, l));
      return;
    }
    // שני ה-shell-ים של האפליקציות מקבלים שפה לפי מדינה; עמודי ה-SEO הסטטיים נשארים כמו שהם
    const isAppShell = file === join(CLIENT_DIST, "index.html") || file === join(CLIENT_DIST, "show.html");
    if (isAppShell) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      let html = readFileSync(file, "utf-8");
      const country = countryOf(req);
      // מדינה לא ידועה (פיתוח מקומי) = ברירת המחדל של ה-HTML (עברית), לא "לא נתמכת" (אנגלית)
      const geoLang: Lang = country ? langForCountry(country) : "he";
      // ‎?l= בקישור (חדר/מופע/יומית ששותפו) גובר על המדינה — כמו בלקוח, וכך גם התצוגה המקדימה בוואטסאפ בשפת המשתף
      const linkLang = asLang(url.searchParams.get("l"));
      if (!isShowApp) {
        const room = url.pathname.match(/^\/r\/([A-Za-z]{4})$/);
        if (room) {
          // שפת החדר: הקישור → שפת המארח (אם החדר חי) → המדינה
          const code = room[1].toUpperCase();
          const lang = linkLang ?? asLang(manager.get(code)?.roomLang()) ?? geoLang;
          res.end(localizeHtml(pageHtml(html, lang, { kind: "room", code }), country, lang));
          return;
        }
        if (url.pathname === "/daily") {
          const lang = linkLang ?? geoLang;
          res.end(localizeHtml(pageHtml(html, lang, { kind: "daily" }), country, lang));
          return;
        }
        // דף הבית בשפה (/es/ …) → השפה נכפית מהכתובת, לא מה-IP; השורש (/) = הגרסה העברית לגוגל
        let forced = langFromPath(url.pathname);
        // השורש = הגרסה העברית בעיני גוגל (canonical + hreflang). זחלנים סורקים מארה"ב ואחרת היו מקבלים
        // אנגלית ב-/ וגם ב-/en/ — כפילות שמוחקת את העברית מהאינדקס. משתמשים אמיתיים ממשיכים לפי מדינה.
        if (!forced && url.pathname === "/" && isSearchBot(String(req.headers["user-agent"] || ""))) forced = "he";
        if (forced || url.pathname === "/") html = seoHtml(html, forced ?? "he");
        // דף הבית העברי (זחלנים, וגם גולשים מישראל — אותו תוכן בדיוק) מקבל כותרת וקישורים כבר ב-HTML
        if (url.pathname === "/" && (forced ?? linkLang ?? geoLang) === "he") html = withHomeContent(html);
        res.end(localizeHtml(html, country, forced ?? linkLang));
        return;
      }
      // אפליקציית המופע: לנדינג / חדר מופע / שער כרטיס — בשפת הקישור, אחרת לפי המדינה
      const showRoom = url.pathname.match(/^(?:\/s)?\/(?:r|t|show)\/([A-Za-z]{3,10})$/);
      const lang = linkLang ?? (showRoom ? asLang(manager.get(showRoom[1].toUpperCase())?.roomLang()) : null) ?? geoLang;
      res.end(localizeHtml(pageHtml(html, lang, showRoom ? { kind: "showroom", code: showRoom[1].toUpperCase() } : { kind: "show" }), country, lang));
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
    return;
  }
  res.writeHead(404); res.end("client not built — run: cd client && npm run build");
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server: http, path: "/ws" });

/**
 * פעימת לב: כל 25ש' שולחים ping (פריים פרוטוקול — הדפדפן עונה לבד, בלי קוד בלקוח).
 * סוקט שלא ענה עד הפעימה הבאה = מת (וויי-פיי שנפל, טלפון שנכנס לחדר בלי קליטה) → terminate.
 * בלי זה סוקט מת נשאר "מחובר" דקות ארוכות עד שה-TCP של מערכת ההפעלה מוותר: המשחק מחכה
 * לשחקן רפאים, וכשה-close המאוחר סוף-סוף מגיע הוא נוחת על שחקן שכבר חזר (ראו isCurrent למטה).
 * בונוס: תעבורה קבועה מונעת מפרוקסי בדרך (Render, רשתות סלולר) לסגור חיבור "שקט".
 */
const HEARTBEAT_MS = 25_000;
const alive = new WeakMap<WebSocket, boolean>();
setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) { ws.terminate(); continue; }
    alive.set(ws, false);
    try { ws.ping(); } catch { /* נסגר בינתיים */ }
  }
}, HEARTBEAT_MS);

wss.on("connection", (ws, req) => {
  alive.set(ws, true);
  ws.on("pong", () => alive.set(ws, true));
  const url = new URL(req.url || "", "http://x");
  const code = (url.searchParams.get("room") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 10);
  let rejoinId = (url.searchParams.get("pid") || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 36);
  const gpid = (url.searchParams.get("gpid") || "").slice(0, 64);
  const wasHost = url.searchParams.get("h") === "1";
  let room = manager.get(code);
  if (!room && rejoinId && code.length >= 3) {
    // החדר לא קיים אבל מישהו שהיה בו חוזר (pid) = השרת עלה מחדש (deploy / Render free שנרדם
    // או אותחל) ומחק את החדרים מהזיכרון. במקום "החדר נסגר" לכולם — מקימים אותו מחדש באותו קוד.
    // המשחק שרץ אבד, אבל כולם חוזרים לאותו לובי עם אותם שמות ואפשר להמשיך את הערב.
    room = manager.createRoom(code);
    room.revived = true;
    console.log(`[ws] revived room ${code} after restart`);
  }
  if (!room) {
    ws.send(JSON.stringify({ t: "error", msg: { k: "err.room_gone" }, reason: code.length < 3 ? "bad_code" : manager.wasClosed(code) ? "room_closed" : "wrong_code" }));
    ws.close();
    return;
  }
  // pid שהחדר לא מכיר (טאב חדש מהקישור) — אם המכשיר הזה כבר יושב בחדר כמנותק, מחזירים אותו לכיסא שלו
  if (!rejoinId || !room.hasPlayer(rejoinId)) {
    const byDevice = room.findDisconnectedByGpid(gpid);
    if (byDevice) rejoinId = byDevice;
  }
  const playerId = rejoinId || randomUUID().slice(0, 8);
  // אותו שחקן כבר מחזיק סוקט (ישן/זומבי) — סוגרים אותו עכשיו, כדי שלא יישאר "חצי מחובר"
  const prev = sockets.get(playerId);
  sockets.set(playerId, ws);
  // קוד 4001 = "הוחלפת" — טאב שני של אותו מכשיר לא מתחבר בחזרה אוטומטית (אחרת שני טאבים היו
  // מעיפים זה את זה בלולאה), רק כשחוזרים אליו. סוקט זומבי לא יקבל את ה-close → terminate אחרי 2ש'.
  if (prev && prev !== ws) {
    try { prev.close(4001, "replaced"); } catch { /* כבר מת */ }
    setTimeout(() => { try { prev.terminate(); } catch { /* כבר נסגר */ } }, 2000);
  }
  statConcurrent(sockets.size);
  const r = room;

  ws.on("message", (raw) => {
    alive.set(ws, true);
    let msg: ClientMsg;
    try { msg = JSON.parse(String(raw)); } catch { return; }
    try {
      if (msg.t === "join") {
        r.join(playerId, msg.name, msg.emoji, msg.gpid, msg.seen, msg.lang);
        if (wasHost) r.claimHostIfRevived(playerId);
      } else r.onMessage(playerId, msg);
    } catch (e) {
      // באג במשחק אחד לא מפיל את כל השרת (וכל החדרים האחרים איתו)
      console.error(`[ws] room ${r.code} msg ${msg?.t} failed:`, e);
    }
  });

  ws.on("error", () => { /* close יגיע אחריו */ });

  ws.on("close", () => {
    // הבאג המרכזי: טלפון שחזר מהר פותח סוקט חדש, ורק אחר כך ה-close של הסוקט הישן מגיע.
    // קודם קראנו ל-disconnect בכל מקרה — והשחקן שכבר חזר סומן מנותק (ובמשחקים מסוימים הוצא מהם).
    // עכשיו: רק הסוקט העדכני של השחקן מנתק אותו.
    if (sockets.get(playerId) !== ws) return;
    sockets.delete(playerId);
    try { r.disconnect(playerId); } catch (e) { console.error(`[ws] disconnect failed:`, e); }
  });
});

// רשת ביטחון אחרונה: חריגה שלא נתפסה (טיימר של משחק) לא מפילה את התהליך — נפילה = כל החדרים נמחקים
process.on("uncaughtException", (e) => console.error("[uncaught]", e));
process.on("unhandledRejection", (e) => console.error("[unhandled]", e));

http.listen(PORT, () => {
  console.log(`⚡ LARIK Games server on http://localhost:${PORT}`);
  console.log(`   client dist: ${existsSync(CLIENT_DIST) ? CLIENT_DIST : "(לא נבנה עדיין)"}`);
  // תקופות השמירה ממדיניות הפרטיות — גם למפתחות שנכתבו לפני שהיה TTL
  applyRetentionBackfill().catch((e) => console.warn("[store] backfill TTL נכשל:", (e as Error).message));
});
