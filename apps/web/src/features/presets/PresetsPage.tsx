import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError } from "../../shared/api/http";
import { useDevPersonaRevision } from "../../shared/api/useDevPersonaRevision";
import { SkeletonList } from "../../shared/ui";
import { listAvailablePresets } from "../template-authoring/api";
import type { FormattingPresetOption } from "../template-authoring/formGeneration";
import "./presets.css";

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "Không thể tải danh sách preset.";
}

/** Library of the FormattingPresets the current user can build Templates from. */
export function PresetsPage() {
  const personaRevision = useDevPersonaRevision();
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
  }, [personaRevision]);

  if (error) {
    return (
      <p className="preset-error" role="alert">
        {error}
      </p>
    );
  }
  if (!presets) return <SkeletonList rows={4} label="Đang tải preset…" />;

  return (
    <div className="preset-page">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div className="app-section-title" style={{ margin: 0 }}>Preset định dạng</div>
        <div>
          <Link className="app-btn app-btn-secondary" to="/app/presets/import">
            Import preset từ DOCX mẫu
          </Link>
        </div>
      </div>
      {presets.length === 0 ? (
        <div className="app-card">
          Chưa có preset nào khả dụng.{" "}
          <Link className="preset-link" to="/app/presets/import">
            Import preset từ DOCX mẫu
          </Link>
        </div>
      ) : (
        <div className="preset-list">
          {presets.map((preset) => (
            <article key={preset.id} className="app-card preset-spec-card">
              <div>
                <div className="preset-title">{preset.name}</div>
                <div className="preset-chip-row">
                  <span className="preset-chip">Số loại văn bản: {preset.document_type_keys.length}</span>
                  <span className="preset-chip">Phiên bản {preset.version}</span>
                </div>
                <div className="preset-slug" title={preset.slug}>
                  {preset.slug}
                </div>
              </div>
              <div className="preset-spec-actions">
                <Link className="app-btn app-btn-secondary app-btn-sm" to={`/app/presets/${preset.id}`}>
                  Xem chi tiết
                </Link>
                <Link className="app-btn app-btn-primary app-btn-sm" to={`/app/forms/new?preset=${preset.id}`}>
                  Tạo Mẫu biểu
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
