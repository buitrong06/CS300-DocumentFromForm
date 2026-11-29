/**
 * Number and money Fields use a text input: <input type="number"> reports "" for text it
 * cannot parse while still showing it, which silently emptied the saved value.
 */

/**
 * Whether the filler may have this text in the box. Both separators are kept as typed:
 * dropping one would silently turn "1,5" into "15".
 */
export function acceptsNumberTyping(next: string): boolean {
  return /^[\d.,-]*$/.test(next);
}

/** The API refuses to save the whole Draft while a number Field holds a non-number. */
export function numberInputError(value: string): string | null {
  if (value === "" || /^-?(\d+(\.\d*)?|\.\d+)$/.test(value)) return null;
  return "Chỉ nhập số, ví dụ 1500000 hoặc 12.5. Không dùng dấu phân cách hàng nghìn.";
}
