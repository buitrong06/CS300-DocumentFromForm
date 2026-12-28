import type { ApplyContribution } from "./types";
import type { JsonValue } from "../../shared/api/contracts";

type RichNode = { type?: unknown; text?: unknown; content?: unknown; attrs?: unknown };

function nodeText(node: RichNode): string {
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return (node.content as RichNode[]).map(nodeText).join("");
}

function richTextToPlain(parsed: RichNode): string | null {
  if (parsed.type !== "doc" || !Array.isArray(parsed.content)) return null;
  const lines: string[] = [];
  for (const block of parsed.content as RichNode[]) {
    if (block.type === "bulletList" || block.type === "orderedList") {
      const ordered = block.type === "orderedList";
      const rawStart = (block.attrs as { start?: unknown } | undefined)?.start;
      const start = ordered && typeof rawStart === "number" && Number.isInteger(rawStart) && rawStart >= 1 ? rawStart : 1;
      const items = Array.isArray(block.content) ? (block.content as RichNode[]) : [];
      items.forEach((item, index) => {
        lines.push(`${ordered ? `${start + index}.` : "•"} ${nodeText(item)}`);
      });
    } else {
      lines.push(nodeText(block));
    }
  }
  return lines.join("\n");
}

/** What a reader sees for a stored value: rich-text JSON is flattened to plain text. */
export function displayValue(value: JsonValue | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") return JSON.stringify(value);
  if (value.trimStart().startsWith("{")) {
    try {
      const plain = richTextToPlain(JSON.parse(value) as RichNode);
      if (plain !== null) return plain;
    } catch {
      // Not rich-text JSON: show it as typed.
    }
  }
  return value;
}

/** Starting text for combine/rewrite: the chosen sources' visible text, one per line. */
export function combinedDraftText(
  contributions: ApplyContribution[],
  selectedSubmissionIds: number[],
): string {
  return contributions
    .filter((item) => selectedSubmissionIds.includes(item.submission_id))
    .map((item) => displayValue(item.value))
    .join("\n");
}
