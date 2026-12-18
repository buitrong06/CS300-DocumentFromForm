// @vitest-environment jsdom

import { act, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { click, createTestView, typeText } from "../../workspaces/__tests__/dom";
import { PresetComposer } from "../components/PresetComposer";
import { compositionForSave, starterComposition, validateComposition } from "../composerModel";
import type { PresetDocumentType, PresetTemplateComposition } from "../formGeneration";

const documentType: PresetDocumentType = {
  key: "ke_hoach",
  name: "Kế hoạch",
  ten_loai: "KẾ HOẠCH",
  abbr: "KH",
  kind: "ke_hoach",
  outline: [],
  fields: [],
  org_constants: [],
  noi_nhan_defaults: [],
  supports_no_parent_agency: false,
  default_heading_style: "muc_la_ma",
  default_body_sections: [
    {
      id: "muc_dich",
      title: "Mục đích",
      items: [
        {
          kind: "field",
          key: "muc_dich",
          label: "Mục đích",
          field_type: "long_text",
          required: true,
          prefix: "",
          drop_if_empty: false,
          currency: null,
          instruction: "",
          options: [],
          min_length: null,
          max_length: null,
        },
      ],
    },
    {
      id: "kinh_phi",
      title: "Kinh phí",
      items: [
        {
          kind: "field",
          key: "kinh_phi",
          label: "Kinh phí",
          field_type: "money",
          required: false,
          prefix: "",
          drop_if_empty: true,
          currency: "VND",
          instruction: "",
          options: [],
          min_length: null,
          max_length: null,
        },
      ],
    },
  ],
};

function fieldLabels(composition: PresetTemplateComposition): string[] {
  return composition.body_sections.flatMap((section) =>
    section.items.filter((item) => item.kind === "field").map((item) => item.label),
  );
}

function ComposerHarness() {
  const [composition, setComposition] = useState(() => starterComposition(documentType));
  return (
    <PresetComposer
      documentType={documentType}
      orgConstants={{}}
      noParentAgency={false}
      composition={composition}
      disabled={false}
      formatRules={[{ role: "can_cu", label: "Căn cứ", description: "cuối mỗi dòng ;" }]}
      onOrgChange={() => undefined}
      onNoParentAgencyChange={() => undefined}
      onCompositionChange={setComposition}
    />
  );
}

describe("PresetComposer", () => {
  const view = createTestView();

  it("starts with one field in each starter section", async () => {
    const composition = starterComposition(documentType);
    expect(composition.body_sections).toHaveLength(2);
    expect(composition.body_sections.every((section) => section.items.length === 1)).toBe(true);
    expect(fieldLabels(composition)).toEqual(["Mục đích", "Kinh phí"]);

    await view.render(<ComposerHarness />);
    expect(view.container.querySelectorAll("article")).toHaveLength(2);
    expect(view.container.textContent).not.toContain("Đánh dấu vị trí thủ công");
    expect(view.container.textContent).toContain("Căn cứ");
  });

  it("adds, removes, and reorders sections and items", async () => {
    await view.render(<ComposerHarness />);

    await click(view.button("+ Thêm mục"));
    expect(view.container.querySelectorAll("article")).toHaveLength(3);
    const added = view.container.querySelectorAll("article")[2];
    expect(added?.querySelectorAll("input[aria-label='Nhãn trường']")).toHaveLength(1);

    await click(view.element<HTMLButtonElement>("button[aria-label='Xóa mục 3']"));
    expect(view.container.querySelectorAll("article")).toHaveLength(2);

    const firstTitle = view.element<HTMLInputElement>("input[aria-label='Tiêu đề mục 1']");
    expect(firstTitle.value).toBe("Mục đích");
    await click(view.element<HTMLButtonElement>("button[aria-label='Đưa mục 1 xuống']"));
    expect(view.element<HTMLInputElement>("input[aria-label='Tiêu đề mục 1']").value).toBe("Kinh phí");
    expect(view.element<HTMLInputElement>("input[aria-label='Tiêu đề mục 2']").value).toBe("Mục đích");

    await click(view.button("+ Thêm trường con"));
    expect(view.container.querySelectorAll("article")[0]?.querySelectorAll("input[aria-label='Nhãn trường']")).toHaveLength(2);
    await click(view.button("+ Thêm đoạn cố định"));
    expect(view.container.querySelector("textarea[aria-label='Đoạn cố định']")).not.toBeNull();

    const dirty = starterComposition(documentType);
    dirty.body_sections[0]?.items.push({ kind: "fixed", text: "   " });
    dirty.ho_ten_fixed = "  ";
    const saved = compositionForSave(dirty);
    expect(saved.ho_ten_fixed).toBeNull();
    expect(saved.body_sections[0]?.items).toHaveLength(1);
  });

  it("edits choice options and hides header/footer sections on phu_luc", async () => {
    const appendixType: PresetDocumentType = {
      ...documentType,
      key: "phu_luc",
      kind: "phu_luc",
      name: "Phụ lục",
      ten_loai: "PHỤ LỤC",
    };

    function AppendixHarness() {
      const [composition, setComposition] = useState(() => starterComposition(appendixType));
      return (
        <PresetComposer
          documentType={appendixType}
          orgConstants={{}}
          noParentAgency={false}
          composition={composition}
          disabled={false}
          formatRules={[]}
          onOrgChange={() => undefined}
          onNoParentAgencyChange={() => undefined}
          onCompositionChange={setComposition}
        />
      );
    }

    await view.render(<AppendixHarness />);
    expect(view.container.textContent).not.toContain("Thông tin cơ quan và người ký");
    expect(view.container.textContent).not.toContain("Thành phần mở đầu và chân trang");
    expect(view.container.textContent).toContain("Cấu trúc phần nội dung");

    const typeSelect = view.container.querySelectorAll<HTMLSelectElement>(
      "select[aria-label='Kiểu dữ liệu']",
    )[0]!;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(typeSelect, "choice");
      typeSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const optionsArea = view.element<HTMLTextAreaElement>("textarea[aria-label='Các lựa chọn']");
    expect(optionsArea).not.toBeNull();

    const invalid = starterComposition(appendixType);
    const firstItem = invalid.body_sections[0]?.items[0];
    if (firstItem?.kind === "field") {
      firstItem.field_type = "choice";
      firstItem.options = ["  "];
    }
    expect(validateComposition(invalid)).toContain("cần ít nhất 1 phương án");

    await typeText(optionsArea, "Đạt\n  \nKhông đạt\n");
    if (firstItem?.kind === "field") {
      firstItem.options = ["Đạt", "  ", "Không đạt", ""];
    }
    expect(validateComposition(invalid)).toBeNull();
    const cleaned = compositionForSave(invalid).body_sections[0]?.items[0];
    expect(cleaned?.kind === "field" ? cleaned.options : []).toEqual(["Đạt", "Không đạt"]);
  });

  it("lets authors change or clear the currency on money fields", async () => {
    const onChangeSpy = vi.fn<(next: ReturnType<typeof starterComposition>) => void>();

    function CurrencyHarness() {
      const [composition, setComposition] = useState(() => starterComposition(documentType));
      return (
        <PresetComposer
          documentType={documentType}
          orgConstants={{ issuing_org: "TRƯỜNG X", signer_title: "HIỆU TRƯỞNG" }}
          noParentAgency={false}
          composition={composition}
          disabled={false}
          formatRules={[]}
          onOrgChange={() => undefined}
          onNoParentAgencyChange={() => undefined}
          onCompositionChange={(next) => {
            onChangeSpy(next);
            setComposition(next);
          }}
        />
      );
    }

    await view.render(<CurrencyHarness />);
    const currencySelect = view.element<HTMLSelectElement>("select[aria-label='Đơn vị tiền']");
    expect(currencySelect.value).toBe("VND");

    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(currencySelect, "USD");
      currencySelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const usdItem = onChangeSpy.mock.lastCall?.[0].body_sections[1]?.items[0];
    expect(usdItem?.kind === "field" ? usdItem.currency : undefined).toBe("USD");

    await act(async () => {
      setter?.call(currencySelect, "");
      currencySelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const clearedItem = onChangeSpy.mock.lastCall?.[0].body_sections[1]?.items[0];
    expect(clearedItem?.kind === "field" ? clearedItem.currency : undefined).toBeNull();
  });
});
