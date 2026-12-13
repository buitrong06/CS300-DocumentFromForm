/**
 * Avatar initial for a display name.
 *
 * Vietnamese names carry the given name last, so the avatar uses the last word
 * ("Nguyễn Hoàng Thuận Phát" → "P"); that matches the TeamScreen avatar style.
 * Falls back to the first character for single-word names and to "?" when empty.
 */
export function initialOf(displayName: string | null | undefined): string {
  const words = (displayName ?? "").trim().split(/\s+/).filter(Boolean);
  const word = words[words.length - 1] ?? "";
  const first = Array.from(word)[0];
  return first ? first.toUpperCase() : "?";
}
