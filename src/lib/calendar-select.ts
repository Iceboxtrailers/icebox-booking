import { addDays } from "@/lib/dates";
import { MAX_RENTAL_NIGHTS } from "@/lib/public-availability";

// The choice of a period on the public calendar, as plain functions so the rules can be tested: a pickup date,
// then a return date. A night is "free" when a trailer of the model is free that night (see nightlyFree); a period
// is choosable when every night from the pickup up to the day before the return is free. The return day itself
// does not need a free night: a trailer can come back one morning and leave again the same day.

export type CalendarData = {
  today: string;
  // First date described by `free`, and one character per night from there: "1" free, "0" not.
  from: string;
  free: string;
};

export type Selection = { pickup: string | null; ret: string | null };

export const EMPTY_SELECTION: Selection = { pickup: null, ret: null };

export function isNightFree(data: CalendarData, date: string): boolean {
  if (date < data.today || date < data.from) return false;
  const index = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${data.from}T00:00:00Z`)) / 86_400_000);
  return data.free[index] === "1";
}

function nightsBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// Can `ret` be the return date of a rental starting on `pickup`?
export function canReturnOn(data: CalendarData, pickup: string, ret: string): boolean {
  const count = nightsBetween(pickup, ret);
  if (count < 1 || count > MAX_RENTAL_NIGHTS) return false;
  for (let i = 0; i < count; i++) if (!isNightFree(data, addDays(pickup, i))) return false;
  return true;
}

export type PickResult = { selection: Selection; hint: string | null };

// What a click on a day does.
export function pick(data: CalendarData, selection: Selection, date: string): PickResult {
  const startOver = (): PickResult =>
    isNightFree(data, date)
      ? { selection: { pickup: date, ret: null }, hint: null }
      : { selection, hint: date < data.today ? "Cette date est passée." : "Cette date n'est pas disponible pour ce modèle." };

  if (!selection.pickup || selection.ret) return startOver();
  if (date === selection.pickup) return { selection: EMPTY_SELECTION, hint: null };
  if (date < selection.pickup) return startOver();
  if (canReturnOn(data, selection.pickup, date)) return { selection: { pickup: selection.pickup, ret: date }, hint: null };
  const count = nightsBetween(selection.pickup, date);
  return {
    selection,
    hint:
      count > MAX_RENTAL_NIGHTS
        ? `Une location ne peut pas dépasser ${MAX_RENTAL_NIGHTS} jours.`
        : "Cette période comprend des journées indisponibles. Choisissez une date de retour plus tôt.",
  };
}

export type DayState =
  | "past"
  | "unavailable"
  | "available"
  | "pickup"
  | "return"
  | "range"
  // Not free for a night, but a valid return day for the pickup chosen.
  | "return-only"
  // Free, but too far past a booked day to end the rental there.
  | "unreachable";

export function dayState(data: CalendarData, selection: Selection, date: string): DayState {
  if (date < data.today) return "past";
  if (selection.pickup === date) return "pickup";
  if (selection.ret === date) return "return";
  if (selection.pickup && selection.ret && date > selection.pickup && date < selection.ret) return "range";
  const free = isNightFree(data, date);
  if (selection.pickup && !selection.ret && date > selection.pickup) {
    if (canReturnOn(data, selection.pickup, date)) return free ? "available" : "return-only";
    return free ? "unreachable" : "unavailable";
  }
  return free ? "available" : "unavailable";
}

// The weeks of a month, Monday first: each week is seven cells, a date or null before the 1st and after the end.
export function monthWeeks(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array(offset).fill(null);
  for (let day = 1; day <= length; day++) cells.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

// The month `delta` months after (year, month).
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}
