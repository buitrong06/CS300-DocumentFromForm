// @vitest-environment jsdom

import { useState } from "react";
import { describe, expect, it } from "vitest";

import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import { DateTimeConfirmField } from "../DateTimeConfirmField";

const view = createTestView();

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <DateTimeConfirmField
      id="task-due-input"
      label="Hạn hoàn thành (tùy chọn)"
      value={value}
      onChange={setValue}
    />
  );
}

describe("DateTimeConfirmField", () => {
  it("keeps the chosen due date uncommitted until Xác nhận is clicked", async () => {
    await view.render(<Harness />);

    await click(view.element(".tsk-datetime-trigger"));
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(view.button("Xác nhận")).toBeTruthy();

    await typeText(view.element<HTMLInputElement>("#task-due-input-date"), "2027-01-09");
    await typeText(view.element<HTMLInputElement>("#task-due-input-time"), "21:19");

    expect(view.element<HTMLInputElement>("#task-due-input").value).toBe("");

    await click(view.button("Xác nhận"));
    expect(view.element<HTMLInputElement>("#task-due-input").value).toBe("2027-01-09T21:19");
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("discards the draft when Hủy is clicked", async () => {
    await view.render(<Harness initial="2027-01-09T21:19" />);

    await click(view.element(".tsk-datetime-trigger"));
    await typeText(view.element<HTMLInputElement>("#task-due-input-date"), "2027-01-10");
    await click(view.button("Hủy"));

    expect(view.element<HTMLInputElement>("#task-due-input").value).toBe("2027-01-09T21:19");
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
  });
});
