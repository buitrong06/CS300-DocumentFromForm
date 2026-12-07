import type { CommentMentionInput, CommentMentionView } from "../../shared/api/contracts";
import type { MentionOption } from "./api";

function shiftMentions(mentions: CommentMentionInput[], start: number, end: number, added: number) {
  return mentions.flatMap((mention) => {
    if (mention.offset + mention.length <= start) return [mention];
    if (mention.offset >= end) return [{ ...mention, offset: mention.offset + added - (end - start) }];
    return [];
  });
}

export function mentionsAfterEdit(before: string, after: string, mentions: CommentMentionInput[]) {
  const previous = Array.from(before);
  const next = Array.from(after);
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
  let end = previous.length;
  let nextEnd = next.length;
  while (end > start && nextEnd > start && previous[end - 1] === next[nextEnd - 1]) {
    end--;
    nextEnd--;
  }
  return shiftMentions(mentions, start, end, nextEnd - start);
}

export function insertMention(
  body: string, selectionStart: number, selectionEnd: number, mentions: CommentMentionInput[],
  option: MentionOption,
) {
  // Textarea selection indices use UTF-16. Comment spans use Unicode code points.
  const before = body.slice(0, selectionStart);
  const after = body.slice(selectionEnd);
  const prefix = before && !/\s$/u.test(before) ? " " : "";
  const label = `@${option.label}`;
  const text = `${prefix}${label} `;
  const start = Array.from(before).length;
  const end = Array.from(body.slice(0, selectionEnd)).length;
  return {
    body: `${before}${text}${after}`,
    caret: before.length + text.length,
    mentions: [
      ...shiftMentions(mentions, start, end, Array.from(text).length),
      { offset: start + prefix.length, length: Array.from(label).length, type: option.type, id: option.id },
    ].sort((a, b) => a.offset - b.offset),
  };
}

export function commentSegments(body: string, mentions: CommentMentionView[]) {
  const points = Array.from(body);
  const segments: { text: string; mention?: CommentMentionView }[] = [];
  let end = 0;
  for (const mention of [...mentions].sort((a, b) => a.offset - b.offset)) {
    const next = mention.offset + mention.length;
    if (mention.offset < end || mention.length <= 0 || next > points.length) continue;
    segments.push({ text: points.slice(end, mention.offset).join("") });
    segments.push({ text: points.slice(mention.offset, next).join(""), mention });
    end = next;
  }
  segments.push({ text: points.slice(end).join("") });
  return segments;
}
