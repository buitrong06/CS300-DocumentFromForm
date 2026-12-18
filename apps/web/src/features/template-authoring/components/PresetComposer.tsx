import { blankField, DEFAULT_AUTHORITY_PREFIXES } from "../composerModel";
import { SignerAuthorityFields } from "./SignerAuthorityFields";
import "./composer.css";
import type {
  BlockToggleSpec,
  BodyFieldItem,
  BodyFixedItem,
  BodySectionSpec,
  ComposerFieldType,
  HeadingStyle,
  PresetDocumentType,
  PresetRuleView,
  PresetTemplateComposition,
  ToggleMode,
} from "../formGeneration";

const FIELD_TYPE_LABELS: Record<ComposerFieldType, string> = {
  long_text: "Văn bản dài",
  short_text: "Văn bản ngắn",
  money: "Số tiền",
  date: "Ngày",
  number: "Số",
  choice: "Lựa chọn",
};

const HEADING_LABELS: Record<Exclude<HeadingStyle, "default">, string> = {
  muc_la_ma: "Mục La Mã I, II…",
  dieu: "Điều 1, 2…",
  khoan: "Khoản 1, 2…",
  none: "Văn xuôi",
};

const TOGGLE_LABELS: Record<"can_cu" | "kinh_gui" | "tham_quyen_ban_hanh" | "theo_de_nghi", string> = {
  can_cu: "Căn cứ",
  kinh_gui: "Kính gửi",
  tham_quyen_ban_hanh: "Thẩm quyền ban hành",
  theo_de_nghi: "Theo đề nghị của",
};

const TOGGLE_MODES: Array<[ToggleMode, string]> = [
  ["default", "Theo loại văn bản"],
  ["absent", "Không có"],
  ["fixed", "Cố định"],
  ["optional_field", "Người điền, tùy chọn"],
  ["required_field", "Người điền, bắt buộc"],
];

function nextId(used: Set<string>, prefix: string): string {
  let index = used.size + 1;
  let key = `${prefix}_${index}`;
  while (used.has(key)) {
    index += 1;
    key = `${prefix}_${index}`;
  }
  return key;
}

function usedKeys(composition: PresetTemplateComposition): Set<string> {
  const keys = new Set<string>();
  for (const section of composition.body_sections) {
    keys.add(section.id);
    for (const item of section.items) {
      if (item.kind === "field") keys.add(item.key);
    }
  }
  return keys;
}

export function PresetComposer({
  documentType,
  orgConstants,
  noParentAgency,
  composition,
  disabled,
  formatRules,
  onOrgChange,
  onNoParentAgencyChange,
  onCompositionChange,
}: {
  documentType: PresetDocumentType | null;
  orgConstants: Record<string, string>;
  noParentAgency: boolean;
  composition: PresetTemplateComposition;
  disabled: boolean;
  formatRules: PresetRuleView[];
  onOrgChange: (key: string, value: string) => void;
  onNoParentAgencyChange: (checked: boolean) => void;
  onCompositionChange: (next: PresetTemplateComposition) => void;
}) {
  function patch(change: Partial<PresetTemplateComposition>): void {
    onCompositionChange({ ...composition, ...change });
  }

  function updateSection(index: number, section: BodySectionSpec): void {
    const body_sections = composition.body_sections.map((item, itemIndex) =>
      itemIndex === index ? section : item,
    );
    patch({ body_sections });
  }

  function moveSection(index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (target < 0 || target >= composition.body_sections.length) return;
    const body_sections = [...composition.body_sections];
    const [moved] = body_sections.splice(index, 1);
    body_sections.splice(target, 0, moved);
    patch({ body_sections });
  }

  function addSection(): void {
    const used = usedKeys(composition);
    const id = nextId(used, "muc");
    used.add(id);
    const section: BodySectionSpec = {
      id,
      title: "",
      items: [blankField(nextId(used, "truong"))],
    };
    patch({ body_sections: [...composition.body_sections, section] });
  }

  const isAppendix = documentType?.kind === "phu_luc";

  return (
    <div className="preset-composer">
      {!isAppendix && (
        <>
          <section className="composer-block">
            <h2>Thông tin cơ quan và người ký</h2>
            <p className="composer-help">In cố định ở đầu văn bản. Để trống nếu người điền sẽ nhập.</p>
            <div className="composer-grid">
              {(documentType?.org_constants ?? []).map((constant) => (
                <label
                  key={constant.key}
                  className={constant.key === "signer_authority" ? "composer-field composer-field-span" : "composer-field"}
                >
                  <span>
                    {constant.label}
                    {constant.required ? <span className="composer-req"> *</span> : ""}
                  </span>
                  {constant.key === "place" ? (
                    <PlaceMode
                      value={orgConstants.place ?? ""}
                      disabled={disabled}
                      onChange={(value) => onOrgChange("place", value)}
                    />
                  ) : constant.key === "signer_authority" ? (
                    <SignerAuthorityFields
                      prefixes={
                        constant.allowed_prefixes?.length
                          ? constant.allowed_prefixes
                          : DEFAULT_AUTHORITY_PREFIXES
                      }
                      value={orgConstants.signer_authority ?? ""}
                      disabled={disabled}
                      onChange={(value) => onOrgChange("signer_authority", value)}
                    />
                  ) : (
                    <input
                      aria-label={constant.label}
                      value={
                        constant.key === "governing_org" && noParentAgency
                          ? ""
                          : (orgConstants[constant.key] ?? "")
                      }
                      placeholder={constant.placeholder}
                      disabled={disabled || (constant.key === "governing_org" && noParentAgency)}
                      onChange={(event) => onOrgChange(constant.key, event.target.value)}
                    />
                  )}
                </label>
              ))}
              <label className="composer-field composer-field-span">
                Họ tên người ký cố định
                <input
                  aria-label="Họ tên người ký cố định"
                  value={composition.ho_ten_fixed ?? ""}
                  disabled={disabled}
                  placeholder="Để trống nếu người điền nhập"
                  onChange={(event) => patch({ ho_ten_fixed: event.target.value || null })}
                />
              </label>
            </div>
            {documentType?.supports_no_parent_agency && (
              <label className="composer-check">
                <input
                  type="checkbox"
                  checked={noParentAgency}
                  disabled={disabled}
                  onChange={(event) => onNoParentAgencyChange(event.target.checked)}
                />
                Không có cơ quan chủ quản
              </label>
            )}
          </section>

          <section className="composer-block">
            <h2>Thành phần mở đầu và chân trang</h2>
            <p className="composer-help">Chọn thành phần nào có mặt, và ai được điền nội dung đó.</p>
            <div className="composer-grid">
              {(Object.keys(TOGGLE_LABELS) as Array<keyof typeof TOGGLE_LABELS>).map((key) => (
                <ToggleEditor
                  key={key}
                  label={TOGGLE_LABELS[key]}
                  value={composition[key]}
                  disabled={disabled}
                  onChange={(value) => patch({ [key]: value })}
                />
              ))}
              <label className="composer-field composer-field-span">
                Nơi nhận cố định
                <textarea
                  aria-label="Nơi nhận cố định"
                  disabled={disabled}
                  value={composition.noi_nhan_fixed.join("\n")}
                  onChange={(event) =>
                    patch({
                      noi_nhan_fixed: event.target.value
                        .split("\n")
                        .map((line) => line.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            </div>
            <label className="composer-check">
              <input
                type="checkbox"
                checked={composition.noi_nhan_fillable}
                disabled={disabled}
                onChange={(event) => patch({ noi_nhan_fillable: event.target.checked })}
              />
              Người điền thêm nơi nhận
            </label>
          </section>
        </>
      )}

      <section className="composer-block">
        <h2>Cấu trúc phần nội dung</h2>
        <p className="composer-help">Mỗi mục là một đề mục. Trường con là chỗ người điền nhập trong văn bản.</p>
        <label className="composer-field composer-field-narrow">
            Kiểu đề mục
            <select
              aria-label="Kiểu đề mục"
              disabled={disabled}
              value={composition.heading_style === "default" ? "none" : composition.heading_style}
              onChange={(event) => patch({ heading_style: event.target.value as HeadingStyle })}
            >
              {Object.entries(HEADING_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        <div className="composer-sections">
          {composition.body_sections.map((section, index) => (
            <article key={section.id} className="composer-section" aria-label={`Mục ${index + 1}`}>
              <header className="composer-section-head">
                <span className="composer-section-index">Mục {index + 1}</span>
                <div className="composer-actions">
                  <button type="button" className="composer-btn" disabled={disabled || index === 0} aria-label={`Đưa mục ${index + 1} lên`} onClick={() => moveSection(index, -1)}>
                    Lên
                  </button>
                  <button
                    type="button"
                    className="composer-btn"
                    disabled={disabled || index === composition.body_sections.length - 1}
                    aria-label={`Đưa mục ${index + 1} xuống`}
                    onClick={() => moveSection(index, 1)}
                  >
                    Xuống
                  </button>
                  <button
                    type="button"
                    className="composer-btn composer-btn-danger"
                    disabled={disabled}
                    aria-label={`Xóa mục ${index + 1}`}
                    onClick={() =>
                      patch({ body_sections: composition.body_sections.filter((_, itemIndex) => itemIndex !== index) })
                    }
                  >
                    Xóa mục
                  </button>
                </div>
              </header>
              <label className="composer-field">
                Tiêu đề mục
                <input
                  aria-label={`Tiêu đề mục ${index + 1}`}
                  value={section.title}
                  disabled={disabled}
                  onChange={(event) => updateSection(index, { ...section, title: event.target.value })}
                />
              </label>
              {section.items.map((item, itemIndex) => (
                <SectionItemEditor
                  key={`${section.id}-${itemIndex}`}
                  item={item}
                  disabled={disabled}
                  onChange={(next) => {
                    const items = section.items.map((current, currentIndex) =>
                      currentIndex === itemIndex ? next : current,
                    );
                    updateSection(index, { ...section, items });
                  }}
                  onRemove={() =>
                    updateSection(index, {
                      ...section,
                      items: section.items.filter((_, currentIndex) => currentIndex !== itemIndex),
                    })
                  }
                />
              ))}
              <div className="composer-actions">
                <button
                  type="button"
                  className="composer-btn"
                  disabled={disabled}
                  onClick={() => {
                    const used = usedKeys(composition);
                    updateSection(index, {
                      ...section,
                      items: [...section.items, blankField(nextId(used, "truong"))],
                    });
                  }}
                >
                  + Thêm trường con
                </button>
                <button
                  type="button"
                  className="composer-btn"
                  disabled={disabled}
                  onClick={() =>
                    updateSection(index, {
                      ...section,
                      items: [...section.items, { kind: "fixed", text: "" } satisfies BodyFixedItem],
                    })
                  }
                >
                  + Thêm đoạn cố định
                </button>
              </div>
            </article>
          ))}
        </div>
        <button type="button" className="composer-add" disabled={disabled} onClick={addSection}>
          + Thêm mục
        </button>
      </section>

      <details className="composer-rules">
        <summary>Tinh chỉnh quy tắc</summary>
        <div className="composer-rules-body">
          {formatRules.map((rule) => (
            <p key={rule.role} className="composer-rule">
              <span className="composer-rule-label">{rule.label}</span>
              <span>{rule.description}</span>
            </p>
          ))}
          <p className="composer-help">Độ dài và hướng dẫn của từng trường nằm trên thẻ mục. Quy tắc thể thức của preset được giữ nguyên.</p>
        </div>
      </details>
    </div>
  );
}

function PlaceMode({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const fixed = value.trim().length > 0;
  return (
    <span className="composer-stack">
      <select
        aria-label="Cách ghi địa danh"
        disabled={disabled}
        value={fixed ? "fixed" : "fill"}
        onChange={(event) => onChange(event.target.value === "fill" ? "" : value || "Thành phố Hồ Chí Minh")}
      >
        <option value="fixed">Cố định</option>
        <option value="fill">Người điền nhập</option>
      </select>
      {fixed && (
        <input aria-label="Địa danh cố định" disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
    </span>
  );
}

function ToggleEditor({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: BlockToggleSpec;
  disabled: boolean;
  onChange: (value: BlockToggleSpec) => void;
}) {
  const showLines = value.mode === "fixed" || value.mode === "optional_field" || value.mode === "required_field";
  return (
    <label className={showLines ? "composer-field composer-field-span" : "composer-field"}>
      {label}
      <select
        aria-label={label}
        disabled={disabled}
        value={value.mode}
        onChange={(event) => onChange({ ...value, mode: event.target.value as ToggleMode })}
      >
        {TOGGLE_MODES.map(([mode, text]) => (
          <option key={mode} value={mode}>
            {text}
          </option>
        ))}
      </select>
      {showLines && (
        <textarea
          aria-label={`${label} cố định`}
          disabled={disabled}
          value={value.fixed_lines.join("\n")}
          onChange={(event) =>
            onChange({
              ...value,
              fixed_lines: event.target.value.split("\n").map((line) => line.trim()).filter(Boolean),
            })
          }
        />
      )}
    </label>
  );
}

function SectionItemEditor({
  item,
  disabled,
  onChange,
  onRemove,
}: {
  item: BodyFieldItem | BodyFixedItem;
  disabled: boolean;
  onChange: (item: BodyFieldItem | BodyFixedItem) => void;
  onRemove: () => void;
}) {
  if (item.kind === "fixed") {
    return (
      <div className="composer-item">
        <label className="composer-field">
          Đoạn cố định
          <textarea
            aria-label="Đoạn cố định"
            disabled={disabled}
            value={item.text}
            onChange={(event) => onChange({ kind: "fixed", text: event.target.value })}
          />
        </label>
        <div className="composer-item-foot">
          <button type="button" className="composer-btn composer-btn-danger" disabled={disabled} onClick={onRemove}>
            Xóa đoạn
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="composer-item">
      <div className="composer-grid">
      <label className="composer-field">
        Nhãn trường
        <input
          aria-label="Nhãn trường"
          disabled={disabled}
          value={item.label}
          onChange={(event) => onChange({ ...item, label: event.target.value })}
        />
      </label>
      <label className="composer-field">
        Kiểu dữ liệu
        <select
          aria-label="Kiểu dữ liệu"
          disabled={disabled}
          value={item.field_type}
          onChange={(event) =>
            onChange({
              ...item,
              field_type: event.target.value as ComposerFieldType,
              currency: event.target.value === "money" ? item.currency || "VND" : null,
            })
          }
        >
          {Object.entries(FIELD_TYPE_LABELS).map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="composer-checks">
        <label className="composer-check">
          <input
            type="checkbox"
            checked={item.required}
            disabled={disabled}
            onChange={(event) => onChange({ ...item, required: event.target.checked })}
          />
          Bắt buộc
        </label>
        <label className="composer-check">
          <input
            type="checkbox"
            checked={Boolean(item.drop_if_empty)}
            disabled={disabled}
            onChange={(event) => onChange({ ...item, drop_if_empty: event.target.checked })}
          />
          Ẩn dòng nếu để trống
        </label>
      </div>
      {item.field_type === "choice" && (
        <label className="composer-field composer-field-span">
          Các lựa chọn (mỗi dòng một mục)
          <textarea
            aria-label="Các lựa chọn"
            disabled={disabled}
            placeholder={"Phương án 1\nPhương án 2"}
            value={(item.options ?? []).join("\n")}
            onChange={(event) =>
              onChange({
                ...item,
                options: event.target.value.split("\n"),
              })
            }
          />
        </label>
      )}
      {item.field_type === "money" && (
        <label className="composer-field">
          Đơn vị tiền
          <select
            aria-label="Đơn vị tiền"
            disabled={disabled}
            value={item.currency ?? ""}
            onChange={(event) =>
              onChange({
                ...item,
                currency: event.target.value === "" ? null : event.target.value,
              })
            }
          >
            <option value="">Không ghi đơn vị</option>
            <option value="VND">VND</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </label>
      )}
      <label className="composer-field">
        Tiền tố in trong văn bản
        <input
          aria-label="Tiền tố"
          disabled={disabled}
          value={item.prefix ?? ""}
          onChange={(event) => onChange({ ...item, prefix: event.target.value })}
        />
      </label>
      <label className="composer-field">
        Độ dài tối thiểu
        <input
          aria-label="Độ dài tối thiểu"
          disabled={disabled}
          value={item.min_length ?? ""}
          onChange={(event) =>
            onChange({ ...item, min_length: event.target.value === "" ? null : Number(event.target.value) })
          }
        />
      </label>
      <label className="composer-field">
        Độ dài tối đa
        <input
          aria-label="Độ dài tối đa"
          disabled={disabled}
          value={item.max_length ?? ""}
          onChange={(event) =>
            onChange({ ...item, max_length: event.target.value === "" ? null : Number(event.target.value) })
          }
        />
      </label>
      {(item.field_type === "number" || item.field_type === "money") && (
        <>
          <label className="composer-field">
            Giá trị nhỏ nhất
            <input
              aria-label="Giá trị nhỏ nhất"
              disabled={disabled}
              type="number"
              step="any"
              value={item.minimum ?? ""}
              onChange={(event) =>
                onChange({
                  ...item,
                  minimum: event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </label>
          <label className="composer-field">
            Giá trị lớn nhất
            <input
              aria-label="Giá trị lớn nhất"
              disabled={disabled}
              type="number"
              step="any"
              value={item.maximum ?? ""}
              onChange={(event) =>
                onChange({
                  ...item,
                  maximum: event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </label>
          <label className="composer-field">
            Số chữ số thập phân tối đa
            <input
              aria-label="Số chữ số thập phân tối đa"
              disabled={disabled}
              type="number"
              min={0}
              max={6}
              step={1}
              value={item.decimal_places ?? ""}
              onChange={(event) =>
                onChange({
                  ...item,
                  decimal_places: event.target.value === "" ? null : Number(event.target.value),
                })
              }
            />
          </label>
        </>
      )}
      <label className="composer-field">
        Hướng dẫn
        <input
          aria-label="Hướng dẫn trường"
          disabled={disabled}
          value={item.instruction ?? ""}
          onChange={(event) => onChange({ ...item, instruction: event.target.value })}
        />
      </label>
      </div>
      <div className="composer-item-foot">
        <button type="button" className="composer-btn composer-btn-danger" disabled={disabled} onClick={onRemove}>
          Xóa trường
        </button>
      </div>
    </div>
  );
}
