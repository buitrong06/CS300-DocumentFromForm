function splitSignerAuthority(value: string, prefixes: string[]): { prefix: string; unit: string } {
  const trimmed = value.trim();
  const upper = trimmed.toLocaleUpperCase("vi");
  const ordered = [...prefixes].sort((left, right) => right.trim().length - left.trim().length);
  for (const prefix of ordered) {
    const token = prefix.trim();
    const tokenUpper = token.toLocaleUpperCase("vi");
    if (!tokenUpper) continue;
    if (upper === tokenUpper) return { prefix: token, unit: "" };
    if (upper.startsWith(`${tokenUpper} `)) {
      return { prefix: token, unit: trimmed.slice(token.length).trim() };
    }
  }
  return { prefix: "", unit: "" };
}

function joinSignerAuthority(prefix: string, unit: string): string {
  const token = prefix.trim();
  const name = unit.trim();
  if (!token) return "";
  return name ? `${token} ${name}` : token;
}

export function SignerAuthorityFields({
  prefixes,
  value,
  disabled = false,
  onChange,
}: {
  prefixes: string[];
  value: string;
  disabled?: boolean;
  onChange: (next: string) => void;
}) {
  const options = prefixes.map((prefix) => prefix.trim()).filter(Boolean);
  const { prefix, unit } = splitSignerAuthority(value, options);
  return (
    <span className="composer-stack">
      <select
        aria-label="Tiền tố quyền hạn"
        disabled={disabled}
        value={prefix}
        onChange={(event) =>
          onChange(joinSignerAuthority(event.target.value, event.target.value ? unit : ""))
        }
      >
        <option value="">Trực tiếp</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <input
        aria-label="Đơn vị hoặc cấp trên"
        value={prefix ? unit : ""}
        disabled={disabled || !prefix}
        placeholder='VD "BAN THƯỜNG VỤ" hoặc "HIỆU TRƯỞNG"'
        onChange={(event) => onChange(joinSignerAuthority(prefix, event.target.value))}
      />
    </span>
  );
}
