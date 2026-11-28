/**
 * A date as YYYY-MM-DD from its day on this device. Not toISOString, which gives the UTC day and
 * would move a birthday back a day east of Greenwich.
 */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
