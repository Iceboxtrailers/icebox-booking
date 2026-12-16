// Working days in Québec ("jours ouvrables"): Monday to Friday, without the statutory holidays. Article 7 of the
// contract gives the client this kind of delay (the inspection result within 2 working days; 2 working days to answer a
// claim on the deposit before it is charged). Pure: "YYYY-MM-DD" strings, tested on its own.
import { addDays, quebecDay } from "@/lib/dates";

// Easter Sunday (Gregorian calendar, anonymous algorithm).
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 = Sunday
const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// The nth Monday of a month (n = 1 for the first).
function nthMonday(year: number, month: number, n: number): string {
  let day = iso(year, month, 1);
  while (weekday(day) !== 1) day = addDays(day, 1);
  return addDays(day, 7 * (n - 1));
}

// A holiday that falls on a Sunday moves to the Monday (Fête nationale, Fête du Canada).
const sundayToMonday = (day: string) => (weekday(day) === 0 ? addDays(day, 1) : day);

// The statutory holidays of Québec in a year. Good Friday and Easter Monday are both left out of the working days:
// employers give one or the other, and the client gets the longer delay.
export function quebecHolidays(year: number): string[] {
  const easterDay = easter(year);
  let patriotes = iso(year, 5, 24);
  while (weekday(patriotes) !== 1) patriotes = addDays(patriotes, -1);
  return [
    iso(year, 1, 1),
    addDays(easterDay, -2),
    addDays(easterDay, 1),
    patriotes,
    sundayToMonday(iso(year, 6, 24)),
    sundayToMonday(iso(year, 7, 1)),
    nthMonday(year, 9, 1),
    nthMonday(year, 10, 2),
    iso(year, 12, 25),
  ].sort();
}

export function isWorkingDay(day: string): boolean {
  const dow = weekday(day);
  if (dow === 0 || dow === 6) return false;
  return !quebecHolidays(Number(day.slice(0, 4))).includes(day);
}

// The day `count` working days after `day` ("2 jours ouvrables" after a Friday is the Tuesday).
export function addWorkingDays(day: string, count: number): string {
  let current = day;
  let left = count;
  while (left > 0) {
    current = addDays(current, 1);
    if (isWorkingDay(current)) left -= 1;
  }
  return current;
}

// The last moment of a Québec day (23:59:59, whatever the season), as a Date.
export function endOfQuebecDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  for (const offset of [4, 5]) {
    const candidate = new Date(Date.UTC(year, month - 1, date, 23 + offset, 59, 59));
    if (quebecDay(candidate) === day) {
      const hour = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", hour: "2-digit", hourCycle: "h23" }).format(candidate);
      if (Number(hour) === 23) return candidate;
    }
  }
  return new Date(Date.UTC(year, month - 1, date, 23 + 5, 59, 59));
}

// The end of the delay of `count` working days that starts at `from` (now, by default).
export function workingDaysDeadline(count: number, from: Date = new Date()): Date {
  return endOfQuebecDay(addWorkingDays(quebecDay(from), count));
}
