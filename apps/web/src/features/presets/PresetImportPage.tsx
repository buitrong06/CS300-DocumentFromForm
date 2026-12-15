import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { importPresetDocx, listAvailablePresets, savePreset } from "../template-authoring/api";
import type {
  FormattingPresetOption,
  PresetCoreValues,
  PresetEvidenceEntry,
  PresetImport,
  PresetIssue,
  PresetStyleValues,
} from "../template-authoring/formGeneration";
import { PresetPreview } from "./PresetPreview";
import {
  ALIGN_LABELS,
  CASE_LABELS,
  DEFAULT_DOCUMENT_TYPE_KEYS,
  DOCUMENT_TYPE_LABELS,
  MARGIN_LABELS,
  roleLabel,
} from "./presetFormat";
import "./presets.css";

type StyleRow = {
  role: string;
  style: PresetStyleValues;
  bucket: "core" | "advanced";
};

const NO_BASE = "";
const PAPER_SIZES = ["A4", "A3", "A5", "Letter"];

function documentNumberStyle(advanced: Record<string, unknown>): string | null {
  const block = advanced.document_number;
  if (typeof block !== "object" || block === null || Array.isArray(block)) return null;
  const style = (block as { style?: unknown }).style;
  return typeof style === "string" ? style : null;
}

function styleMap(value: unknown): Record<string, PresetStyleValues> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as Record<string, PresetStyleValues>;
}

function paperSizes(current: string | undefined): string[] {
  if (current && !PAPER_SIZES.includes(current)) return [...PAPER_SIZES, current];
  return PAPER_SIZES;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "Không thể thực hiện thao tác.";
}

function issuesOf(error: unknown): PresetIssue[] {
  if (!(error instanceof ApiError)) return [];
  const detail = error.detail as { issues?: unknown } | undefined;
  return Array.isArray(detail?.issues) ? (detail.issues as PresetIssue[]) : [];
}

type StyleKey = keyof PresetStyleValues;

const NUMERIC_COLUMNS: { key: StyleKey; label: string; step: number }[] = [
  { key: "size", label: "Cỡ (pt)", step: 0.5 },
  { key: "first_line_indent", label: "Thụt đầu dòng (mm)", step: 0.1 },
  { key: "space_before_pt", label: "Cách trên (pt)", step: 0.5 },
  { key: "space_after_pt", label: "Cách dưới (pt)", step: 0.5 },
  { key: "line_spacing", label: "Giãn dòng", step: 0.05 },
];

/** Import a sample DOCX into a FormattingPreset: read, review every value, then save (UC-A01). */
export function PresetImportPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [imported, setImported] = useState<PresetImport | null>(null);
  const [core, setCore] = useState<PresetCoreValues | null>(null);
  const [evidence, setEvidence] = useState<Record<string, PresetEvidenceEntry>>({});
  const [presets, setPresets] = useState<FormattingPresetOption[]>([]);
  const [baseId, setBaseId] = useState<string>(NO_BASE);
  const [name, setName] = useState("");
  const [typeKey, setTypeKey] = useState("quyet_dinh");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<PresetIssue[]>([]);

  useEffect(() => {
    let active = true;
    listAvailablePresets()
      .then((loaded) => active && setPresets(loaded))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const base = presets.find((preset) => String(preset.id) === baseId) ?? null;
  const typeKeys = base?.document_type_keys.length
    ? base.document_type_keys
    : DEFAULT_DOCUMENT_TYPE_KEYS;
  const activeTypeKey = typeKeys.includes(typeKey) ? typeKey : typeKeys[0];

  async function read(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setReading(true);
    setError(null);
    setIssues([]);
    try {
      const result = await importPresetDocx(file);
      setImported(result);
      setCore(result.core);
      setEvidence(result.evidence);
      setName(result.suggested_name);
      setBaseId((current) => {
        if (current) return current;
        if (documentNumberStyle(result.advanced) === "doan") return NO_BASE;
        const standard = presets.find((preset) => preset.slug === "nd30-2020") ?? presets[0];
        return standard ? String(standard.id) : NO_BASE;
      });
    } catch (cause) {
      setImported(null);
      setError(messageOf(cause));
    } finally {
      setReading(false);
    }
  }

  function markEdited(path: string) {
    setEvidence((current) => {
      const entry = current[path];
      if (!entry || entry.review === "edited") return current;
      return { ...current, [path]: { ...entry, review: "edited" } };
    });
  }

  function patchStyle(
    role: string,
    patch: Partial<PresetStyleValues>,
    bucket: "core" | "advanced",
  ) {
    if (bucket === "advanced") {
      setImported((current) => {
        if (!current) return current;
        const styles = styleMap(current.advanced.styles);
        return {
          ...current,
          advanced: {
            ...current.advanced,
            styles: { ...styles, [role]: { ...styles[role], ...patch } },
          },
        };
      });
      markEdited(`advanced.styles.${role}`);
      return;
    }
    setCore((current) =>
      current
        ? { ...current, styles: { ...current.styles, [role]: { ...current.styles[role], ...patch } } }
        : current,
    );
    markEdited(`core.styles.${role}`);
    markEdited(`advanced.styles.${role}`);
  }

  function patchPage(patch: Partial<PresetCoreValues["page"]>) {
    setCore((current) => (current ? { ...current, page: { ...current.page, ...patch } } : current));
    markEdited("core.page");
  }

  function patchMargin(side: string, value: string) {
    setCore((current) =>
      current
        ? {
            ...current,
            page: {
              ...current.page,
              margin: { ...current.page.margin, [side]: value === "" ? null : Number(value) },
            },
          }
        : current,
    );
    markEdited("core.page");
  }

  function addManualRole(role: string) {
    setCore((current) => {
      if (!current) return current;
      const body = current.styles.body;
      return {
        ...current,
        styles: {
          ...current.styles,
          [role]: { size: body?.size ?? 14, case: "normal", align: "left" },
        },
      };
    });
    setEvidence((current) => ({
      ...current,
      [`core.styles.${role}`]: { kind: "manual", review: "edited" },
    }));
  }

  const flagsByRole = useMemo(() => {
    const result: Record<string, string[]> = {};
    for (const flag of imported?.flags ?? []) {
      if (flag.level === "missing") continue;
      const parts = flag.path.split(".");
      if (parts[1] !== "styles") continue;
      const role = parts[2] ?? "";
      if (!role) continue;
      (result[role] ??= []).push(flag.message);
    }
    return result;
  }, [imported]);

  const pageAndFontFlags = useMemo(
    () =>
      (imported?.flags ?? []).filter(
        (flag) => flag.path.startsWith("core.page") || flag.path.startsWith("core.font"),
      ),
    [imported],
  );

  const styleRows = useMemo((): StyleRow[] => {
    if (!core) return [];
    const rows: StyleRow[] = Object.entries(core.styles).map(([role, style]) => ({
      role,
      style,
      bucket: "core",
    }));
    for (const [role, style] of Object.entries(styleMap(imported?.advanced.styles))) {
      if (!(role in core.styles)) rows.push({ role, style, bucket: "advanced" });
    }
    return rows;
  }, [core, imported]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!imported || !core) return;
    setSaving(true);
    setError(null);
    setIssues([]);
    try {
      const saved = await savePreset({
        name,
        base_preset_id: baseId === NO_BASE ? null : Number(baseId),
        core,
        advanced: imported.advanced,
        evidence,
      });
      navigate(`/app/presets/${saved.id}`);
    } catch (cause) {
      setError(messageOf(cause));
      setIssues(issuesOf(cause));
    } finally {
      setSaving(false);
    }
  }

  const draft = useMemo(
    () =>
      core && imported
        ? { baseId: baseId === NO_BASE ? null : Number(baseId), core, advanced: imported.advanced }
        : undefined,
    [core, imported, baseId],
  );

  return (
    <div className="preset-page">
      <div>
        <Link className="preset-link" to="/app/presets">
          ← Thư viện preset
        </Link>
        <div className="fapp-section-title" style={{ marginTop: 8 }}>
          Import preset từ DOCX mẫu
        </div>
        <p className="fapp-section-help">
          Hệ thống đọc trang, phông chữ, cỡ chữ và giãn dòng trực tiếp từ file. Bạn kiểm tra từng
          giá trị, đặt tên rồi lưu vào thư viện. Không dùng LLM ở bước này.
        </p>
      </div>

      <form className="fapp-card preset-upload" onSubmit={read}>
        <label className="preset-field">
          <span>File DOCX mẫu</span>
          <input
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              setFile(event.target.files?.[0] ?? null)
            }
          />
        </label>
        <button className="fapp-btn fapp-btn-primary" type="submit" disabled={!file || reading}>
          {reading ? "Đang đọc…" : "Đọc định dạng"}
        </button>
      </form>

      {error && !imported && (
        <p className="preset-error" role="alert">
          {error}
        </p>
      )}

      {imported && core && (
        <form className="preset-page" onSubmit={save}>
          <div className="fapp-card">
            <strong>
              Đã đọc {imported.detected_roles.length} vai trò từ {imported.filename}
            </strong>
            <p className="preset-muted">
              {imported.missing_roles.length > 0
                ? `${imported.missing_roles.length} vai trò không tìm thấy trong file (${imported.missing_roles
                    .map(roleLabel)
                    .join(", ")}). Chọn preset gốc để kế thừa hoặc nhập thủ công bên dưới.`
                : "Đã tìm thấy đủ các vai trò thường dùng."}
            </p>
          </div>

          <div className="fapp-card preset-form-grid">
            <label className="preset-field">
              <span>Tên preset</span>
              <input
                aria-label="Tên preset"
                value={name}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="preset-field">
              <span>Mở rộng từ preset có sẵn</span>
              <select
                aria-label="Preset gốc"
                value={baseId}
                onChange={(event) => setBaseId(event.target.value)}
              >
                <option value={NO_BASE}>Không mở rộng (dùng bộ khung mặc định)</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name} · v{preset.version}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="fapp-card">
            <div className="preset-title">Trang và phông chữ</div>
            {pageAndFontFlags.length > 0 && (
              <ul className="preset-outline">
                {pageAndFontFlags.map((flag) => (
                  <li key={flag.path}>
                    <span className="preset-chip preset-chip-llm">{flag.path}</span> {flag.message}
                  </li>
                ))}
              </ul>
            )}
            <div className="preset-form-grid">
              <label className="preset-field">
                <span>Khổ giấy</span>
                <select
                  aria-label="Khổ giấy"
                  value={core.page.size ?? "A4"}
                  onChange={(event) => patchPage({ size: event.target.value })}
                >
                  {paperSizes(core.page.size).map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <label className="preset-field">
                <span>Hướng giấy</span>
                <select
                  aria-label="Hướng giấy"
                  value={core.page.orientation ?? "portrait"}
                  onChange={(event) => patchPage({ orientation: event.target.value })}
                >
                  <option value="portrait">Dọc</option>
                  <option value="landscape">Ngang</option>
                  {core.page.orientation &&
                    core.page.orientation !== "portrait" &&
                    core.page.orientation !== "landscape" && (
                      <option value={core.page.orientation}>{core.page.orientation}</option>
                    )}
                </select>
              </label>
              {Object.entries(MARGIN_LABELS).map(([side, label]) => (
                <label key={side} className="preset-field">
                  <span>Lề {label.toLowerCase()} (mm)</span>
                  <input
                    type="number"
                    step="0.1"
                    aria-label={`Lề ${label.toLowerCase()}`}
                    value={core.page.margin[side] ?? ""}
                    onChange={(event) => patchMargin(side, event.target.value)}
                  />
                </label>
              ))}
              <label className="preset-field">
                <span>Phông chữ chính</span>
                <input
                  aria-label="Phông chữ chính"
                  value={core.font.family ?? ""}
                  onChange={(event) => {
                    setCore({ ...core, font: { ...core.font, family: event.target.value } });
                    markEdited("core.font");
                  }}
                />
              </label>
            </div>
          </div>

          <div className="fapp-card">
            <div className="preset-title">Kiểu chữ theo vai trò</div>
            <p className="preset-muted">
              Mỗi dòng ghi đoạn trong file mà giá trị được đọc ra. Dòng “Không chắc” nên được kiểm
              tra lại.
            </p>
            <div style={{ overflowX: "auto" }}>
              <table className="preset-table" aria-label="Kiểu chữ đã đọc">
                <thead>
                  <tr>
                    <th>Vai trò</th>
                    <th>Nguồn trong file</th>
                    {NUMERIC_COLUMNS.map((column) => (
                      <th key={column.key}>{column.label}</th>
                    ))}
                    <th>Chữ hoa</th>
                    <th>Căn lề</th>
                    <th>Đậm</th>
                    <th>Nghiêng</th>
                  </tr>
                </thead>
                <tbody>
                  {styleRows.map(({ role, style, bucket }) => {
                    const source = evidence[`core.styles.${role}`] ?? evidence[`advanced.styles.${role}`];
                    const uncertain = flagsByRole[role];
                    return (
                      <tr key={`${bucket}-${role}`}>
                        <td>
                          <strong>{roleLabel(role)}</strong>
                          <div className="preset-muted">{role}</div>
                        </td>
                        <td>
                          {source?.kind === "manual" ? (
                            <span className="preset-chip">Nhập thủ công</span>
                          ) : (
                            <>
                              <span className="preset-chip">DOCX</span>
                              {uncertain && (
                                <span className="preset-chip preset-chip-llm" title={uncertain.join(" ")}>
                                  Không chắc
                                </span>
                              )}
                              {source?.review === "edited" && (
                                <span className="preset-chip">Đã sửa</span>
                              )}
                              <div className="preset-muted">
                                {source?.quote ? `“${source.quote.slice(0, 50)}”` : "—"}
                              </div>
                            </>
                          )}
                        </td>
                        {NUMERIC_COLUMNS.map((column) => (
                          <td key={column.key}>
                            <input
                              className="preset-input-sm"
                              type="number"
                              step={column.step}
                              aria-label={`${roleLabel(role)} – ${column.label}`}
                              value={(style[column.key] as number | undefined) ?? ""}
                              onChange={(event) =>
                                patchStyle(
                                  role,
                                  {
                                    [column.key]:
                                      event.target.value === "" ? undefined : Number(event.target.value),
                                  },
                                  bucket,
                                )
                              }
                            />
                          </td>
                        ))}
                        <td>
                          <select
                            aria-label={`${roleLabel(role)} – Chữ hoa`}
                            value={style.case ?? "normal"}
                            onChange={(event) => patchStyle(role, { case: event.target.value }, bucket)}
                          >
                            {Object.entries(CASE_LABELS).map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            aria-label={`${roleLabel(role)} – Căn lề`}
                            value={style.align ?? "left"}
                            onChange={(event) => patchStyle(role, { align: event.target.value }, bucket)}
                          >
                            {Object.entries(ALIGN_LABELS).map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${roleLabel(role)} – Đậm`}
                            checked={Boolean(style.bold)}
                            onChange={(event) => patchStyle(role, { bold: event.target.checked }, bucket)}
                          />
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${roleLabel(role)} – Nghiêng`}
                            checked={Boolean(style.italic)}
                            onChange={(event) => patchStyle(role, { italic: event.target.checked }, bucket)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {imported.missing_roles.filter((role) => !(role in core.styles)).length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div className="preset-title">Chưa tìm thấy trong file</div>
                <p className="preset-muted">
                  {baseId === NO_BASE
                    ? "Không có preset gốc, các vai trò này sẽ không có kiểu chữ riêng. Bạn có thể thêm thủ công."
                    : "Các vai trò này sẽ kế thừa từ preset gốc. Bạn vẫn có thể thêm thủ công."}
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {imported.missing_roles
                    .filter((role) => !(role in core.styles))
                    .map((role) => (
                      <button
                        key={role}
                        type="button"
                        className="fapp-btn fapp-btn-sm"
                        onClick={() => addManualRole(role)}
                      >
                        + {roleLabel(role)}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>

          <div className="fapp-card">
            <div className="preset-title">Quy tắc chưa hỗ trợ</div>
            <ul className="preset-outline">
              {imported.unsupported.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <div className="fapp-card">
            <div className="preset-title">Dựng thử</div>
            <label className="preset-field" style={{ maxWidth: 280 }}>
              <span>Loại văn bản</span>
              <select
                aria-label="Loại văn bản dựng thử"
                value={activeTypeKey}
                onChange={(event) => setTypeKey(event.target.value)}
              >
                {typeKeys.map((key) => (
                  <option key={key} value={key}>
                    {DOCUMENT_TYPE_LABELS[key] ?? key}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ marginTop: 12 }}>
              <PresetPreview draft={draft} documentTypeKey={activeTypeKey} orgConstants={{}} />
            </div>
          </div>

          {error && (
            <div role="alert" className="preset-error">
              <p style={{ margin: 0 }}>{error}</p>
              {issues.length > 0 && (
                <ul>
                  {issues.map((issue) => (
                    <li key={`${issue.path}-${issue.message}`}>
                      <code>{issue.path}</code>: {issue.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div>
            <button className="fapp-btn fapp-btn-primary" type="submit" disabled={saving || !name.trim()}>
              {saving ? "Đang lưu…" : "Lưu preset vào thư viện"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
