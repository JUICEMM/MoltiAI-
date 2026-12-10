// Asia/Taipei calendar helpers. Taiwan has no daylight saving time, so UTC+8 is exact.

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

export function taipeiDay(now: Date): string {
  return new Date(now.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

export function taipeiMonthStart(now: Date): string {
  return `${taipeiDay(now).slice(0, 7)}-01`;
}
