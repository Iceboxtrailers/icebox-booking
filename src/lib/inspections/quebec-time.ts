// "16 décembre 2026 à 14 h 32", in Québec time whatever the clock zone of the phone or of the server.
export function quebecDateTime(date: Date): string {
  const day = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", day: "numeric", month: "long", year: "numeric" }).format(date);
  const time = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
    .format(date)
    .replace(/\s*h\s*/, " h ");
  return `${day} à ${time}`;
}
