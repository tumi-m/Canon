/**
 * Runtimes are typed by hand ("6m", "1hr 47m", "2hr"), so parsing them is a
 * boundary that has to cope with whatever a person wrote. Everything here is
 * pure and unit-tested.
 */

/** The most anything may take, in minutes. Every episode of the longest series there is comes to less. */
export const LONGEST = 500 * 60;

const N = String.raw`(\d+(?:[.,]\d+)?)(?![\d.,])\s*`;
const AND = String.raw`\s*(?:,|and|&)?\s*`;
/** "1hr 47m", "1 hour and 47 minutes", "47 min", "3m 20s". after an hour, minutes go without saying: "1h47" */
const WRITTEN = new RegExp(
  String.raw`^(?:${N}(?:hours?|hrs?|h)\.?(?:${AND}${N}(?:minutes?|mins?|m)?\.?)?|${N}(?:minutes?|mins?|m)\.?)?(?:${AND}${N}(?:seconds?|secs?|s)\.?)?$`,
  "i",
);
/** 1:47:00. with two numbers there is no telling a film from a song, so those are asked about */
const CLOCK = /^(\d+):([0-5]\d):([0-5]\d)$/;

/**
 * Minutes in a written runtime. Returns 0 when it cannot be read, all of it:
 * half of what somebody wrote is a length they did not say.
 */
export function toMinutes(runtime: string): number {
  const written = runtime.trim();
  // nobody writes a length this long. the database takes twenty characters at most, but a draft on this device may have any number
  if (written.length > 40) return 0;
  const clock = CLOCK.exec(written);
  const [, hours, past, alone, seconds] = WRITTEN.exec(written) ?? [];
  const number = (text: string | undefined) => Number(text?.replace(",", ".") ?? 0);
  const minutes = clock
    ? number(clock[1]) * 60 + number(clock[2]) + number(clock[3]) / 60
    : number(hours) * 60 + number(past ?? alone) + number(seconds) / 60;
  return minutes > 0 && minutes <= LONGEST ? Math.max(1, Math.round(minutes)) : 0;
}

/** "8h 12m" · "47m" · "3h". The inverse shape of what people type. */
export function formatMinutes(total: number): string {
  const safe = Math.max(0, Math.round(total));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  if (!hours) return `${minutes}m`;
  if (!minutes) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function totalMinutes(runtimes: readonly string[]): number {
  return runtimes.reduce((sum, runtime) => sum + toMinutes(runtime), 0);
}

const WORDS = "none one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
/** Small numbers in words, the way a sentence wants them; past twenty, figures. */
export const inWords = (n: number): string => WORDS[n] ?? String(n);

/** "21h 5m", or "21h 5m, and two nobody timed": a total never quietly leaves out what it could not count. */
export function sayTotal(minutes: number, untimed = 0): string {
  if (!untimed) return formatMinutes(minutes);
  if (!minutes) return untimed === 1 ? "nobody has timed it" : "nobody has timed these";
  return `${formatMinutes(minutes)}, and ${inWords(untimed)} nobody timed`;
}

const SEVEN = 19 * 60;
const DAY = 24 * 60;

/**
 * What a total comes to, in evenings: "put it on at seven tonight and it ends
 * at 7.47 tomorrow morning." Null for a total of nothing.
 */
export function sayLife(minutes: number, untimed = 0): string | null {
  if (minutes <= 0) return null;
  const end = SEVEN + Math.round(minutes);
  const days = Math.floor(end / DAY);
  const at = end % DAY;
  const hour = Math.floor(at / 60) % 12 || 12;
  const clock =
    at === 0 ? "midnight" : at === DAY / 2 ? "noon" : at % 60 ? `${hour}.${String(at % 60).padStart(2, "0")}` : inWords(hour);
  const named = at === 0 || at === DAY / 2;
  const part = at < 12 * 60 ? "in the morning" : at < 17 * 60 ? "in the afternoon" : at < 21 * 60 ? "in the evening" : "at night";

  let when: string;
  if (days === 0 || (days === 1 && at === 0)) when = `at ${clock}`;
  else if (days === 1 && at < 5 * 60) when = `at ${clock} in the morning`;
  else if (days === 1) when = `at ${clock} tomorrow${named ? "" : ` ${part.replace(/^(in the|at) /, "")}`}`;
  else when = `${inWords(days)} days from now, at ${clock}${named ? "" : ` ${part}`}`;
  return `put it on at seven tonight and it ends ${when}${untimed ? ", at the earliest" : ""}.`;
}
