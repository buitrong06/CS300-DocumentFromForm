import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonDetail } from "../../shared/ui";
import { getPresetDetail } from "../template-authoring/api";
import type { PresetDetail, PresetDocumentType } from "../template-authoring/formGeneration";
import {
  CHECK_AT_LABELS,
  describeStyle,
  FIELD_TYPE_LABELS,
  MARGIN_LABELS,
} from "./presetFormat";
import { PresetPreview } from "./PresetPreview";
import "./presets.css";

type TabId = "page" | "styles" | "rules" | "types" | "checks";

const TABS: { id: TabId; label: string }[] = [
  { id: "page", label: "Trang và phông chữ" },
  { id: "styles", label: "Kiểu chữ" },
  { id: "rules", label: "Đường kẻ và quy tắc" },
  { id: "types", label: "Loại văn bản" },
  { id: "checks", label: "Tự kiểm tra" },
];

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "Không thể tải chi tiết preset.";
}

function Stat({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="preset-stat">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PageTab({ preset }: { preset: PresetDetail }) {
  const margin = preset.page.margin ?? {};
  const allowed = preset.page.margin_allowed ?? {};
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <dl className="preset-grid">
        <Stat term="Khổ giấy">{preset.page.size ?? "—"}</Stat>
        <Stat term="Hướng giấy">
          {preset.page.orientation === "landscape" ? "Ngang" : "Dọc"}
        </Stat>
        <Stat term="Phông chữ">{preset.font.family ?? "—"}</Stat>
        <Stat term="Bảng mã">{preset.font.encoding ?? "—"}</Stat>
        <Stat term="Màu chữ">{preset.font.color ? `#${preset.font.color}` : "—"}</Stat>
      </dl>
      <table className="preset-table" aria-label="Lề trang">
        <thead>
          <tr>
            <th>Lề</th>
            <th>Giá trị</th>
            <th>Được phép</th>
          </tr>
        </thead>
        <tbody>
          {Object.keys(MARGIN_LABELS).map((edge) => (
            <tr key={edge}>
              <td>{MARGIN_LABELS[edge]}</td>
              <td>{margin[edge] !== undefined ? `${margin[edge]} mm` : "—"}</td>
              <td>
                {allowed[edge] ? `${allowed[edge][0]}–${allowed[edge][1]} mm` : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StylesTab({ preset }: { preset: PresetDetail }) {
  return (
    <table className="preset-table" aria-label="Kiểu chữ từng thành phần">
      <thead>
        <tr>
          <th>Thành phần</th>
          <th>Cỡ chữ</th>
          <th>Kiểu</th>
          <th>Căn lề và khoảng cách</th>
        </tr>
      </thead>
      <tbody>
        {preset.styles.map((style) => {
          const described = describeStyle(style.properties);
          return (
            <tr key={`${style.tier}-${style.role}`}>
              <td>
                {style.label} <span className="preset-muted">({style.role})</span>
              </td>
              <td>{described.size}</td>
              <td>{described.look}</td>
              <td>{described.layout}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function RulesTab({ preset }: { preset: PresetDetail }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <section>
        <h3 className="preset-title">Đường kẻ và khung</h3>
        <table className="preset-table" aria-label="Đường kẻ">
          <tbody>
            {preset.decorations.map((rule) => (
              <tr key={rule.role}>
                <td>{rule.label}</td>
                <td>{rule.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3 className="preset-title">Quy tắc chữ, dấu câu và mẫu chuỗi</h3>
        <p className="preset-muted">
          Các quy tắc này được kiểm tra tự động khi điền văn bản; vi phạm sẽ chặn xuất bản cuối.
        </p>
        <table className="preset-table" aria-label="Quy tắc chữ và dấu câu">
          <tbody>
            {preset.format_rules.map((rule) => (
              <tr key={`${rule.role}-${rule.label}`}>
                <td>{rule.label}</td>
                <td>{rule.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function TypeDetail({ preset, type }: { preset: PresetDetail; type: PresetDocumentType }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="preset-card-row">
        <div>
          <div className="preset-title">{type.name}</div>
          <p className="preset-muted">
            {type.key}
            {type.abbr ? ` · ký hiệu ${type.abbr}` : ""}
          </p>
        </div>
        <Link
          className="app-btn app-btn-primary"
          to={`/app/forms/new?preset=${preset.id}&type=${encodeURIComponent(type.key)}`}
        >
          Tạo Mẫu biểu từ loại này
        </Link>
      </div>
      <div className="preset-columns">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <section>
            <h3 className="preset-title">Cấu trúc văn bản</h3>
            <ol className="preset-outline">
              {type.outline.map((item, index) => (
                <li key={`${item.role}-${index}`}>
                  {item.label}: <code>{item.text}</code>
                </li>
              ))}
            </ol>
          </section>
          <section>
            <h3 className="preset-title">Các trường cần điền ({type.fields.length})</h3>
            <table className="preset-table" aria-label="Các trường cần điền">
              <thead>
                <tr>
                  <th>Trường</th>
                  <th>Kiểu</th>
                  <th>Quy cách</th>
                </tr>
              </thead>
              <tbody>
                {type.fields.map((field) => (
                  <tr key={field.key}>
                    <td>
                      {field.label}{" "}
                      {field.required && (
                        <span className="preset-chip preset-chip-required">Bắt buộc</span>
                      )}
                    </td>
                    <td>{FIELD_TYPE_LABELS[field.type] ?? field.type}</td>
                    <td>{field.format_description ?? field.instruction ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {type.noi_nhan_defaults.length > 0 && (
            <p className="preset-muted">
              Nơi nhận gợi ý của loại này: {type.noi_nhan_defaults.join(" ")}
            </p>
          )}
        </div>
        <section>
          <h3 className="preset-title">Xem trước mẫu</h3>
          <PresetPreview presetId={preset.id} documentTypeKey={type.key} orgConstants={{}} />
        </section>
      </div>
    </div>
  );
}

function TypesTab({ preset }: { preset: PresetDetail }) {
  const [selectedKey, setSelectedKey] = useState(preset.document_types[0]?.key ?? "");
  const selected = preset.document_types.find((item) => item.key === selectedKey);
  return (
    <div className="preset-split">
      <div className="preset-type-list" role="group" aria-label="Loại văn bản">
        {preset.document_types.map((type) => (
          <button
            key={type.key}
            type="button"
            className="preset-type-btn"
            aria-pressed={type.key === selectedKey}
            onClick={() => setSelectedKey(type.key)}
          >
            {type.name}
          </button>
        ))}
      </div>
      {selected ? <TypeDetail preset={preset} type={selected} /> : <p>Chưa có loại văn bản.</p>}
    </div>
  );
}

function ChecksTab({ preset }: { preset: PresetDetail }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <section>
        <h3 className="preset-title">Tiêu chí kiểm tra nội dung (AI, chỉ là cảnh báo)</h3>
        <p className="preset-muted">
          Không chặn xuất bản; mỗi cảnh báo kèm trích dẫn nguyên văn từ nội dung bạn nhập.
        </p>
        <table className="preset-table" aria-label="Tiêu chí kiểm tra ngữ nghĩa">
          <tbody>
            {preset.semantic_criteria.map((item) => (
              <tr key={item.id}>
                <td>
                  <span className="preset-chip preset-chip-llm">
                    {CHECK_AT_LABELS[item.check_at] ?? item.check_at}
                  </span>
                </td>
                <td>{item.criterion}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3 className="preset-title">Mục tự kiểm tra</h3>
        <p className="preset-muted">Hệ thống không kiểm tra tự động, bạn tự rà soát trước khi ký.</p>
        <ul className="preset-outline">
          {preset.manual_checks.map((item) => (
            <li key={item.id}>{item.note}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Everything a preset defines, so a creator knows what a generated Template will contain. */
export function PresetDetailPage() {
  const { presetId } = useParams();
  const personaRevision = useDevPersonaRevision();
  const [preset, setPreset] = useState<PresetDetail | null>(null);
  const [error, setError] = useState<{ presetId: number; message: string } | null>(null);
  const [tab, setTab] = useState<TabId>("types");

  const id = Number(presetId);
  const invalidId = !Number.isInteger(id) || id <= 0;

  useEffect(() => {
    if (invalidId) return;
    let active = true;
    getPresetDetail(id)
      .then((loaded) => {
        if (!active) return;
        setPreset(loaded);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (active) setError({ presetId: id, message: messageOf(cause) });
      });
    return () => {
      active = false;
    };
  }, [id, invalidId, personaRevision]);

  const shownError = invalidId
    ? "Preset không hợp lệ."
    : error?.presetId === id
      ? error.message
      : null;
  if (shownError) {
    return (
      <div className="preset-page">
        <p className="preset-error" role="alert">
          {shownError}
        </p>
        <Link className="preset-link" to="/app/presets">
          ← Về thư viện preset
        </Link>
      </div>
    );
  }
  if (!preset || preset.id !== id) return <SkeletonDetail label="Đang tải preset…" />;

  return (
    <div className="preset-page">
      <div className="preset-card-row">
        <div>
          <Link className="app-back" to="/app/presets">
            ← Thư viện preset
          </Link>
          <h2 className="preset-title" style={{ fontSize: 20, marginTop: 6 }}>
            {preset.name}
          </h2>
          <div className="preset-muted">
            <div>{preset.slug}</div>
            <div>
              Phiên bản {preset.version} ({preset.is_builtin ? "có sẵn" : "của bạn"})
            </div>
          </div>
        </div>
        <Link className="app-btn app-btn-primary" to={`/app/forms/new?preset=${preset.id}`}>
          Tạo Mẫu biểu từ preset
        </Link>
      </div>
      <div className="preset-tabs" role="tablist" aria-label="Chi tiết preset">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            className="preset-tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="app-card" role="tabpanel">
        {tab === "page" && <PageTab preset={preset} />}
        {tab === "styles" && <StylesTab preset={preset} />}
        {tab === "rules" && <RulesTab preset={preset} />}
        {tab === "types" && <TypesTab preset={preset} />}
        {tab === "checks" && <ChecksTab preset={preset} />}
      </div>
    </div>
  );
}
