/**
 * מדידת משחקים — מתי משחק התחיל, נגמר או נעצר. לוגיקה טהורה (בלי React ובלי GA), כדי שאפשר יהיה לבדוק אותה.
 *
 * הכלל: לכל התחלה יש לכל היותר סגירה אחת. עד 27.12.2026 כ-24% מההתחלות לא נסגרו באף אירוע, כי:
 *  1. במתחזה ודומיו הסיום נספר רק כשהמארח חזר ללובי. מי שסגר את הטלפון אחרי החשיפה לא נספר.
 *     עכשיו כל סבב הוא משחק: התחלה בחלוקה, סיום בחשיפה (roundsStarted / gameRounds מהשרת).
 *  2. רענון באמצע משחק ספר את אותו משחק פעם שנייה. עכשיו הריצה (gameRun) נזכרת במכשיר.
 *  3. שחקן שיצא באמצע שלח רק room_left. עכשיו גם game_aborted עם end=left.
 *
 * מה שעדיין לא נספר: טלפון שפשוט נסגר באמצע ולא חזר. אין רגע שבו אפשר לדעת את זה בוודאות.
 *
 * לכל אירוע של המארח נשלח גם אירוע עם שם המשחק (g_<id>_start / _end / _abort), כי מסד הנתונים שומר
 * רק שמות אירועים, בלי פרמטרים. מהמארח בלבד = פעם אחת לחדר ולא פעם לכל טלפון.
 */
import type { RoomSnapshot } from "../../../shared/protocol";

type Params = Record<string, string | number | boolean>;
export type GameKind = "start" | "end" | "abort";
const BASE: Record<GameKind, string> = { start: "game_started", end: "game_ended", abort: "game_aborted" };

/** שם האירוע לפי משחק. GA מגביל שם אירוע ל-40 תווים */
export function gameEventName(gameId: string, kind: GameKind): string {
  return `g_${gameId.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 30)}_${kind}`;
}

interface Run {
  code: string;
  run: number;        // room.gameRun — מזהה הריצה מהשרת
  gameId: string;
  at: number;         // מתי יחידת המדידה הנוכחית (משחק או סבב) התחילה
  players: number;
  inGame: boolean;
  open: boolean;      // נספרה התחלה שעוד לא נסגרה
  starts: number;     // סבבים שהתחילו, כפי שכבר נספרו
  rounds: number;     // סבבים שהושלמו, כפי שכבר נספרו
  counted: boolean;   // room_completed / מונה המשחקים של המכשיר — פעם אחת לכל משחק, לא לכל סבב
}

export interface GameTrackDeps {
  fire(event: string, params: Params): void;
  /** המכשיר סיים משחק (מונה המשחקים של המכשיר) */
  finished(): void;
  now?: () => number;
  load?: () => string | null;
  save?: (v: string | null) => void;
}

export function createGameTracker(code: string, deps: GameTrackDeps) {
  const now = deps.now ?? (() => Date.now());
  let run: Run | null = null;
  let resumed = false;
  let lastPhase: string | undefined;
  let lastGame: string | undefined;

  function resume() {
    if (resumed) return;
    resumed = true;
    try {
      const r = JSON.parse(deps.load?.() || "null") as Run | null;
      if (r && r.code === code && typeof r.run === "number") run = r;
    } catch { /* אחסון חסום או ערך ישן */ }
  }
  function keep(r: Run | null) { run = r; deps.save?.(r ? JSON.stringify(r) : null); }

  function emit(kind: GameKind, gameId: string, role: string, params: Params) {
    deps.fire(BASE[kind], params);
    if (role === "host") deps.fire(gameEventName(gameId, kind), params);
  }
  const secs = (r: Run) => Math.round((now() - r.at) / 1000);

  function complete(r: Run, role: string, params: Params) {
    if (r.counted) return;
    r.counted = true;
    if (r.inGame) deps.finished();
    if (role === "host") deps.fire("room_completed", params); // אירוע-חדר יחיד: ה-Key Event ל-Google Ads
  }

  function update(room: RoomSnapshot, me: string) {
    resume();
    const role = me === room.hostId ? "host" : "guest";
    const gameNo = room.ceremony?.gamesPlayed ?? 0;
    const here = () => room.gamePids?.length ?? room.players.filter((p) => p.connected).length;

    if (room.phase === "game" && room.gameId) {
      const id = room.gameRun ?? 0;
      const rounds = room.gameRounds ?? 0;
      const starts = room.roundsStarted ?? 0;
      if (!run || run.run !== id || run.gameId !== room.gameId) {
        const inGame = !room.gamePids || room.gamePids.includes(me);
        const r: Run = { code, run: id, gameId: room.gameId, at: now(), players: here(), inGame, open: inGame, starts, rounds, counted: false };
        if (inGame) emit("start", room.gameId, role, { game_id: room.gameId, role, players: r.players, game_no: gameNo + 1 });
        keep(r);
      } else if (starts > 0 && (rounds > run.rounds || starts > run.starts)) {
        const r = run;
        if (rounds > r.rounds) {
          r.rounds = rounds;
          const params = { game_id: r.gameId, role, players: r.players, duration_s: secs(r), game_no: gameNo + 1, result: "played", end: "reveal", rounds };
          if (r.inGame && r.open) emit("end", r.gameId, role, params);
          r.open = false;
          complete(r, role, params);
        }
        if (starts > r.starts) {
          r.starts = starts;
          // סבב חדש אחרי חשיפה = משחק חדש. "חדש" בלי חשיפה = אותה התחלה, עוד לא נסגרה.
          if (!r.open && starts > rounds) {
            r.at = now(); r.players = here(); r.open = r.inGame;
            if (r.inGame) emit("start", r.gameId, role, { game_id: r.gameId, role, players: r.players, game_no: gameNo + 1, round: starts });
          }
        }
        keep(r);
      }
    } else if (run) {
      const r = run;
      // רק אם זו באמת הריצה שספרנו: טלפון שפספס את הסוף וחזר אחרי משחק אחר לא יודע מה קרה לה
      if (r.run === (room.gameRun ?? 0)) {
        const base = { game_id: r.gameId, role, players: r.players, duration_s: secs(r) };
        if (room.phase === "ceremony" && room.ceremony) {
          const c = room.ceremony;
          const won = c.winnerIds?.includes(me) || c.winnerId === me;
          const params = { ...base, game_no: c.gamesPlayed ?? gameNo, result: won ? "won" : c.loserId === me ? "lost" : "played" };
          if (r.inGame && r.open) emit("end", r.gameId, role, params);
          complete(r, role, params);
        } else if (r.open) {
          const rounds = room.gameRounds ?? 0;
          if (rounds > 0 && !room.roundsStarted) {
            // משחק בתורות שהמארח סגר אחרי תור שלם לפחות = סיום, לא נטישה
            const params = { ...base, game_no: gameNo + 1, result: "played", end: "host_return", rounds };
            emit("end", r.gameId, role, params);
            complete(r, role, params);
          } else emit("abort", r.gameId, role, base);
        }
      }
      keep(null);
    }

    if (room.phase === "lobby") {
      const justBack = lastPhase === "game" || lastPhase === "ceremony";
      if (!justBack && role === "host" && room.gameId && room.gameId !== lastGame) {
        deps.fire("game_selected", { game_id: room.gameId, players: room.players.filter((p) => p.connected).length });
      }
      lastGame = room.gameId;
    }
    lastPhase = room.phase;
  }

  /** השחקן יצא מהחדר באמצע משחק */
  function left(role: string) {
    if (!run) return;
    if (run.open) emit("abort", run.gameId, role, { game_id: run.gameId, role, players: run.players, duration_s: secs(run), end: "left" });
    keep(null);
  }

  return { update, left };
}
