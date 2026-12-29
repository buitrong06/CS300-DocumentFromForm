import { useEffect, useMemo, useRef, useState } from "react";

import { ApiError } from "../../../shared/api/http";
import { ConfirmDialog, SkeletonList } from "../../../shared/ui";
import type { DraftFieldType } from "../../document-filling/types";
import {
  getTemplateChecklist,
  proposeTemplateChecklist,
  saveTemplateChecklist,
} from "../api";
import type {
  AutomaticRuleItem,
  FieldChecklistState,
  SemanticCriterionItem,
  TemplateChecklist,
} from "../formGeneration";

const RULE_OPTIONS_BY_TYPE: Record<DraftFieldType, Array<{ type: string; label: string }>> = {
  short_text: [
    { type: "min_length", label: "Số ký tự tối thiểu" },
    { type: "max_length", label: "Số ký tự tối đa" },
    { type: "format", label: "Định dạng văn bản" },
  ],
  long_text: [
    { type: "min_length", label: "Số ký tự tối thiểu" },
    { type: "max_length", label: "Số ký tự tối đa" },
    { type: "format", label: "Định dạng văn bản" },
  ],
  number: [
    { type: "minimum", label: "Giá trị nhỏ nhất" },
    { type: "maximum", label: "Giá trị lớn nhất" },
    { type: "decimal_places", label: "Số chữ số thập phân tối đa" },
  ],
  amount_of_money: [
    { type: "minimum", label: "Số tiền nhỏ nhất" },
    { type: "maximum", label: "Số tiền lớn nhất" },
    { type: "decimal_places", label: "Số chữ số thập phân tối đa" },
  ],
  date: [
    { type: "min_date", label: "Từ ngày" },
    { type: "max_date", label: "Đến ngày" },
  ],
  choice: [],
};

const FORMAT_OPTIONS = [
  { value: "uppercase", label: "Viết hoa toàn bộ" },
  { value: "ends:.", label: "Kết thúc bằng dấu chấm (.)" },
  { value: "can_cu", label: "Định dạng Căn cứ (ND30)" },
  { value: "kinh_gui", label: "Định dạng Kính gửi (ND30)" },
  { value: "noi_nhan", label: "Định dạng Nơi nhận (ND30)" },
];

const FIELD_TYPE_NAMES: Record<DraftFieldType, string> = {
  short_text: "Văn bản ngắn",
  long_text: "Văn bản dài",
  date: "Ngày",
  number: "Số",
  amount_of_money: "Số tiền",
  choice: "Lựa chọn",
};

const RULE_LABELS: Record<string, string> = {
  min_length: "Số ký tự tối thiểu",
  max_length: "Số ký tự tối đa",
  minimum: "Giá trị nhỏ nhất",
  maximum: "Giá trị lớn nhất",
  decimal_places: "Chữ số thập phân tối đa",
  min_date: "Từ ngày",
  max_date: "Đến ngày",
  format: "Định dạng",
};

function defaultRuleValue(ruleType: string): number | string {
  switch (ruleType) {
    case "min_length":
      return 1;
    case "max_length":
      return 200;
    case "minimum":
      return 0;
    case "maximum":
      return 100;
    case "decimal_places":
      return 0;
    case "min_date":
    case "max_date":
      return "2026-01-01";
    case "format":
      return "uppercase";
    default:
      return "";
  }
}

function localFieldErrors(field: FieldChecklistState): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  const map = new Map<string, number | string>();
  for (const rule of field.automatic_rules) {
    if (seen.has(rule.rule_type)) {
      errors.push(`Quy tắc "${RULE_LABELS[rule.rule_type] ?? rule.rule_type}" bị trùng lặp.`);
      continue;
    }
    seen.add(rule.rule_type);
    if (rule.value === "" || (typeof rule.value === "number" && Number.isNaN(rule.value))) {
      errors.push(`Giá trị của "${RULE_LABELS[rule.rule_type] ?? rule.rule_type}" chưa hợp lệ.`);
      continue;
    }
    map.set(rule.rule_type, rule.value);
  }
  const minLen = map.get("min_length");
  const maxLen = map.get("max_length");
  if (typeof minLen === "number" && minLen < 0) errors.push("Số ký tự tối thiểu phải >= 0.");
  if (typeof maxLen === "number" && maxLen < 1) errors.push("Số ký tự tối đa phải >= 1.");
  if (typeof minLen === "number" && typeof maxLen === "number" && minLen > maxLen) {
    errors.push(`Số ký tự tối thiểu (${minLen}) không được lớn hơn tối đa (${maxLen}).`);
  }
  const minNum = map.get("minimum");
  const maxNum = map.get("maximum");
  if (typeof minNum === "number" && typeof maxNum === "number" && minNum > maxNum) {
    errors.push(`Giá trị nhỏ nhất (${minNum}) không được lớn hơn giá trị lớn nhất (${maxNum}).`);
  }
  const minDate = map.get("min_date");
  const maxDate = map.get("max_date");
  if (typeof minDate === "string" && typeof maxDate === "string" && minDate > maxDate) {
    errors.push(`Ngày bắt đầu (${minDate}) không được sau ngày kết thúc (${maxDate}).`);
  }
  const dec = map.get("decimal_places");
  if (typeof dec === "number" && (dec < 0 || dec > 6 || !Number.isInteger(dec))) {
    errors.push("Số chữ số thập phân tối đa phải là số nguyên từ 0 đến 6.");
  }
  for (const item of field.semantic_criteria) {
    if (!item.criterion.trim()) {
      errors.push("Tiêu chí ngữ nghĩa không được để trống.");
      break;
    }
  }
  return errors;
}

export function ChecklistEditor({
  templateId,
  disabled,
  onSaved,
  onBack,
  onNotify,
  onError,
}: {
  templateId: number;
  disabled: boolean;
  onSaved: (saved: TemplateChecklist) => Promise<void> | void;
  onBack: () => void;
  onNotify: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [checklist, setChecklist] = useState<TemplateChecklist | null>(null);
  const [fields, setFields] = useState<FieldChecklistState[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    let active = true;
    void getTemplateChecklist(templateId)
      .then((loaded) => {
        if (!active) return;
        setChecklist(loaded);
        setFields(loaded.fields);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoading(false);
        onErrorRef.current(
          error instanceof Error ? error.message : "Không tải được danh mục kiểm tra.",
        );
      });
    return () => {
      active = false;
    };
  }, [templateId]);

  const errorsByField = useMemo(
    () => new Map(fields.map((field) => [field.field_key, localFieldErrors(field)])),
    [fields],
  );
  const hasLocalErrors = useMemo(
    () => Array.from(errorsByField.values()).some((list) => list.length > 0),
    [errorsByField],
  );

  const hasUnsavedChanges = useMemo(
    () => checklist !== null && JSON.stringify(fields) !== JSON.stringify(checklist.fields),
    [checklist, fields],
  );

  function handleBack(): void {
    if (hasUnsavedChanges) {
      setLeaveOpen(true);
      return;
    }
    onBack();
  }

  function updateField(
    fieldKey: string,
    updater: (field: FieldChecklistState) => FieldChecklistState,
  ): void {
    setServerErrors([]);
    setFields((current) =>
      current.map((field) => (field.field_key === fieldKey ? updater(field) : field)),
    );
  }

  async function runPropose(): Promise<void> {
    setBusy(true);
    setServerErrors([]);
    try {
      const proposed = await proposeTemplateChecklist(templateId);
      setFields(proposed.fields);
      onNotify("Đã phân tách hướng dẫn thành quy tắc tự động và tiêu chí ngữ nghĩa.");
    } catch (error) {
      onError(error instanceof Error ? error.message : "Không thể phân tách hướng dẫn.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(approve: boolean): Promise<void> {
    if (hasLocalErrors) return;
    setBusy(true);
    setServerErrors([]);
    try {
      const payload = fields.map((field) => ({
        field_key: field.field_key,
        automatic_rules: field.automatic_rules.map((rule) => ({
          rule_type: rule.rule_type,
          value: rule.value,
        })),
        semantic_criteria: field.semantic_criteria.map((item) => ({
          id: item.id,
          criterion: item.criterion.trim(),
          check_at: "draft" as const,
          source: item.source ?? "manual",
        })),
      }));
      const saved = await saveTemplateChecklist(templateId, payload, approve);
      setChecklist(saved);
      setFields(saved.fields);
      await onSaved(saved);
      onNotify(
        approve
          ? "Đã duyệt và lưu danh mục kiểm tra (Checklist)."
          : "Đã cập nhật trạng thái danh mục kiểm tra.",
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setServerErrors([error.message]);
      }
      onError(error instanceof Error ? error.message : "Không thể lưu danh mục kiểm tra.");
    } finally {
      setBusy(false);
    }
  }

  function addRule(field: FieldChecklistState): void {
    const options = RULE_OPTIONS_BY_TYPE[field.field_type] ?? [];
    const used = new Set(field.automatic_rules.map((rule) => rule.rule_type));
    const next = options.find((opt) => !used.has(opt.type)) ?? options[0];
    if (!next) return;
    updateField(field.field_key, (current) => ({
      ...current,
      automatic_rules: [
        ...current.automatic_rules,
        { rule_type: next.type, value: defaultRuleValue(next.type) },
      ],
    }));
  }

  function addCriterion(field: FieldChecklistState, initialText = ""): void {
    const used = new Set(field.semantic_criteria.map((item) => item.id));
    let idx = field.semantic_criteria.length + 1;
    while (used.has(`manual_${idx}`)) idx += 1;
    const item: SemanticCriterionItem = {
      id: `manual_${idx}`,
      criterion: initialText,
      check_at: "draft",
      source: "manual",
    };
    updateField(field.field_key, (current) => ({
      ...current,
      semantic_criteria: [...current.semantic_criteria, item],
    }));
  }

  function convertRuleToSemantic(field: FieldChecklistState, index: number): void {
    const rule = field.automatic_rules[index];
    if (!rule) return;
    const text =
      rule.source_text?.trim() ||
      `${RULE_LABELS[rule.rule_type] ?? rule.rule_type}: ${String(rule.value)}`;
    const used = new Set(field.semantic_criteria.map((item) => item.id));
    let idx = field.semantic_criteria.length + 1;
    while (used.has(`semantic_${idx}`)) idx += 1;
    updateField(field.field_key, (current) => ({
      ...current,
      automatic_rules: current.automatic_rules.filter((_, i) => i !== index),
      semantic_criteria: [
        ...current.semantic_criteria,
        { id: `semantic_${idx}`, criterion: text, check_at: "draft", source: "manual" },
      ],
    }));
  }

  if (loading) {
    return (
      <section className="doc-card doc-checklist-panel">
        <SkeletonList rows={5} label="Đang tải danh mục kiểm tra…" />
      </section>
    );
  }

  return (
    <section className="doc-card doc-checklist-panel" aria-label="Danh mục kiểm tra (UC-A04)">
      <header className="doc-checklist-header">
        <div>
          <div className="doc-title-count">
            <h2>Danh mục kiểm tra (Checklist)</h2>
            <span
              className={`doc-gate-pill ${checklist?.checklist_approved ? "is-ready" : "is-waiting"}`}
            >
              {checklist?.checklist_approved ? "Đã duyệt checklist" : "Chưa duyệt checklist"}
            </span>
          </div>
          <p className="doc-status-note">
            Chuyển yêu cầu từng trường thành quy tắc tự động (chặn xuất bản cuối nếu sai) hoặc tiêu
            chí ngữ nghĩa (AI cảnh báo). Cờ bắt buộc luôn áp dụng theo cấu hình ở bước trước.
          </p>
        </div>
        <div className="doc-actions">
          <button type="button" className="doc-secondary" onClick={handleBack}>
            ← Quay lại cấu hình trường
          </button>
          {!disabled && fields.length > 0 && (
            <button
              type="button"
              className="doc-secondary"
              disabled={busy}
              onClick={() => void runPropose()}
            >
              {busy ? "Đang xử lý…" : "Phân tách từ hướng dẫn"}
            </button>
          )}
        </div>
      </header>

      {serverErrors.length > 0 && (
        <div className="doc-message" role="alert">
          {serverErrors.join(" ")}
        </div>
      )}

      {fields.length === 0 ? (
        <p className="doc-status-note">
          Chưa có trường nào được duyệt. Hãy duyệt ít nhất 1 trường ở bước Cấu hình trường trước khi
          thiết lập Checklist.
        </p>
      ) : (
        <div className="doc-checklist-fields">
          {fields.map((field) => {
            const ruleOptions = RULE_OPTIONS_BY_TYPE[field.field_type] ?? [];
            const fieldErrors = errorsByField.get(field.field_key) ?? [];
            return (
              <article
                key={field.field_key}
                className={`doc-checklist-card${fieldErrors.length ? " has-error" : ""}`}
                data-checklist-field={field.field_key}
              >
                <div className="doc-checklist-card-head">
                  <div>
                    <strong>{field.label}</strong>{" "}
                    <span className="doc-count-pill">
                      {FIELD_TYPE_NAMES[field.field_type] ?? field.field_type}
                    </span>{" "}
                    {field.is_required && (
                      <span className="doc-gate-pill is-advisory">Bắt buộc (UC-A03)</span>
                    )}
                  </div>
                  {field.instructions && (
                    <p className="doc-status-note">Hướng dẫn: {field.instructions}</p>
                  )}
                  {field.skipped_required_clauses.length > 0 && (
                    <p className="doc-status-note">
                      Bỏ qua yêu cầu bắt buộc (đã cấu hình ở UC-A03):{" "}
                      {field.skipped_required_clauses.join("; ")}
                    </p>
                  )}
                </div>

                {fieldErrors.length > 0 && (
                  <ul className="doc-field-errors" role="alert">
                    {fieldErrors.map((err) => (
                      <li key={err} className="doc-field-error">
                        {err}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="doc-checklist-section">
                  <div className="doc-checklist-section-head">
                    <span>Quy tắc tự động ({field.automatic_rules.length})</span>
                    {!disabled && ruleOptions.length > 0 && (
                      <button
                        type="button"
                        className="doc-zoom-btn"
                        onClick={() => addRule(field)}
                      >
                        + Thêm quy tắc
                      </button>
                    )}
                  </div>
                  {field.automatic_rules.length === 0 ? (
                    <p className="doc-status-note">
                      {ruleOptions.length === 0
                        ? "Kiểu lựa chọn kiểm tra theo danh sách tùy chọn ở UC-A03."
                        : "Chưa có quy tắc tự động."}
                    </p>
                  ) : (
                    <ul className="doc-checklist-list">
                      {field.automatic_rules.map((rule, index) => (
                        <li key={`${field.field_key}-rule-${index}`} className="doc-checklist-row">
                          <select
                            aria-label={`Loại quy tắc cho ${field.label}`}
                            disabled={disabled}
                            value={rule.rule_type}
                            onChange={(event) => {
                              const nextType = event.target.value;
                              const updated: AutomaticRuleItem = {
                                ...rule,
                                rule_type: nextType,
                                value: defaultRuleValue(nextType),
                              };
                              updateField(field.field_key, (current) => ({
                                ...current,
                                automatic_rules: current.automatic_rules.map((r, i) =>
                                  i === index ? updated : r,
                                ),
                              }));
                            }}
                          >
                            {ruleOptions.map((opt) => (
                              <option key={opt.type} value={opt.type}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          {rule.rule_type === "format" ? (
                            <select
                              aria-label={`Giá trị định dạng cho ${field.label}`}
                              disabled={disabled}
                              value={String(rule.value)}
                              onChange={(event) =>
                                updateField(field.field_key, (current) => ({
                                  ...current,
                                  automatic_rules: current.automatic_rules.map((r, i) =>
                                    i === index ? { ...r, value: event.target.value } : r,
                                  ),
                                }))
                              }
                            >
                              {!FORMAT_OPTIONS.some((o) => o.value === String(rule.value)) && (
                                <option value={String(rule.value)}>{String(rule.value)}</option>
                              )}
                              {FORMAT_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          ) : rule.rule_type === "min_date" || rule.rule_type === "max_date" ? (
                            <input
                              type="date"
                              aria-label={`Giá trị ${RULE_LABELS[rule.rule_type]} cho ${field.label}`}
                              disabled={disabled}
                              value={String(rule.value)}
                              onChange={(event) =>
                                updateField(field.field_key, (current) => ({
                                  ...current,
                                  automatic_rules: current.automatic_rules.map((r, i) =>
                                    i === index ? { ...r, value: event.target.value } : r,
                                  ),
                                }))
                              }
                            />
                          ) : (
                            <input
                              type="number"
                              aria-label={`Giá trị ${RULE_LABELS[rule.rule_type] ?? rule.rule_type} cho ${field.label}`}
                              disabled={disabled}
                              step={
                                rule.rule_type === "minimum" || rule.rule_type === "maximum"
                                  ? "any"
                                  : 1
                              }
                              value={String(rule.value)}
                              onChange={(event) => {
                                const raw = event.target.value;
                                const parsed =
                                  raw === ""
                                    ? ""
                                    : rule.rule_type === "minimum" || rule.rule_type === "maximum"
                                      ? Number(raw)
                                      : Number.parseInt(raw, 10);
                                updateField(field.field_key, (current) => ({
                                  ...current,
                                  automatic_rules: current.automatic_rules.map((r, i) =>
                                    i === index ? { ...r, value: parsed } : r,
                                  ),
                                }));
                              }}
                            />
                          )}

                          {!disabled && (
                            <>
                              <button
                                type="button"
                                className="doc-zoom-btn"
                                title="Chuyển thành tiêu chí ngữ nghĩa (UC-A04 A1)"
                                onClick={() => convertRuleToSemantic(field, index)}
                              >
                                → Ngữ nghĩa
                              </button>
                              <button
                                type="button"
                                className="doc-zoom-btn"
                                aria-label={`Xóa quy tắc ${RULE_LABELS[rule.rule_type] ?? rule.rule_type}`}
                                onClick={() =>
                                  updateField(field.field_key, (current) => ({
                                    ...current,
                                    automatic_rules: current.automatic_rules.filter(
                                      (_, i) => i !== index,
                                    ),
                                  }))
                                }
                              >
                                ×
                              </button>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="doc-checklist-section">
                  <div className="doc-checklist-section-head">
                    <span>Tiêu chí ngữ nghĩa ({field.semantic_criteria.length})</span>
                    {!disabled && (
                      <button
                        type="button"
                        className="doc-zoom-btn"
                        onClick={() => addCriterion(field)}
                      >
                        + Thêm tiêu chí
                      </button>
                    )}
                  </div>
                  {field.semantic_criteria.length === 0 ? (
                    <p className="doc-status-note">Chưa có tiêu chí ngữ nghĩa.</p>
                  ) : (
                    <ul className="doc-checklist-list">
                      {field.semantic_criteria.map((item, index) => (
                        <li key={item.id} className="doc-checklist-row">
                          <input
                            type="text"
                            className="doc-checklist-criterion-input"
                            aria-label={`Tiêu chí ngữ nghĩa ${index + 1} cho ${field.label}`}
                            placeholder="Mô tả yêu cầu cần kiểm tra ngữ nghĩa…"
                            disabled={disabled}
                            value={item.criterion}
                            onChange={(event) =>
                              updateField(field.field_key, (current) => ({
                                ...current,
                                semantic_criteria: current.semantic_criteria.map((c, i) =>
                                  i === index ? { ...c, criterion: event.target.value } : c,
                                ),
                              }))
                            }
                          />
                          {!disabled && (
                            <button
                              type="button"
                              className="doc-zoom-btn"
                              aria-label={`Xóa tiêu chí ngữ nghĩa ${index + 1}`}
                              onClick={() =>
                                updateField(field.field_key, (current) => ({
                                  ...current,
                                  semantic_criteria: current.semantic_criteria.filter(
                                    (_, i) => i !== index,
                                  ),
                                }))
                              }
                            >
                              ×
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!disabled && fields.length > 0 && (
        <footer className="doc-panel-footer doc-actions">
          <button
            type="button"
            className="doc-primary"
            disabled={busy || hasLocalErrors}
            onClick={() => void handleSave(true)}
          >
            {busy ? "Đang lưu…" : "Duyệt & lưu Checklist"}
          </button>
        </footer>
      )}

      <ConfirmDialog
        open={leaveOpen}
        title="Có thay đổi chưa lưu"
        body="Checklist có thay đổi chưa lưu. Rời trang sẽ mất các thay đổi này. Tiếp tục?"
        cancelLabel="Ở lại"
        confirmLabel="Rời trang"
        busy={busy}
        onCancel={() => setLeaveOpen(false)}
        onConfirm={() => {
          setLeaveOpen(false);
          onBack();
        }}
      />
    </section>
  );
}
