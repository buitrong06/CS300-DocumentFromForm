import { acceptsNumberTyping, numberInputError } from "../numberInput";
import type { DraftField, ValidationFinding } from "../types";
import { RichTextField } from "./RichTextField";

function currencyFor(field: DraftField): string | null {
  if (field.field_type !== "amount_of_money") return null;
  const rule = field.automatic_rules.find((item) => item.rule_type === "currency");
  return typeof rule?.value === "string" && rule.value.trim() ? rule.value.trim() : null;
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
}: {
  field: DraftField;
  value: string;
  findings: ValidationFinding[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const fieldId = `field-${field.id}`;
  const errors = findings.filter((finding) => finding.status === "failed");
  const helpId = `${fieldId}-help`;
  const currency = currencyFor(field);
  const isNumeric = field.field_type === "number" || field.field_type === "amount_of_money";
  const typingError = isNumeric ? numberInputError(value) : null;
  const moneyPreview =
    field.field_type === "amount_of_money" ? formatMoneyPreview(value, currency) : null;
  // A wrapping <label> would forward clicks to the rich-text toolbar buttons.
  const Wrapper = field.field_type === "long_text" ? "div" : "label";
  return (
    <Wrapper className="pa04-draft-field" htmlFor={Wrapper === "label" ? fieldId : undefined}>
      <span>
        {field.label}
        {currency && ` (${currency})`} {field.is_required && <b aria-label="Bắt buộc">*</b>}
      </span>
      {field.instructions && <small id={helpId}>{field.instructions}</small>}
      {field.field_type === "long_text" ? (
        <RichTextField id={fieldId} value={value} disabled={disabled} onChange={onChange} />
      ) : field.field_type === "choice" ? (
        <select
          id={fieldId}
          value={value}
          disabled={disabled}
          aria-describedby={helpId}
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
          aria-describedby={helpId}
          type={field.field_type === "date" ? "date" : "text"}
          inputMode={isNumeric ? "decimal" : undefined}
          placeholder={currency ? `Nhập số tiền (${currency})` : undefined}
          aria-invalid={typingError ? true : undefined}
          disabled={disabled}
          readOnly={disabled}
          value={value}
          onChange={(event) => {
            if (!isNumeric || acceptsNumberTyping(event.target.value)) onChange(event.target.value);
          }}
        />
      )}
      {moneyPreview && <small>Hiển thị trên văn bản: {moneyPreview}</small>}
      {typingError && <small className="pa04-field-error">{typingError}</small>}
      {errors.map((finding) => (
        <small className="pa04-field-error" key={finding.code}>
          {finding.message}
        </small>
      ))}
    </Wrapper>
  );
}
