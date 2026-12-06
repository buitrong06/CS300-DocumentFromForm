import { useDemoMode } from "../../figma-app/demoMode";
import { InboxPageMock } from "./InboxPage.mock";

/** Owner: TV5 (GET /api/me/notifications in-app Inbox feed). */
export function InboxPage() {
  if (useDemoMode()) return <InboxPageMock />;

  return (
    <section aria-label="Thông báo">
      <h2>Thông báo</h2>
      <p>Placeholder cho TV5 — danh sách thông báo trong ứng dụng (`/api/me/notifications`).</p>
    </section>
  );
}
