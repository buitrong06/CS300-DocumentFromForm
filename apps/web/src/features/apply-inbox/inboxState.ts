/** Local-only Inbox bookkeeping for the TV5 demo (Owner: TV2 mock; the real feed is TV5's). */

export interface InboxItem {
  id: number;
  read: boolean;
}

export function markRead<T extends InboxItem>(items: T[], id: number): T[] {
  if (!items.some((item) => item.id === id)) return items;
  return items.map((item) => (item.id === id ? { ...item, read: true } : item));
}

export function markAllRead<T extends InboxItem>(items: T[]): T[] {
  return items.map((item) => (item.read ? item : { ...item, read: true }));
}

export function countUnread(items: readonly InboxItem[]): number {
  return items.filter((item) => !item.read).length;
}
