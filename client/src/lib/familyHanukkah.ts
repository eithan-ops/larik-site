/** "חנוכה עם המשפחה": 1.12 00:00 to the end of 13.12, Israel time, Hebrew only (components/FamilyHanukkah.tsx). */
export const FAMILY_HANUKKAH_START = Date.parse("2026-12-01T00:00:00+02:00");
export const FAMILY_HANUKKAH_END = Date.parse("2026-12-14T00:00:00+02:00");

export function familyHanukkahOn(now: number, lang: string): boolean {
  return lang === "he" && now >= FAMILY_HANUKKAH_START && now < FAMILY_HANUKKAH_END;
}
