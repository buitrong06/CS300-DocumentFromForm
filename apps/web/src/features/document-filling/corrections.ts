import type {
  CorrectionSuggestion,
  DraftFieldType,
  TrackedSuggestionItem,
} from "./types";

interface TiptapTextNode {
  type: "text";
  text: string;
  marks?: Array<{ type: string }>;
}

interface TiptapParagraphNode {
  type: "paragraph";
  content?: TiptapTextNode[];
}

interface TiptapListItemNode {
  type: "listItem";
  content?: TiptapParagraphNode[];
}

interface TiptapListNode {
  type: "bulletList" | "orderedList";
  attrs?: Record<string, unknown>;
  content?: TiptapListItemNode[];
}

interface TiptapDocNode {
  type: "doc";
  content?: Array<TiptapParagraphNode | TiptapListNode>;
}

function parseTiptapDoc(value: string): TiptapDocNode | null {
  const trimmed = value.trimStart();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { type?: unknown }).type === "doc" &&
      Array.isArray((parsed as { content?: unknown }).content)
    ) {
      return parsed as TiptapDocNode;
    }
  } catch {
    return null;
  }
  return null;
}

function collectParagraphs(doc: TiptapDocNode): TiptapParagraphNode[] {
  const paragraphs: TiptapParagraphNode[] = [];
  for (const block of doc.content ?? []) {
    if (block.type === "paragraph") {
      paragraphs.push(block);
    } else if (block.type === "bulletList" || block.type === "orderedList") {
      for (const item of block.content ?? []) {
        if (item.type === "listItem" && item.content?.[0]?.type === "paragraph") {
          paragraphs.push(item.content[0]);
        }
      }
    }
  }
  return paragraphs;
}

/**
 * Mirrors backend `rich_text.extract_editable_text` so character offsets match 1:1
 * for both plain strings and Tiptap JSON documents.
 */
export function extractEditableText(fieldType: DraftFieldType, value: string): string {
  if (fieldType !== "long_text") return value;
  const doc = parseTiptapDoc(value);
  if (!doc) return value;
  return collectParagraphs(doc)
    .map((paragraph) =>
      (paragraph.content ?? [])
        .filter((node): node is TiptapTextNode => node.type === "text" && typeof node.text === "string")
        .map((node) => node.text)
        .join(""),
    )
    .join("\n");
}

/** Length as the server counts it: one per character, where JavaScript counts an emoji as two. */
function characterCount(text: string): number {
  return Array.from(text).length;
}

/** Turn a server character offset into a JavaScript string index. */
function toStringIndex(text: string, offset: number): number {
  return Array.from(text).slice(0, offset).join("").length;
}

/**
 * Apply one tracked-change suggestion character-by-character.
 * Returns `null` if the live text at `[start_offset, end_offset)` no longer matches `original_text`.
 */
export function applySuggestionToValue(
  fieldType: DraftFieldType,
  currentValue: string,
  suggestion: Pick<
    CorrectionSuggestion,
    "start_offset" | "end_offset" | "original_text" | "suggested_text"
  >,
): string | null {
  const { start_offset, end_offset, original_text: original, suggested_text: replacement } =
    suggestion;
  if (start_offset < 0 || end_offset <= start_offset) return null;

  const editable = extractEditableText(fieldType, currentValue);
  if (end_offset > characterCount(editable)) return null;
  const start = toStringIndex(editable, start_offset);
  const end = toStringIndex(editable, end_offset);
  if (editable.slice(start, end) !== original) return null;

  if (fieldType !== "long_text") {
    return currentValue.slice(0, start) + replacement + currentValue.slice(end);
  }

  const parsed = parseTiptapDoc(currentValue);
  if (!parsed) {
    return currentValue.slice(0, start) + replacement + currentValue.slice(end);
  }

  // Clone safely before mutating nodes.
  const cloned = JSON.parse(JSON.stringify(parsed)) as TiptapDocNode;
  const paragraphs = collectParagraphs(cloned);

  let cursor = 0;
  let inserted = false;

  for (let pIndex = 0; pIndex < paragraphs.length; pIndex += 1) {
    if (pIndex > 0) {
      // Account for the "\n" separator between paragraphs.
      if (cursor >= start && cursor < end) {
        // Cross-paragraph spans are unsupported for Tiptap JSON splicing.
        return null;
      }
      cursor += 1;
    }

    const paragraph = paragraphs[pIndex];
    const nodes = paragraph.content ?? [];
    const nextNodes: TiptapTextNode[] = [];

    for (const node of nodes) {
      const text = node.text ?? "";
      const nodeStart = cursor;
      const nodeEnd = cursor + text.length;
      cursor = nodeEnd;

      if (nodeEnd <= start || nodeStart >= end) {
        nextNodes.push(node);
        continue;
      }

      const localStart = Math.max(0, start - nodeStart);
      const localEnd = Math.min(text.length, end - nodeStart);
      const before = text.slice(0, localStart);
      const after = text.slice(localEnd);
      const middle = inserted ? "" : replacement;
      inserted = true;
      const nextText = before + middle + after;
      if (nextText.length > 0) {
        nextNodes.push({ ...node, text: nextText });
      }
    }

    if (nextNodes.length > 0) {
      paragraph.content = nextNodes;
    } else {
      delete paragraph.content;
    }
  }

  if (!inserted) return null;
  return JSON.stringify(cloned);
}

export function toTrackedSuggestionItems(
  suggestions: CorrectionSuggestion[],
): TrackedSuggestionItem[] {
  return suggestions.map((item) => ({ ...item, status: "pending" }));
}

function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Mark the accepted suggestion as `"accepted"`, shift subsequent pending offsets in the
 * same field by the change in character count, and mark overlapping
 * pending suggestions in the same field as `"stale"`.
 */
export function rebaseFieldSuggestions(
  items: TrackedSuggestionItem[],
  acceptedId: string,
): TrackedSuggestionItem[] {
  const accepted = items.find((item) => item.id === acceptedId);
  if (!accepted) return items;
  const delta = characterCount(accepted.suggested_text) - characterCount(accepted.original_text);

  return items.map((item) => {
    if (item.id === acceptedId) {
      return { ...item, status: "accepted" };
    }
    if (item.field_key !== accepted.field_key || item.status !== "pending") {
      return item;
    }
    if (
      spansOverlap(item.start_offset, item.end_offset, accepted.start_offset, accepted.end_offset)
    ) {
      return { ...item, status: "stale" };
    }
    if (item.start_offset >= accepted.end_offset) {
      return {
        ...item,
        start_offset: item.start_offset + delta,
        end_offset: item.end_offset + delta,
      };
    }
    return item;
  });
}

export function markFieldSuggestionsStale(
  items: TrackedSuggestionItem[],
  fieldKey: string,
): TrackedSuggestionItem[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.field_key === fieldKey && item.status === "pending") {
      changed = true;
      return { ...item, status: "stale" as const };
    }
    return item;
  });
  return changed ? next : items;
}
