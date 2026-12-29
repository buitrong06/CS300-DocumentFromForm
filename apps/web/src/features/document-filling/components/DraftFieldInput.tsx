import { acceptsNumberTyping, numberInputError } from "../numberInput";
import type { DraftField, TrackedSuggestionItem, ValidationFinding } from "../types";
import { CorrectionSuggestionCard } from "./CorrectionSuggestionCard";
import { RichTextField } from "./RichTextField";

const semanticCriterionTitles = new Map([
  ["trich_yeu_khai_quat", "Trích yếu khái quát nội dung"],
  ["can_cu_day_du", "Thông tin căn cứ"],
  ["vien_dan_lan_dau", "Viện dẫn lần đầu"],
  ["chi_dan_phu_luc", "Chỉ dẫn phụ lục"],
  ["ho_ten_khong_hoc_ham", "Họ tên người ký"],
  ["viet_hoa", "Quy tắc viết hoa"],
]);

function semanticFindingTitle(finding: ValidationFinding): string | null {
  if (finding.kind !== "semantic_criterion") return null;
  if (finding.code.startsWith("guard.")) return "Kiểm tra đầu vào";
  const prefix = `semantic.${finding.field_key}.`;
  if (!finding.code.startsWith(prefix)) return finding.criterion;
  return semanticCriterionTitles.get(finding.code.slice(prefix.length)) ?? finding.criterion;
}

function currencyFor(field: DraftField): string | null {
  if (field.field_type !== "amount_of_money") return null;
  const rule = field.automatic_rules.find((item) => item.rule_type === "currency");
  return typeof rule?.value === "string" && rule.value.trim() ? rule.value.trim() : null;
}

function formatVnAdminDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return `ngày ${Number(match[3])} tháng ${Number(match[2])} năm ${match[1]}`;
}

function formatMoneyPreview(value: string, currency: string | null): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return null;
  const formatted = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 6 }).format(numeric);
  return currency ? `${formatted} ${currency}` : formatted;
}

export function DraftFieldInput({
  field,
  value,
  findings,
  onChange,
  disabled = false,
  highlighted = false,
  suggestions = [],
  onAcceptSuggestion,
  onRejectSuggestion,
}: {
  field: DraftField;
  value: string;
  findings: ValidationFinding[];
  onChange: (value: string) => void;
  disabled?: boolean;
  highlighted?: boolean;
  suggestions?: TrackedSuggestionItem[];
  onAcceptSuggestion?: (id: string) => void;
  onRejectSuggestion?: (id: string) => void;
}) {
  const fieldId = `field-${field.id}`;
  const errors = findings.filter((finding) => finding.status === "failed");
  const advisory = findings.filter((finding) => finding.status !== "failed");
  const hasAdvisory = advisory.length > 0;
  const pendingSuggestions = disabled
    ? []
    : suggestions.filter((item) => item.status === "pending");
  const helpId = field.instructions ? `${fieldId}-help` : undefined;
  const errorId = `${fieldId}-error`;
  const warnId = `${fieldId}-warn`;
  const currency = currencyFor(field);
  const isNumeric = field.field_type === "number" || field.field_type === "amount_of_money";
  const typingError = isNumeric ? numberInputError(value) : null;
  const hasErrors = Boolean(typingError) || errors.length > 0;
  const describedBy =
    [helpId, hasErrors ? errorId : undefined, hasAdvisory ? warnId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  const moneyPreview =
    field.field_type === "amount_of_money" ? formatMoneyPreview(value, currency) : null;
  const datePreview = field.field_type === "date" ? formatVnAdminDate(value) : null;
  const labelContent = (
    <>
      {field.label}
      {currency && ` (${currency})`}{" "}
      {field.is_required && <b aria-label="Bắt buộc">*</b>}
      {disabled && <small className="doc-readonly-tag"> (Chỉ đọc)</small>}
    </>
  );
  return (
    <div
      className={`doc-draft-field${highlighted ? " is-highlighted" : ""}`}
      data-field-key={field.field_key}
    >
      {field.field_type === "long_text" ? (
        <span>{labelContent}</span>
      ) : (
        <label htmlFor={fieldId}>{labelContent}</label>
      )}
      {field.instructions && <small id={helpId}>{field.instructions}</small>}
      {field.field_type === "long_text" ? (
        <RichTextField
          id={fieldId}
          label={field.label}
          value={value}
          disabled={disabled}
          onChange={onChange}
        />
      ) : field.field_type === "choice" ? (
        <select
          id={fieldId}
          name={field.field_key}
          value={value}
          disabled={disabled}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Chọn một giá trị</option>
          {field.choice_options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={fieldId}
          name={field.field_key}
          autoComplete="off"
          aria-describedby={describedBy}
          type={field.field_type === "date" ? "date" : "text"}
          inputMode={isNumeric ? "decimal" : undefined}
          placeholder={currency ? `Nhập số tiền (${currency})` : undefined}
          aria-invalid={hasErrors ? true : undefined}
          disabled={disabled}
          readOnly={disabled}
          value={value}
          onChange={(event) => {
            if (!isNumeric || acceptsNumberTyping(event.target.value)) onChange(event.target.value);
          }}
        />
      )}
      {moneyPreview && <small>Hiển thị trên văn bản: {moneyPreview}</small>}
      {datePreview && <small>Định dạng văn bản: {datePreview}</small>}
      {hasErrors && (
        <div id={errorId} className="doc-field-errors" aria-live="polite">
          {typingError && <small className="doc-field-error">{typingError}</small>}
          {errors.map((finding) => (
            <small className="doc-field-error" key={finding.code}>
              {finding.message}
            </small>
          ))}
        </div>
      )}
      {hasAdvisory && (
        <div id={warnId} className="doc-field-warnings" aria-live="polite">
          {advisory.map((finding) => {
            const title = semanticFindingTitle(finding);
            const tone =
              finding.status === "passed"
                ? "doc-field-passed"
                : finding.status === "uncertain"
                  ? "doc-field-uncertain"
                  : "doc-field-warning";
            const badge =
              finding.status === "passed"
                ? "Đạt"
                : finding.status === "uncertain"
                  ? "Chưa chắc chắn"
                  : "Cần xem lại";
            return (
              <small
                className={tone}
                key={`${finding.code}:${finding.status}`}
                title={finding.criterion !== title ? (finding.criterion ?? undefined) : undefined}
              >
                <span className="doc-finding-badge">{badge}</span>
                {title && <strong>{title}</strong>}
                {finding.message}
                {finding.evidence_quote && (
                  <q className="doc-finding-quote">{finding.evidence_quote}</q>
                )}
              </small>
            );
          })}
        </div>
      )}
      {pendingSuggestions.length > 0 && onAcceptSuggestion && onRejectSuggestion && (
        <div
          className="doc-field-suggestions"
          aria-label={`Gợi ý sửa lỗi cho ${field.label}`}
        >
          {pendingSuggestions.map((suggestion) => (
            <CorrectionSuggestionCard
              key={suggestion.id}
              suggestion={suggestion}
              onAccept={onAcceptSuggestion}
              onReject={onRejectSuggestion}
            />
          ))}
        </div>
      )}
    </div>
  );
}
