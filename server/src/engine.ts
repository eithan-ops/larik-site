/**
 * LARIK Games — מנוע החדרים (עצמאי מטרנספורט: עובד עם node-ws היום, PartyKit מחר)
 *
 * עקרון התזמון: לשרת יש שעון אחד (now()). כל אירוע שדורש בו-זמניות
 * נשלח כ-cue עם זמן-שרת עתידי; הלקוחות, שמסונכרנים ±20ms, מבצעים יחד.
 */
import type {
  ClientMsg, ServerMsg, RoomSnapshot, PlayerInfo, GameServerMsg, GameClientMsg, CeremonyInfo,
  PlayerFacts, LText,
} from "../../shared/protocol";
import { CATALOG, HIDDEN_GAME_IDS } from "../../shared/protocol";

/** משחק מוסתר חסום לבחירה — חוץ מבבדיקות, שממשיכות לכסות את הקוד שלו (LARIK_ALLOW_HIDDEN=1) */
const isBlocked = (gameId: string) => HIDDEN_GAME_IDS.has(gameId) && process.env.LARIK_ALLOW_HIDDEN !== "1";
import { mergeFacts, computeAwards } from "./awards";
import { Groups } from "./groups";
import { decodeSeen } from "../../shared/bitset";
import { PACK_CAT, cleanDraft, packProblem, playable, type PackDraft, type PackItem } from "../../shared/pack";
import type { GroupSummary } from "../../shared/protocol";

export interface Transport {
  send(playerId: string, msg: ServerMsg): void;
}

export interface GameEndResult {
  /** כותרת הטקס — עדיף {k, p} (הלקוח מתרגם); מחרוזת עברית = משחק שעוד לא הועבר */
  title: LText;
  winnerId?: string;
  /** תיקו: כל המנצחים — כולם מקבלים +3 בלוח הערב */
  winnerIds?: string[];
  loserId?: string;
  scores?: Record<string, number>;
  /**
   * נקודות ללוח הערב לפי המשחק (במקום הכלל 3 למנצח / 1 לכולם / 0 לליצן) — מי שלא ברשימה לא מקבל כלום
   * ולא מופיע בלוח (ספורט פודים: המאמן והפודים-בלבד אינם מתחרים).
   */
  points?: Record<string, number>;
  /** false = סיום שלא נספר כמשחק (הכרזת אלוף הערב) — לא מקדם את מונה המשחקים */
  countsAsGame?: boolean;
  /**
   * עובדות ייעודיות למנוע התארים — אופציונלי לגמרי.
   * המשחק מדווח מה קרה ("זמן התגובה הכי טוב היה 410ms"), לא מה זה אומר.
   * העובדות הבסיסיות (ניצחונות, ליצן, נקודות) נצברות אוטומטית ולא צריך לדווח אותן.
   */
  facts?: Record<string, PlayerFacts>;
  /** חפיסה אישית: השם של בעל/ת השמחה, לטקסט השיתוף */
  about?: string;
  /** ריצה של האתגר היומי — הניקוד מגיע מכאן, מהשרת, ולכן אינו ניתן לזיוף */
  daily?: { seed: string; wave: number };
}

export interface GameCtx {
  players(): PlayerInfo[];
  connectedPlayers(): PlayerInfo[];
  /** משתתפי המשחק הרץ (מי שהיה מחובר בהתחלה) — מצטרפים מאוחרים אינם כאן */
  participants(): PlayerInfo[];
  now(): number;
  sendTo(pid: string, d: GameServerMsg): void;
  broadcast(d: GameServerMsg): void;
  /** משדר cue לביצוע בו-זמני בעוד delayMs; מחזיר את זמן-השרת שנקבע */
  cue(delayMs: number, d: GameServerMsg, only?: string[]): number;
  timer(ms: number, fn: () => void): NodeJS.Timeout;
  end(result: GameEndResult): void;
  /**
   * דיווח עובדות תוך כדי משחק — למשחקים שלא נגמרים ב-end() (כמו המתחזה,
   * שרץ בסיבובים עד שהמארח יוצא). בלי זה הם לא היו מזינים תארים בכלל.
   */
  reportFacts(facts: Record<string, PlayerFacts>): void;
  /**
   * סבב שלם הושלם — למשחקים שרצים בסבבים עד שהמארח חוזר ללובי (המתחזה ודומיו).
   * משמש למדידה בלבד: חזרה ללובי אחרי סבב שלם נספרת כסיום ולא כנטישה.
   */
  roundDone(): void;
  /**
   * סבב חדש התחיל — רק למשחקים שכל סבב שלהם הוא משחק שלם בעיני השחקנים (המתחזה ודומיו).
   * משמש למדידה בלבד: כל סבב נספר כהתחלה וסיום משלו, בלי לחכות שהמארח יחזור ללובי.
   */
  roundStart(): void;
  /**
   * רישום ריצה יומית ברגע שהיא נגמרה, בלי לחכות לסיום המשחק.
   * קיים כי בסולו אין מי שילחץ "סיימנו": שחקן שמת וסוגר את הלשונית היה
   * מאבד את הריצה, כלומר דווקא ההתנהגות הרגילה של שחקן מזדמן לא נספרה.
   */
  reportDaily(d: { seed: string; wave: number; scores?: Record<string, number> }): void;
  /** איחוד השאלות שכל משתתפי המשחק כבר ראו — כדי שלא נשאל אותן שוב */
  seenUnion(): Set<number>;
  /** שפת החדר — שפת המארח (ברירת מחדל he); קובעת חפיסות, זוגות מילים וטריוויה */
  lang: string;
  config: unknown;
  /** החפיסה האישית של החדר, אם המארח סיים לכתוב אחת. `by` = מי שכתב */
  pack?: { name: string; items: PackItem[]; by: string };
  /** זיכרון של החדר שחי בין משחקים (טורניר הערב של ספורט-פודים, צבעי ספורטאים) — נמחק עם החדר */
  memo: Record<string, unknown>;
}

export interface GameInstance {
  /** מותר להצטרף באמצע (מופע וכד') — מצטרף חדש נכנס מיד כמשתתף דרך onRejoin */
  allowMidJoin?: boolean;
  onStart(): void;
  onMessage(pid: string, d: GameClientMsg): void;
  /** permanent=true רק בעזיבה מרצון; ניתוק רגעי (reload) מגיע עם false — לא להעניש */
  onLeave?(pid: string, permanent?: boolean): void;
  /** שחקן מהמשחק חזר אחרי reload/ניתוק — לשלוח לו מחדש את המצב שהוא צריך כדי להמשיך */
  onRejoin?(pid: string): void;
  /** הכתר עבר לשחקן אחר באמצע המשחק — למשחקים שמחזיקים תפקיד קבוע למארח (המאמן בספורט פודים) */
  onHostChange?(pid: string): void;
  dispose(): void;
}

export type GameFactory = (ctx: GameCtx) => GameInstance;

/** ווי אנליטיקה — אופציונלי לגמרי (הבדיקות לא מעבירות אותו) */
export interface StatHooks {
  playerJoined?: () => void;
  gameStarted?: (gameId: string) => void;
  /** משחק נגמר בטקס (end) או שהמארח החזיר ללובי באמצע (abort) */
  gameOutcome?: (gameId: string, ev: "end" | "abort") => void;
  /** ריצה יומית הסתיימה — מי ששומע את זה רושם אותה בטבלה */
  dailyRun?: (r: { seed: string; wave: number; players: { name: string; emoji: string; score: number }[] }) => void;
}

const CUE_LEAD_MS = 350; // מרווח ביטחון מינימלי כדי שה-cue יגיע לכולם לפני זמן הביצוע

export class Room {
  code: string;
  private players = new Map<string, PlayerInfo>();
  private phase: RoomSnapshot["phase"] = "lobby";
  private hostId = "";
  private hostGrace?: NodeJS.Timeout; // מארח שהתנתק זמנית (נעילת מסך/מעבר לרקע) — לא מעבירים מיד
  private gameId?: string;
  private gameConfig: unknown;
  private game?: GameInstance;
  private ceremony?: CeremonyInfo;
  private eveningScores: Record<string, number> = {};
  private eveningFacts: Record<string, PlayerFacts> = {}; // הזיכרון של הערב — מזין את התארים
  groupId?: string;                    // החבורה שהחדר משויך אליה
  private groupSummary?: GroupSummary;  // התקציר האחרון — מוצג בלובי ובטקס
  private groupApplied = 0;             // כמה משחקים כבר נזקפו לעונה (מונע ספירה כפולה)
  private groupPointsApplied: Record<string, number> = {}; // כמה נקודות כבר נזקפו לכל שחקן
  private groups?: Groups;
  private winStreak: Record<string, number> = {};         // רצף ניצחונות רץ (לא נשמר בעובדות)
  private wonGameIds: Record<string, Set<string>> = {};   // באילו משחקים שונים ניצח
  private gamesPlayed = 0;
  private memo: Record<string, unknown> = {};   // זיכרון בין משחקים (GameCtx.memo)
  private timers = new Set<NodeJS.Timeout>();
  private gamePids: string[] = []; // משתתפי המשחק הרץ — ננעל ברגע ההתחלה
  private gameRounds = 0; // סבבים שהושלמו במשחק האחרון — מתאפס רק בהתחלת משחק חדש
  private roundsStarted = 0; // סבבים שהתחילו (ctx.roundStart) — מתאפס יחד עם gameRounds
  private gameRun = 0;       // זמן-שרת של התחלת המשחק האחרון — מזהה הריצה בצד הלקוח
  private runToken = 0;          // עולה בכל התחלת משחק — "עוד פעם" הוא ריצה חדשה
  private dailySent = "";        // איזו ריצה יומית כבר נרשמה, כדי לא לספור פעמיים
  private gotIt = new Set<string>(); // מי אישר "הבנתי" על המשחק שנבחר
  /** חפיסה אישית: חיה רק כאן, בזיכרון. לא בתמונת החדר, לא בלוג, לא במסד — ונמחקת ב-close() */
  private packDraft?: { draft: PackDraft; by: string };
  private pack?: { name: string; items: PackItem[]; by: string };
  private closed = false;
  private soloDaily = false;   // חדר אתגר יומי — מתחיל לבד עם השחקן הראשון
  private seen = new Map<string, Set<number>>(); // מה כל מכשיר כבר ראה (לא משודר — זה גדול ופרטי)
  private langs = new Map<string, string>();      // שפת הטלפון של כל שחקן — שפת המארח היא שפת החדר

  private transport: Transport;
  private gameFactories: Record<string, GameFactory>;
  private clock: () => number;
  private hooks: StatHooks;

  constructor(
    code: string,
    transport: Transport,
    gameFactories: Record<string, GameFactory>,
    clock: () => number = () => Date.now(),
    hooks: StatHooks = {},
    groups?: Groups
  ) {
    this.code = code;
    this.transport = transport;
    this.gameFactories = gameFactories;
    this.clock = clock;
    this.hooks = hooks;
    this.groups = groups;
  }

  /**
   * חדר של האתגר היומי: המשחק והקונפיג נבחרים מראש, והוא מתחיל מעצמו
   * ברגע שהשחקן היחיד נכנס. כל הלוגיקה כאן ולא בלקוח, כדי שהאתגר היומי
   * לא יהיה תלוי בכך שמישהו יזכור ללחוץ על הכפתורים הנכונים.
   */
  armSoloDaily(gameId: string, config: unknown) {
    this.gameId = gameId;
    this.gameConfig = config;
    this.soloDaily = true;
  }

  /** שיוך החדר לחבורה קיימת — נקרא מיצירת החדר (`/api/create-room?g=...`) */
  async attachGroup(id: string) {
    if (!this.groups) return;
    const g = await this.groups.get(id);
    if (!g) return;
    this.groupId = g.id;
    this.groupSummary = this.groups.summarize(g);
    this.broadcastRoom();
  }

  now() { return this.clock(); }

  /* ---------- חיבור שחקנים ---------- */

  /** שפת החדר: שפת המארח; אם אין — השפה הנפוצה בין המחוברים; אחרת עברית */
  roomLang(): string {
    const host = this.langs.get(this.hostId);
    if (host) return host;
    const count = new Map<string, number>();
    for (const [pid, l] of this.langs) if (this.players.get(pid)?.connected) count.set(l, (count.get(l) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "he";
  }

  join(pid: string, name: string, emoji: string, gpid?: string, seen?: string, lang?: string): void {
    if (seen) this.seen.set(pid, decodeSeen(seen));
    if (lang) this.langs.set(pid, lang);
    const existing = this.players.get(pid);
    if (existing) {
      existing.connected = true;
      existing.name = name || existing.name;
      if (gpid) existing.gpid = gpid;
      // המפעיל חזר תוך זמן החסד — מבטלים את העברת התפקיד ומשחזרים אותו כמפעיל
      if (pid === this.hostId) { clearTimeout(this.hostGrace); this.hostGrace = undefined; existing.isHost = true; }
      // חוזר באמצע משחק שהוא חלק ממנו — המשחק ישדר לו מחדש את המצב
      if (this.phase === "game" && this.gamePids.includes(pid)) {
        this.ensureHost(pid);
        this.transport.send(pid, { t: "welcome", playerId: pid, room: this.snapshot() });
        this.sendPackDraft(pid);
        this.broadcastRoom();
        this.game?.onRejoin?.(pid);
        return;
      }
    } else {
      const isFirst = this.players.size === 0;
      this.players.set(pid, {
        id: pid, gpid, name: name.slice(0, 16) || "🙂", emoji: emoji || "🙂", // הלקוח תמיד שולח שם (app.player בשפה שלו) — זו רשת ביטחון בלבד
        armed: false, connected: true, isHost: isFirst,
      });
      if (isFirst) this.hostId = pid;
      this.hooks.playerJoined?.();
    }
    this.ensureHost(pid);
    // מצטרף חדש באמצע משחק שמתיר זאת (מופע) — נכנס מיד כמשתתף
    if (this.phase === "game" && this.game?.allowMidJoin && !this.gamePids.includes(pid)) {
      this.gamePids.push(pid);
      this.transport.send(pid, { t: "welcome", playerId: pid, room: this.snapshot() });
      this.broadcastRoom();
      this.game.onRejoin?.(pid);
      return;
    }
    this.transport.send(pid, { t: "welcome", playerId: pid, room: this.snapshot() });
    this.sendPackDraft(pid);
    this.broadcastRoom();
    // אתגר יומי: מתחילים מיד, בלי לובי ובלי מסך בחירה
    if (this.soloDaily && this.phase === "lobby" && this.gameId) {
      this.soloDaily = false;
      setTimeout(() => this.onMessage(pid, { t: "start_game" }), 400);
    }
  }

  /**
   * חדר בלי מארח = אף אחד לא יכול להתחיל, לחשוף או לסיים.
   * קורה כשהמארח עוזב מרצונו בזמן שכל השאר עם מסך נעול: אין למי להעביר את הכתר,
   * וכשהם חוזרים הוא עדיין רשום על מי שכבר לא בחדר. הראשון שחוזר מקבל אותו.
   */
  private ensureHost(pid: string) {
    if (this.players.has(this.hostId)) return;
    const p = this.players.get(pid);
    if (!p) return;
    this.hostId = pid; p.isHost = true;
    this.game?.onHostChange?.(pid);
  }

  disconnect(pid: string) {
    const p = this.players.get(pid);
    if (!p || this.closed) return;
    p.connected = false;
    this.game?.onLeave?.(pid, false);
    // מארח שהתנתק — לא מעבירים מיד! נעילת מסך / מעבר להודעות = ניתוק זמני,
    // וה-auto-reconnect מחזיר אותו כמפעיל. מעבירים את התפקיד רק אם באמת נעלם 60ש'.
    // (אחרת: המפעיל עובר לרגע להודעות, וטלפון של הקהל "יורש" את הקונסולה — הבאג.)
    if (pid === this.hostId) {
      clearTimeout(this.hostGrace);
      this.hostGrace = setTimeout(() => {
        this.hostGrace = undefined;
        const cur = this.players.get(this.hostId);
        if (cur?.connected) return; // המפעיל חזר בינתיים — לא נוגעים
        const next = [...this.players.values()].find((x) => x.connected);
        if (next) { if (cur) cur.isHost = false; this.hostId = next.id; next.isHost = true; this.game?.onHostChange?.(next.id); this.broadcastRoom(); }
        // אף אחד לא מחובר כרגע (נפילת רשת באולם, כולם עם מסך נעול) — לא מוותרים
        // על הכתר: בודקים שוב, אחרת החדר נשאר בלי מארח וכפתורי הסיום נעולים לנצח.
        else if ([...this.players.values()].length) this.disconnect(this.hostId);
      }, 60_000);
    }
    this.broadcastRoom();
  }

  /** הטיוטה חוזרת רק למי שכתב אותה, ורק כל עוד הוא המארח */
  private sendPackDraft(pid: string) {
    if (this.packDraft?.by === pid && pid === this.hostId) this.transport.send(pid, { t: "pack", draft: this.packDraft.draft });
  }

  /**
   * החדר נסגר — משחררים באמת את מה שהיה בו. בלי זה הטיימר של hostGrace, שמתחדש כל עוד
   * אין אף מחובר, היה מחזיק את החדר (ואת השאלות האישיות) בזיכרון עד שהשרת עולה מחדש.
   */
  close() {
    this.closed = true;
    clearTimeout(this.hostGrace);
    this.hostGrace = undefined;
    this.teardownGame();
    this.pack = undefined;
    this.packDraft = undefined;
  }

  get isEmpty() { return ![...this.players.values()].some((p) => p.connected); }

  /** האם המזהה מוכר לחדר (שחקן שהיה כאן ואולי מנותק כרגע) */
  hasPlayer(pid: string) { return this.players.has(pid); }

  /**
   * שחקן מנותק שהמכשיר שלו (gpid — מזהה יציב ב-localStorage) כבר בחדר.
   * המצב שזה פותר: הטאב נסגר/נהרג ברקע או שנפתח מחדש מהקישור בוואטסאפ → אין לו את ה-pid
   * הישן, והוא היה נכנס כשחקן חדש — ובאמצע משחק כצופה שלא יכול לחזור לשחק.
   * רק שחקן *מנותק* — כדי ששני טאבים פתוחים באותו טלפון לא "יגנבו" זה את זה.
   */
  findDisconnectedByGpid(gpid: string): string | undefined {
    if (!gpid) return undefined;
    for (const p of this.players.values()) if (p.gpid === gpid && !p.connected) return p.id;
    return undefined;
  }

  /** החדר נולד מחדש אחרי שהשרת עלה מחדש — הראשון שחוזר עם "הייתי המארח" מקבל את הכתר */
  claimHostIfRevived(pid: string) {
    if (!this.revived || this.revivedHostClaimed) return;
    const p = this.players.get(pid);
    if (!p) return;
    this.revivedHostClaimed = true;
    if (p.isHost) return;
    const cur = this.players.get(this.hostId);
    if (cur) cur.isHost = false;
    this.hostId = pid; p.isHost = true;
    this.broadcastRoom();
  }
  /** true רק בחדר שנוצר מחדש אחרי ריסטרט ועוד לא הוכרע בו מי המארח */
  revived = false;
  private revivedHostClaimed = false;

  /* ---------- הודעות ---------- */

  onMessage(pid: string, msg: ClientMsg) {
    const p = this.players.get(pid);
    switch (msg.t) {
      case "ping":
        // מענה מיידי — קריטי לדיוק הסנכרון; בלי שום עיבוד באמצע
        this.transport.send(pid, { t: "pong", t0: msg.t0, ts: this.now() });
        return;
      case "arm":
        if (p) { p.armed = true; this.broadcastRoom(); }
        return;
      case "select_game": {
        if (pid !== this.hostId || this.phase === "game") return;
        // משחק שהוסתר מהמדף לא נבחר גם מקישור ישן או מלקוח שלא התעדכן
        if (isBlocked(msg.gameId)) { this.transport.send(pid, { t: "error", msg: { k: "err.no_game" } }); return; }
        const changed = this.gameId !== msg.gameId;
        this.gameId = msg.gameId;
        this.gameConfig = msg.config;
        if (changed) this.gotIt.clear(); // משחק חדש = כולם קוראים הסבר מחדש
        this.broadcastRoom();
        return;
      }
      case "save_group": {
        // הרגע הנכון היחיד לבקש את זה הוא בסוף ערב מוצלח, כשכולם עוד צוחקים
        if (pid !== this.hostId || !this.groups || this.groupId) return;
        const members = [...this.players.values()].map((x) => ({
          pid: this.stablePid(x), name: x.name, emoji: x.emoji,
        }));
        this.groups.create(msg.name, members).then((g) => {
          this.groupId = g.id;
          this.groupApplied = 0;
          // הערב שכבר שוחק נזקף לחבורה מיד — אחרת הוא היה הולך לאיבוד
          return this.syncGroup();
        }).catch(() => { /* אחסון נפל — הערב ממשיך בלי עונה */ });
        return;
      }
      case "rename_group": {
        if (pid !== this.hostId || !this.groups || !this.groupId) return;
        this.groups.rename(this.groupId, msg.name)
          .then((g) => { if (g) { this.groupSummary = this.groups!.summarize(g); this.broadcastRoom(); } })
          .catch(() => { /* לא קריטי */ });
        return;
      }
      case "pack_save": {
        if (pid !== this.hostId || this.phase === "game") return;
        const draft = cleanDraft(msg.draft);
        // הטיוטה נשמרת כמו שהמארח רואה אותה (תבנית שלא נגעו בה = ריק); done מגיע עם הנוסח הסופי
        if (!msg.done) { this.packDraft = { draft, by: pid }; return; }
        if (packProblem(draft)) return;
        this.pack = { name: draft.name.trim(), items: playable(draft), by: pid };
        this.broadcastRoom();
        return;
      }
      case "pack_clear":
        if (pid !== this.hostId || this.phase === "game") return;
        this.pack = undefined;
        this.packDraft = undefined;
        this.broadcastRoom();
        return;
      case "got_it":
        if (this.phase !== "lobby" || !this.gameId) return;
        this.gotIt.add(pid);
        this.broadcastRoom();
        return;
      case "start_game": {
        if (pid !== this.hostId || this.phase === "game" || !this.gameId) return;
        if (isBlocked(this.gameId)) { this.transport.send(pid, { t: "error", msg: { k: "err.no_game" } }); return; }
        // החפיסה נמחקה (או שהשרת עלה מחדש) אבל הבחירה נשארה — לא מתחילים בשקט משחק אחר
        if (this.gameId === "trivia" && (this.gameConfig as { cat?: string } | undefined)?.cat === PACK_CAT && !this.pack) {
          this.transport.send(pid, { t: "error", msg: { k: "err.no_pack" } });
          return;
        }
        const factory = this.gameFactories[this.gameId];
        if (!factory) { this.transport.send(pid, { t: "error", msg: { k: "err.no_game" } }); return; }
        // אכיפת מינימום שחקנים גם בשרת — לא סומכים רק על הלקוח
        const meta = CATALOG.find((g) => g.id === this.gameId);
        const connected = [...this.players.values()].filter((x) => x.connected);
        // מצב סולו עוקף את מינימום השחקנים — האתגר היומי הוא שחקן אחד בהגדרה
        const solo = (this.gameConfig as { solo?: boolean } | undefined)?.solo === true;
        if (meta && !solo && connected.length < meta.minPlayers) {
          this.transport.send(pid, { t: "error", msg: { k: "err.need_players", p: { n: meta.minPlayers } } });
          return;
        }
        this.phase = "game";
        this.ceremony = undefined;
        this.gamePids = connected.map((x) => x.id);
        this.gameRounds = 0;
        this.roundsStarted = 0;
        this.gameRun = Math.max(this.now(), this.gameRun + 1);
        this.runToken++;
        this.game = factory(this.makeCtx());
        this.hooks.gameStarted?.(this.gameId);
        this.broadcastRoom();
        this.game.onStart();
        return;
      }
      case "back_to_lobby":
        if (pid !== this.hostId) return;
        // אחרי סבב שלם לפחות זו חזרה מסודרת ולא נטישה — אותו כלל כמו בלקוח (gameTrack.ts).
        // בלי זה המתחזה, שאין לו סוף מובנה, נספר כאן תמיד כננטש.
        if (this.phase === "game" && this.game && this.gameId) this.hooks.gameOutcome?.(this.gameId, this.gameRounds > 0 ? "end" : "abort");
        this.teardownGame();
        this.phase = "lobby";
        this.broadcastRoom();
        return;
      case "leave": {
        // עזיבה מרצון — מוסרים לגמרי (בשונה מניתוק, שמשאיר "נרדם")
        const leaving = this.players.get(pid);
        if (!leaving) return;
        this.game?.onLeave?.(pid, true);
        this.players.delete(pid);
        // עזיבה מרצון = כוונה מפורשת, מעבירים מיד (בשונה מניתוק זמני)
        if (pid === this.hostId) {
          clearTimeout(this.hostGrace); this.hostGrace = undefined;
          const next = [...this.players.values()].find((x) => x.connected);
          if (next) { this.hostId = next.id; next.isHost = true; this.game?.onHostChange?.(next.id); }
        }
        this.gamePids = this.gamePids.filter((x) => x !== pid);
        this.broadcastRoom();
        return;
      }
      case "game":
        if (this.phase === "game" && this.game) this.game.onMessage(pid, msg.d);
        return;
    }
  }

  /* ---------- הקשר שניתן למשחק ---------- */

  private makeCtx(): GameCtx {
    const room = this;
    const run = this.runToken; // ctx של משחק ישן לא נוגע במונה של המשחק הבא
    return {
      // השידור הוא מה שמאפשר לטלפונים לספור את הסבב ברגע שהוא נגמר, גם אם אף אחד לא יחזור ללובי
      roundDone: () => { if (run !== this.runToken) return; this.gameRounds += 1; if (this.roundsStarted) this.broadcastRoom(); },
      roundStart: () => { if (run !== this.runToken) return; this.roundsStarted += 1; this.broadcastRoom(); },
      players: () => [...this.players.values()],
      connectedPlayers: () => [...this.players.values()].filter((p) => p.connected),
      participants: () => [...this.players.values()].filter((p) => this.gamePids.includes(p.id)),
      now: () => this.now(),
      sendTo: (pid, d) => this.transport.send(pid, { t: "game", d }),
      broadcast: (d) => this.broadcastGame(d),
      cue: (delayMs, d, only) => {
        const at = this.now() + Math.max(delayMs, CUE_LEAD_MS);
        const msg: ServerMsg = { t: "cue", at, d };
        const targets = only ?? [...this.players.keys()];
        for (const pid of targets) this.transport.send(pid, msg);
        return at;
      },
      timer: (ms, fn) => {
        const h = setTimeout(() => { this.timers.delete(h); fn(); }, ms);
        this.timers.add(h);
        return h;
      },
      end: (result) => this.endGame(result),
      get lang() { return room.roomLang(); },
      memo: this.memo,
      pack: this.pack,
      seenUnion: () => {
        const out = new Set<number>();
        const ids = this.gamePids.length ? this.gamePids : [...this.players.keys()];
        for (const pid of ids) for (const q of this.seen.get(pid) ?? []) out.add(q);
        return out;
      },
      reportFacts: (facts) => {
        for (const [pid, add] of Object.entries(facts)) {
          if (!this.players.has(pid)) continue;
          mergeFacts((this.eveningFacts[pid] ??= {}), add);
        }
      },
      reportDaily: (d) => this.sendDailyRun(d.seed, d.wave, d.scores),
      config: this.gameConfig,
    };
  }

  private endGame(result: GameEndResult) {
    const winners = result.winnerIds?.length ? result.winnerIds : result.winnerId ? [result.winnerId] : [];
    const endedGameId = this.gameId ?? "game";
    this.hooks.gameOutcome?.(endedGameId, "end");
    if (result.countsAsGame !== false) this.gamesPlayed += 1;
    // ניקוד ערב: כל מנצח (גם בתיקו) +3, כולם חוץ מהליצן +1 — אלא אם המשחק הביא נקודות משלו (ספורט פודים)
    for (const p of this.players.values()) {
      const base = this.eveningScores[p.id] ?? 0;
      if (result.points) { if (result.points[p.id] !== undefined) this.eveningScores[p.id] = base + result.points[p.id]; continue; }
      const gain = winners.includes(p.id) ? 3 : p.id === result.loserId ? 0 : 1;
      this.eveningScores[p.id] = base + gain;
    }
    this.collectFacts(result, winners, endedGameId);
    if (result.daily) this.sendDailyRun(result.daily.seed, result.daily.wave, result.scores);
    this.ceremony = {
      title: result.title,
      winnerId: winners[0],
      winnerIds: winners.length ? winners : undefined,
      loserId: result.loserId,
      scores: result.scores,
      eveningScores: { ...this.eveningScores },
      awards: computeAwards(this.eveningFacts),
      gamesPlayed: this.gamesPlayed,
      group: this.groupSummary,
      about: result.about,
    };
    this.teardownGame();
    this.phase = "ceremony";
    this.broadcastRoom();
    // העונה מתעדכנת אחרי השידור — כשהאחסון עונה, נשלח שידור נוסף עם הטבלה.
    // הטקס לא מחכה לאף מסד; אם הוא איטי או מת, פשוט אין טבלה.
    void this.syncGroup().catch(() => { /* best-effort במכוון */ });
  }

  /**
   * מזהה יציב לחבורה: מה שהמכשיר שמר, ובהיעדרו מזהה החדר.
   * הנפילה הזו מכוונת — עדיף חבר שנספר פעמיים מערב שלא נשמר בכלל.
   */
  private stablePid(p: PlayerInfo): string {
    return p.gpid || p.id;
  }

  /**
   * זוקף לעונה את המשחקים שעדיין לא נזקפו, ומרענן את התקציר.
   * נקרא אחרי כל טקס; `groupApplied` הוא מה שמונע ספירה כפולה של אותו ערב.
   */
  private async syncGroup(): Promise<void> {
    if (!this.groups || !this.groupId) return;
    // חבורה שנשמרה לפני שהמשחק הראשון נגמר עדיין רושמת את החברים,
    // אבל לא סופרת ערב — אחרת החבורה נולדת ב"ערב 1" בלי ששיחקו בו.
    const countsAsEvening = this.groupApplied === 0 && this.gamesPlayed > 0;
    const players = [...this.players.values()].map((p) => {
      const c = this.ceremony;
      const winners = c?.winnerIds ?? (c?.winnerId ? [c.winnerId] : []);
      return {
        pid: this.stablePid(p),
        name: p.name,
        emoji: p.emoji,
        points: (this.eveningScores[p.id] ?? 0) - (this.groupPointsApplied[p.id] ?? 0),
        won: winners.includes(p.id),
        clown: c?.loserId === p.id,
      };
    });
    const factsByStable: Record<string, PlayerFacts> = {};
    for (const p of this.players.values()) factsByStable[this.stablePid(p)] = this.eveningFacts[p.id] ?? {};

    const g = await this.groups.applyGame(this.groupId, players, factsByStable, countsAsEvening);
    if (!g) return;
    for (const p of this.players.values()) this.groupPointsApplied[p.id] = this.eveningScores[p.id] ?? 0;
    if (this.gamesPlayed > 0) this.groupApplied += 1;
    this.groupSummary = this.groups.summarize(g);
    if (this.ceremony) this.ceremony.group = this.groupSummary;
    this.broadcastRoom();
  }

  /**
   * צובר את עובדות הערב: קודם מה שנגזר אוטומטית מכל משחק (ניצחון/ליצן/נקודות/רצף),
   * ואז מה שהמשחק עצמו טרח לדווח. משחק שלא מדווח כלום עדיין מייצר תארים.
   */
  /**
   * מוסר ריצה יומית להוק שרושם אותה בטבלה.
   * שני מסלולים מגיעים לכאן — סוף ריצה (סולו) וסיום משחק (קבוצתי) — ולכן
   * הרישום מוגן מכפילות: ריצה נרשמת פעם אחת, גם אם המארח לחץ "סיימנו" אחריה.
   */
  private sendDailyRun(seed: string, wave: number, scores?: Record<string, number>) {
    const stamp = `${seed}|${this.runToken}`;
    if (this.dailySent === stamp) return;
    this.dailySent = stamp;
    const took = this.gamePids.length ? this.gamePids : [...this.players.keys()];
    this.hooks.dailyRun?.({
      seed,
      wave,
      players: took
        .map((pid) => this.players.get(pid))
        .filter((p): p is PlayerInfo => !!p)
        .map((p) => ({ name: p.name, emoji: p.emoji, score: scores?.[p.id] ?? 0 })),
    });
  }

  private collectFacts(result: GameEndResult, winners: string[], gameId: string) {
    // רק מי שבאמת השתתף במשחק שנגמר — מי שהצטרף באמצע לא מקבל עליו נתונים
    const took = this.gamePids.length ? this.gamePids : [...this.players.keys()];
    for (const pid of took) {
      const won = winners.includes(pid);
      this.winStreak[pid] = won ? (this.winStreak[pid] ?? 0) + 1 : 0;
      if (won) (this.wonGameIds[pid] ??= new Set()).add(gameId);
      const f = (this.eveningFacts[pid] ??= {});
      mergeFacts(f, { games: 1, wins: won ? 1 : 0, clown: pid === result.loserId ? 1 : 0 });
      f.bestStreak = Math.max(f.bestStreak ?? 0, this.winStreak[pid] ?? 0);
      f.wonGames = this.wonGameIds[pid]?.size ?? 0;
      f.points = this.eveningScores[pid] ?? 0;
    }
    for (const [pid, add] of Object.entries(result.facts ?? {})) {
      if (!this.players.has(pid)) continue;
      mergeFacts((this.eveningFacts[pid] ??= {}), add);
    }
  }

  private teardownGame() {
    for (const h of this.timers) clearTimeout(h);
    this.timers.clear();
    this.game?.dispose();
    this.game = undefined;
  }

  /* ---------- שידור ---------- */

  private broadcastGame(d: GameServerMsg) {
    for (const pid of this.players.keys()) this.transport.send(pid, { t: "game", d });
  }

  private broadcastRoom() {
    const msg: ServerMsg = { t: "room", room: this.snapshot() };
    for (const pid of this.players.keys()) this.transport.send(pid, msg);
  }

  snapshot(): RoomSnapshot {
    return {
      code: this.code,
      phase: this.phase,
      players: [...this.players.values()],
      hostId: this.hostId,
      gameId: this.gameId,
      gameConfig: this.gameConfig,
      ceremony: this.ceremony,
      gamePids: this.phase === "game" ? [...this.gamePids] : undefined,
      gotIt: this.phase === "lobby" && this.gameId ? [...this.gotIt] : undefined,
      group: this.groupSummary,
      gameRounds: this.gameRounds || undefined,
      pack: this.pack && { name: this.pack.name, count: this.pack.items.length, by: this.pack.by },
      roundsStarted: this.roundsStarted || undefined,
      gameRun: this.gameRun || undefined,
    };
  }
}

/* ---------- ניהול חדרים ---------- */

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // בלי I/O מבלבלים
const ROOM_EMPTY_TTL_MS = 20 * 60_000;
const CLOSED_MEMORY_MS = 12 * 3600_000; // כמו זיכרון הכיסא במכשיר — ערב אחד

export class RoomManager {
  rooms = new Map<string, Room>();
  private transport: Transport;
  private gameFactories: Record<string, GameFactory>;
  private hooks: StatHooks;

  private groups?: Groups;

  constructor(transport: Transport, gameFactories: Record<string, GameFactory>, hooks: StatHooks = {}, groups?: Groups) {
    this.transport = transport;
    this.gameFactories = gameFactories;
    this.hooks = hooks;
    this.groups = groups;
  }

  createRoom(fixedCode?: string): Room {
    let code = fixedCode ?? "";
    if (!code) {
      do {
        code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
      } while (this.rooms.has(code));
    }
    const room = new Room(code, this.transport, this.gameFactories, undefined, this.hooks, this.groups);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string) { return this.rooms.get(code.toUpperCase()); }

  /**
   * האם היה כאן חדר בקוד הזה ונסגר — להבדיל מקוד שמעולם לא היה (הקלדה שגויה).
   * בזיכרון בלבד וקודים בלבד, עד 12 שעות; אחרי עלייה מחדש של השרת לא יודעים, ואז זה "לא נמצא".
   */
  wasClosed(code: string): boolean {
    const at = this.closedAt.get(code.toUpperCase());
    return at !== undefined && Date.now() - at < CLOSED_MEMORY_MS;
  }
  private closedAt = new Map<string, number>();

  private emptySince = new Map<string, number>();
  cleanup() {
    // חסד של 5 דקות: חדר טרי שהמארח עוד לא הספיק להיכנס אליו, או חדר שכולם
    // התנתקו ממנו לרגע (נעילת טלפון), לא נמחק בטיק הראשון — רק אחרי 5 דקות ריקות.
    const now = Date.now();
    for (const [code, at] of this.closedAt) if (now - at >= CLOSED_MEMORY_MS) this.closedAt.delete(code);
    for (const [code, room] of this.rooms) {
      if (!room.isEmpty) { this.emptySince.delete(code); continue; }
      const since = this.emptySince.get(code);
      if (since === undefined) { this.emptySince.set(code, now); continue; }
      // 20 דקות (היה 5): ערב אמיתי כולל הפסקת אוכל שבה כל הטלפונים נעולים — החדר לא אמור למות בה
      if (now - since > ROOM_EMPTY_TTL_MS) { room.close(); this.rooms.delete(code); this.emptySince.delete(code); this.closedAt.set(code, now); }
    }
  }
}
