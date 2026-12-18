// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FieldEditor } from "../components/FieldEditor";
import { manualField } from "../reviewEditing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("FieldEditor", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("defaults currency to VND when switching a Field to money", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onChange = vi.fn();
    const field = manualField("f1", "Kinh phí", {
      block_id: "p1",
      start: 0,
      end: 3,
      path: "p1",
      excerpt: "...",
    });

    act(() => {
      root.render(
        <FieldEditor
          field={field}
          blocks={[]}
          otherFields={[]}
          disabled={false}
          onChange={onChange}
          onRemoveBinding={vi.fn()}
          onMergeInto={vi.fn()}
          onDelete={vi.fn()}
        />,
      );
    });

    const typeSelect = container.querySelector("select");
    expect(typeSelect).not.toBeNull();
    act(() => {
      if (typeSelect) {
        typeSelect.value = "money";
        typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "money",
        rules: expect.objectContaining({ currency: "VND" }),
      }),
    );

    act(() => {
      root.unmount();
    });
  });
});
