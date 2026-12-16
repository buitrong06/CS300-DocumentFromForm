import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { listAvailablePresets } from "../template-authoring/api";
import type { FormattingPresetOption } from "../template-authoring/formGeneration";
import "./presets.css";

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "Không thể tải danh sách preset.";
}

/** Library of the FormattingPresets the current user can build Templates from. */
export function PresetsPage() {
  const [presets, setPresets] = useState<FormattingPresetOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listAvailablePresets()
      .then((loaded) => active && setPresets(loaded))
      .catch((cause: unknown) => active && setError(messageOf(cause)));
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <p className="preset-error" role="alert">
        {error}
      </p>
    );
  }
  if (!presets) return <p role="status">Đang tải preset…</p>;

  return (
    <div className="preset-page">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div>
        <div className="fapp-section-title">Preset định dạng</div>
        <p className="fapp-section-help">
          Mỗi preset quy định trang, phông chữ, kiểu chữ và các loại văn bản. Mở chi tiết để xem
          từng quy cách và bản xem trước trước khi tạo Mẫu biểu.
        </p>
        </div>
        <div>
          <Link className="preset-link" to="/app/presets/import">
            + Import preset từ DOCX mẫu
          </Link>
        </div>
      </div>
      {presets.length === 0 ? (
        <div className="fapp-card">
          Chưa có preset nào khả dụng.{" "}
          <Link className="preset-link" to="/app/presets/import">
            Import preset từ DOCX mẫu
          </Link>
        </div>
      ) : (
        presets.map((preset) => (
          <div key={preset.id} className="fapp-card preset-card-row">
            <div style={{ minWidth: 260 }}>
              <div className="preset-title">{preset.name}</div>
              <p className="preset-muted">
                {preset.slug} · phiên bản {preset.version}
              </p>
            </div>
            <div className="preset-muted">{preset.document_type_keys.length} loại văn bản</div>
            <div style={{ display: "flex", gap: 16 }}>
              <Link className="preset-link" to={`/app/presets/${preset.id}`}>
                Xem chi tiết →
              </Link>
              <Link className="preset-link" to={`/app/forms/new?preset=${preset.id}`}>
                Tạo Mẫu biểu
              </Link>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
