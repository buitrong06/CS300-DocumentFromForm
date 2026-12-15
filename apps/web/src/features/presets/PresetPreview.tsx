import { useEffect, useMemo, useState } from "react";

import { ApiError } from "../../shared/api/http";
import { previewDraftPreset, previewPresetDocumentType } from "../template-authoring/api";
import type {
  PresetCoreValues,
  PresetPreview as PresetPreviewData,
} from "../template-authoring/formGeneration";
import "./presets.css";

/** Values still under review (UC-A01): rendered on top of an optional base preset. */
export interface DraftPresetSource {
  baseId: number | null;
  core: PresetCoreValues;
  advanced: Record<string, unknown>;
}

interface PresetPreviewProps {
  presetId?: number;
  draft?: DraftPresetSource;
  documentTypeKey: string;
  orgConstants: Record<string, string>;
  /** Wait before re-rendering so typing in the constants does not call the API per key. */
  debounceMs?: number;
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "Không thể tải bản xem trước.";
}

/** Server-rendered preview of one preset document type; nothing is saved. */
export function PresetPreview({
  presetId,
  draft,
  documentTypeKey,
  orgConstants,
  debounceMs = 350,
}: PresetPreviewProps) {
  const [preview, setPreview] = useState<PresetPreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const constantsKey = JSON.stringify(orgConstants);
  const draftKey = JSON.stringify(draft ?? null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const constants = JSON.parse(constantsKey) as Record<string, string>;
      const parsedDraft = JSON.parse(draftKey) as DraftPresetSource | null;
      const request = parsedDraft
        ? previewDraftPreset({
            base_preset_id: parsedDraft.baseId,
            core: parsedDraft.core,
            advanced: parsedDraft.advanced,
            document_type_key: documentTypeKey,
            org_constants: constants,
          })
        : previewPresetDocumentType(presetId ?? 0, documentTypeKey, constants);
      request
        .then((loaded) => {
          if (!active) return;
          setError(null);
          setPreview(loaded);
        })
        .catch((cause: unknown) => active && setError(messageOf(cause)));
    }, debounceMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [presetId, draftKey, documentTypeKey, constantsKey, debounceMs]);

  const markup = useMemo(() => ({ __html: preview?.html ?? "" }), [preview?.html]);
  const current = preview?.document_type_key === documentTypeKey;

  if (error) {
    return (
      <p className="preset-error" role="alert">
        {error}
      </p>
    );
  }
  if (!preview || !current) return <p className="preset-muted">Đang dựng bản xem trước…</p>;
  return (
    <div
      className="preset-paper"
      role="img"
      aria-label={`Bản xem trước mẫu ${documentTypeKey}`}
      dangerouslySetInnerHTML={markup}
    />
  );
}
