/** Escape spreadsheet formulas and quote a single RFC 4180 CSV field. */
export function csvField(value: unknown): string {
  let text = String(value ?? "");
  if (typeof value !== "number" && /^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
