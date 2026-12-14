export const WORKBOOK_FUNCTIONS = ["SUM", "AVERAGE", "MIN", "MAX"] as const;

export type WorkbookProposal =
  | { action: "formula"; function: string; target: string; start: string; end: string }
  | { action: "column"; heading: string }
  | { action: "sheet"; heading: string };

export function extractWorkbookProposal(text: string): WorkbookProposal | null {
  const blocks = [...text.matchAll(/^\s*```marketstudio-workbook[ \t]*\r?\n([\s\S]*?)^\s*```[ \t]*$/gm)];
  if (blocks.length !== 1 || blocks[0][1].length > 1024) return null;
  try {
    const data = JSON.parse(blocks[0][1]);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    if (data.action === "formula" && Object.keys(data).length === 5 &&
        WORKBOOK_FUNCTIONS.some((name) => name === data.function) &&
        [data.target, data.start, data.end].every((address) => typeof address === "string" && /^[A-Z]{1,2}[1-9][0-9]{0,2}$/.test(address))) {
      return { action: "formula", function: data.function, target: data.target, start: data.start, end: data.end };
    }
    if ((data.action === "column" || data.action === "sheet") && Object.keys(data).length === 2 &&
        typeof data.heading === "string" && data.heading.trim() && data.heading.length <= 80 && !/[\r\n\x00]/.test(data.heading)) {
      return { action: data.action, heading: data.heading.trim() };
    }
  } catch { /* Assistant output is untrusted and can be malformed. */ }
  return null;
}
