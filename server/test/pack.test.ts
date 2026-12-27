/**
 * חפיסה אישית: כתיבה, משחק, פרטיות ומחיקה. מריצים: npx tsx test/pack.test.ts
 * (כ-30 שניות: המשחק רץ בזמן אמת, התרחישים במקביל)
 */
import v8 from "node:v8";
import { Room, RoomManager, type Transport } from "../src/engine";
import { createTrivia } from "../src/games/trivia";
import { PACK_MIN, PACK_SIZE, cleanDraft, emptyDraft, itemState, packProblem, playable, type PackDraft } from "../../shared/pack";
import type { ServerMsg } from "../../shared/protocol";

let failed = 0;
const check = (name: string, cond: boolean) => { console.log((cond ? "  ✓ " : "  ✗ FAIL ") + name); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => unknown, ms = 20_000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await sleep(40); return !!f(); };

function rig() {
  const inbox = new Map<string, any[]>();
  const transport: Transport = { send: (pid, m: ServerMsg) => { (inbox.get(pid) ?? inbox.set(pid, []).get(pid)!).push(structuredClone(m)); } };
  const msgs = (pid: string, a: string) => (inbox.get(pid) ?? []).filter((m) => (m.t === "game" || m.t === "cue") && m.d?.a === a);
  const err = (pid: string) => (inbox.get(pid) ?? []).filter((m) => m.t === "error").at(-1)?.msg?.k;
  return { inbox, transport, msgs, err };
}
/** n שאלות מלאות; הנכונה תמיד מתחילה ב-YES */
const draftOf = (n: number, tag = "S3CRET"): PackDraft => {
  const d = emptyDraft();
  d.name = "דנה";
  for (let i = 0; i < n; i++) d.items[i] = { q: `${tag} q${i}?`, a: `YES${i} ${tag}`, w: [1, 2, 3].map((k) => `no${i}-${k} ${tag}`) };
  return d;
};
const pack = { cat: "pack" };

console.log("\n— בדיקת הקלט —");
{
  const d = draftOf(PACK_SIZE);
  check("10 שאלות מלאות עוברות", packProblem(d) === null && playable(d).length === 10);
  check(`${PACK_MIN} מלאות מספיקות, השאר לא נכנסות`, packProblem(draftOf(PACK_MIN)) === null && playable(draftOf(PACK_MIN)).length === PACK_MIN);
  check("פחות מזה לא", packProblem(draftOf(PACK_MIN - 1))?.why === "few");
  check("בלי שם לא", packProblem({ ...d, name: "  " })?.why === "name");
  const e = draftOf(10); e.items[3].w[1] = "  ";
  check("תשובה ריקה נתפסת, עם מספר השאלה", JSON.stringify(packProblem(e)) === '{"why":"partial","at":3}');
  const u = draftOf(10); u.items[6].w[0] = " " + u.items[6].a + "! ";
  check("תשובה כפולה נתפסת גם עם רווח וסימן", JSON.stringify(packProblem(u)) === '{"why":"dup","at":6}');
  const q = draftOf(10); q.items[8].q = q.items[2].q;
  check("שאלה כפולה נתפסת", JSON.stringify(packProblem(q)) === '{"why":"dup_q","at":8}');
  check("תבנית בלי תשובות = ריקה", itemState("מה?", { q: "", a: "", w: ["", "", ""] }) === "empty");
  const junk = cleanDraft({ name: 7, items: [{ q: "x".repeat(999), a: null, w: "no" }, null, "z"] });
  check("זבל מהרשת לא מפיל ונחתך", junk.name === "" && junk.items.length === 10 && junk.items[0].q.length === 90 && junk.items[0].w.length === 3);
  check("undefined לא מפיל", cleanDraft(undefined).items.length === 10);
}

async function game() {
  const { transport, inbox, msgs, err } = rig();
  const room = new Room("PK", transport, { trivia: createTrivia });
  room.join("H", "מארח", "🔵"); room.join("A", "אבי", "🟢"); room.join("B", "בת", "🟡");
  room.onMessage("H", { t: "select_game", gameId: "trivia", config: pack });
  room.onMessage("H", { t: "start_game" });
  check("אין חפיסה: לא מתחיל, ומוסבר למה", room.snapshot().phase === "lobby" && err("H") === "err.no_pack");
  room.onMessage("A", { t: "pack_save", draft: draftOf(10), done: true });
  check("אורח לא יכול לכתוב חפיסה", !room.snapshot().pack);
  room.onMessage("H", { t: "pack_save", draft: draftOf(5) });
  check("טיוטה לא נחשבת מוכנה", !room.snapshot().pack);
  const bad = draftOf(5); bad.items[0].a = "";
  room.onMessage("H", { t: "pack_save", draft: bad, done: true });
  check("חפיסה לא תקינה נדחית גם בשרת", !room.snapshot().pack);
  room.onMessage("H", { t: "pack_save", draft: draftOf(5), done: true });
  check("כולם רואים שם ומספר", JSON.stringify(room.snapshot().pack) === '{"name":"דנה","count":5,"by":"H"}');
  check("אף שאלה לא הגיעה לאורחים לפני המשחק", !JSON.stringify([inbox.get("A"), inbox.get("B")]).includes("S3CRET"));
  room.disconnect("H"); room.join("H", "מארח", "🔵"); room.disconnect("A"); room.join("A", "אבי", "🟢");
  check("רענון מחזיר את הטיוטה למי שכתב", inbox.get("H")!.some((m) => m.t === "pack" && m.draft.items[0].q.includes("S3CRET")));
  check("ורק לו", !inbox.get("A")!.some((m) => m.t === "pack"));

  room.onMessage("H", { t: "start_game" });
  const mid = inbox.get("H")!.length;
  room.disconnect("H"); room.join("H", "מארח", "🔵");
  check("גם רענון באמצע המשחק מחזיר לו את הטיוטה", inbox.get("H")!.slice(mid).some((m) => m.t === "pack"));
  check("tv_begin אומר מי מנחה ועל מי", msgs("A", "tv_begin")[0].d.host === "H" && msgs("A", "tv_begin")[0].d.about === "דנה");
  const spots = new Set<number>(); const asked = new Set<string>();
  for (let i = 0; i < 5; i++) {
    await until(() => msgs("A", "tv_q").length > i);
    const q = msgs("A", "tv_q")[i]; const right = q.d.options.findIndex((o: string) => o.startsWith("YES"));
    spots.add(right); asked.add(q.d.q);
    if (i === 0) {
      check("השאלה לא מסגירה את הנכונה ואין לה מזהה מאגר", q.d.correct === undefined && q.d.bankId === undefined && q.d.options.length === 4);
      room.onMessage("H", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: right, atServer: q.at + 1 } });
      check("תשובה של המנחה לא נספרת", msgs("A", "tv_answered").length === 0);
    }
    room.onMessage("A", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: right, atServer: q.at + 300 } });
    if (i === 0) {
      room.onMessage("A", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: (right + 1) % 4, atServer: q.at + 400 } });
      check("לחיצה כפולה לא נספרת פעמיים", msgs("A", "tv_answered").length === 1 && msgs("A", "tv_answered")[0].d.total === 2);
    }
    if (i === 2) { // בת מתנתקת אחרי שאבי ענה
      room.disconnect("B");
      check("שחקן שנפל: ממשיכים מיד, לא מחכים לטיימר", msgs("A", "tv_reveal").length === 3);
      room.join("C", "גל", "🟠"); // נכנס באמצע
    } else if (i !== 3) room.onMessage("B", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: (right + 1) % 4, atServer: q.at + 500 } });
    if (i === 3) {
      check("ומי שנכנס באמצע לא מעכב", msgs("A", "tv_reveal").length === 4);
      room.join("B", "בת", "🟡"); // חוזרת
    }
  }
  await until(() => room.snapshot().phase === "ceremony");
  const s = room.snapshot(); const c = s.ceremony!;
  check("5 שאלות שונות שוחקו עד הסוף", asked.size === 5 && s.phase === "ceremony");
  check("הטקס: שם בלבד, בלי אף שאלה", c.about === "דנה" && !JSON.stringify(s).includes("S3CRET"));
  check("אבי ניצח, המנחה בלי נקודות", c.winnerId === "A" && c.eveningScores.A === 3 && c.eveningScores.H === undefined);
  room.onMessage("H", { t: "back_to_lobby" });
  check("אפשר לשחק שוב", !!room.snapshot().pack);
  room.onMessage("H", { t: "pack_clear" });
  check("מחיקה יזומה מנקה", !room.snapshot().pack);
  const before = inbox.get("H")!.length;
  room.disconnect("H"); room.join("H", "מארח", "🔵");
  check("ואחריה גם הטיוטה איננה", !inbox.get("H")!.slice(before).some((m) => m.t === "pack"));
  room.close();
  return spots;
}

async function leaver() {
  const { transport, msgs } = rig();
  const room = new Room("LV", transport, { trivia: createTrivia });
  for (const p of ["H", "A", "B", "C"]) room.join(p, p, "🙂");
  room.onMessage("H", { t: "pack_save", draft: draftOf(5), done: true });
  room.onMessage("H", { t: "select_game", gameId: "trivia", config: pack }); room.onMessage("H", { t: "start_game" });
  await until(() => msgs("A", "tv_q").length);
  const q = msgs("A", "tv_q")[0]; const ans = (p: string) => room.onMessage(p, { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: 0, atServer: q.at + 300 } });
  ans("A"); room.disconnect("A"); ans("B");
  check("ענה ונפל: לא חותכים את מי שעוד חושב", msgs("C", "tv_reveal").length === 0);
  room.onMessage("C", { t: "leave" });
  check("וכשהאחרון עוזב, ממשיכים", msgs("B", "tv_reveal").length === 1);
  room.close();
}

async function plain() {
  const { transport, msgs } = rig();
  const room = new Room("PL", transport, { trivia: createTrivia });
  room.join("H", "מארח", "🔵"); room.join("A", "אבי", "🟢");
  room.onMessage("H", { t: "select_game", gameId: "trivia", config: { cat: "israel" } });
  room.onMessage("H", { t: "pack_save", draft: draftOf(5), done: true });
  room.onMessage("H", { t: "start_game" });
  await until(() => msgs("H", "tv_q").length);
  const q = msgs("H", "tv_q")[0];
  check("טריוויה רגילה לא השתנתה: שאלות מהמאגר, המארח עונה", typeof q.d.bankId === "number" && msgs("H", "tv_begin")[0].d.host === undefined && !q.d.q.includes("S3CRET"));
  room.onMessage("H", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: 0, atServer: q.at + 300 } });
  room.onMessage("A", { t: "game", d: { a: "tv_answer", qId: q.d.qId, choice: 1, atServer: q.at + 300 } });
  check("ושניהם נספרים", msgs("H", "tv_reveal").length === 1);
  room.close();
}

/** האם מחרוזת עדיין חיה בזיכרון התהליך — הבדיקה הישירה ביותר ל"נמחקות" */
async function inHeap(parts: string[]): Promise<boolean> {
  (globalThis as { gc?: () => void }).gc?.();
  const snapshot = v8.getHeapSnapshot();
  const needle = parts.join("") + " q3?"; // נבנה רק אחרי הצילום — אחרת היינו מוצאים את עצמנו
  let tail = "", found = false;
  for await (const chunk of snapshot) { const s = tail + String(chunk); if (s.includes(needle)) found = true; tail = s.slice(-needle.length); }
  return found;
}
async function deletion() {
  v8.setFlagsFromString("--expose-gc");
  (globalThis as { gc?: unknown }).gc = (await import("node:vm")).runInNewContext("gc");
  const id = String(Date.now() % 1e6);
  const mark = ["ZQ", id, "XK"]; // לא מחרוזת שלמה בקוד, כדי שהבדיקה לא תמצא את עצמה
  const manager = new RoomManager({ send() {} }, { trivia: createTrivia });
  const realNow = Date.now;
  const logs: string[] = []; const con = { ...console };
  (() => {
    const room = manager.createRoom("GONE");
    room.join("H", "מארח", "🔵"); room.join("A", "אבי", "🟢");
    const wire = JSON.stringify({ t: "pack_save", draft: draftOf(10, mark.join("")) });
    for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
    room.onMessage("H", JSON.parse(wire)); room.onMessage("H", { ...JSON.parse(wire), done: true });
    room.onMessage("H", { t: "select_game", gameId: "trivia", config: pack }); room.onMessage("H", { t: "start_game" });
    Object.assign(console, con);
  })();
  await sleep(50);
  check("בזמן שהחדר פתוח השאלות בזיכרון (הבדיקה באמת רואה אותן)", await inHeap(mark));
  manager.get("GONE")!.disconnect("A"); manager.get("GONE")!.disconnect("H");
  manager.cleanup();
  try { Date.now = () => realNow() + 21 * 60_000; manager.cleanup(); } finally { Date.now = realNow; }
  check("אחרי 20 דקות ריק החדר נסגר", !manager.get("GONE"));
  await sleep(50);
  check("ואז אין מהשאלות זכר בזיכרון השרת", !(await inHeap(mark)));
  check("ושום דבר מהן לא נכתב ללוג", !logs.join().includes(mark.join("")));
}

console.log("\n— משחק, פרטיות ומחיקה —");
await deletion(); // לבד: צילום הזיכרון עוצר את השעון
const [a, b] = await Promise.all([game(), game(), plain(), leaver()]);
check("התשובה הנכונה לא תמיד באותו מקום", new Set([...a, ...b]).size > 1);

console.log(failed ? `\n${failed} נכשלו` : "\nהכול עבר");
process.exit(failed ? 1 : 0);
