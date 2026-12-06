import { useState } from "react";

import type { EntityId } from "../../shared/api/contracts";
import { MockBadge, MockError, MockLoading, MockNote } from "../../shared/demo/MockBadge";
import { useMockData, type MockEnvelope } from "../../shared/demo/mockData";
import { applySelection, type ApplyMode, type ApplyState } from "./applyState";

interface MockApplySource {
  submission_id: number;
  label: string;
  approved_at: string;
  field_keys: string[];
}

interface MockTargetField {
  field_key: string;
  label: string;
}

export interface MockApplyOptions extends MockEnvelope {
  sources: MockApplySource[];
  target_fields: MockTargetField[];
}

const APPLY_MODES: Array<{ value: ApplyMode; label: string }> = [
  { value: "direct", label: "Ghi đè" },
  { value: "combine", label: "Gộp" },
  { value: "rewrite", label: "Viết lại" },
];

/** Demo body for `ApplyTab` (Owner: TV5 in the real slice). */
export function ApplyTabMock({ taskId }: { taskId: EntityId }) {
  const { data, loading, error } = useMockData<MockApplyOptions>(
    `/api/tasks/${taskId}/apply-options`,
  );
  const [state, setState] = useState<ApplyState>({ targetValues: {}, provenance: [] });
  const [selectedSources, setSelectedSources] = useState<number[]>([]);
  const [chosenField, setChosenField] = useState("");
  const [mode, setMode] = useState<ApplyMode>("direct");
  const [note, setNote] = useState<string | null>(null);

  const fieldKey = chosenField || data?.target_fields[0]?.field_key || "";

  function toggleSource(submissionId: number): void {
    setSelectedSources((previous) =>
      previous.includes(submissionId)
        ? previous.filter((id) => id !== submissionId)
        : [...previous, submissionId],
    );
  }

  function handleApply(): void {
    const value = state.targetValues[fieldKey] ?? "";
    try {
      setState(
        applySelection(state, {
          submissionIds: selectedSources,
          fieldKey,
          mode,
          value: value === "" ? "15000000" : value,
        }),
      );
      setNote(null);
    } catch (caught: unknown) {
      setNote(
        caught instanceof Error && caught.message === "NO_SOURCE"
          ? "Chọn ít nhất một bài nộp đã duyệt trước khi tích hợp."
          : "Chọn trường đích trước khi tích hợp.",
      );
    }
  }

  return (
    <section aria-label="Tích hợp kết quả">
      <div className="fapp-toolbar">
        <h2>Tích hợp kết quả cho công việc #{taskId}</h2>
        <MockBadge label={data?.mock_label} />
      </div>
      <MockNote>
        Kết quả tích hợp chỉ nằm trong bộ nhớ của trang minh hoạ; không ghi vào bản nháp thật.
      </MockNote>

      {loading && <MockLoading />}
      {error && <MockError message={error} />}
      {note && <p role="alert">{note}</p>}

      {data && (
        <>
          <div className="fapp-card">
            <h3 className="fapp-section-title">Nguồn đã duyệt</h3>
            <ul className="fapp-row-list">
              {data.sources.map((source) => (
                <li className="fapp-row-item" key={source.submission_id}>
                  <label className="fapp-switch">
                    <input
                      type="checkbox"
                      checked={selectedSources.includes(source.submission_id)}
                      onChange={() => toggleSource(source.submission_id)}
                    />
                    <span>{source.label}</span>
                  </label>
                  <span className="fapp-chip fapp-chip-green">
                    Duyệt {new Date(source.approved_at).toLocaleDateString("vi-VN")}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="fapp-card" style={{ marginTop: 12 }}>
            <div className="fapp-toolbar">
              <label className="fapp-field-label" htmlFor="apply-target-field">
                Trường đích
              </label>
              <select
                id="apply-target-field"
                className="fapp-input"
                value={fieldKey}
                onChange={(event) => setChosenField(event.target.value)}
              >
                {data.target_fields.map((field) => (
                  <option key={field.field_key} value={field.field_key}>
                    {field.label}
                  </option>
                ))}
              </select>

              <label className="fapp-field-label" htmlFor="apply-mode">
                Cách tích hợp
              </label>
              <select
                id="apply-mode"
                className="fapp-input"
                value={mode}
                onChange={(event) => setMode(event.target.value as ApplyMode)}
              >
                {APPLY_MODES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="fapp-btn fapp-btn-primary"
                disabled={selectedSources.length === 0}
                onClick={handleApply}
              >
                Tích hợp
              </button>
            </div>
            <p className="fapp-section-help">
              Giá trị hiện tại: {state.targetValues[fieldKey] || "(trống)"}
            </p>
          </div>

          <div className="fapp-card" style={{ marginTop: 12 }}>
            <h3 className="fapp-section-title">Lịch sử tích hợp</h3>
            {state.provenance.length === 0 ? (
              <p className="fapp-section-help">Chưa có lần tích hợp nào.</p>
            ) : (
              <table className="fapp-table">
                <thead>
                  <tr>
                    <th scope="col">Thời điểm</th>
                    <th scope="col">Trường</th>
                    <th scope="col">Cách</th>
                    <th scope="col">Trước</th>
                    <th scope="col">Sau</th>
                  </tr>
                </thead>
                <tbody>
                  {state.provenance.map((entry) => (
                    <tr key={`${entry.at}-${entry.field_key}`}>
                      <td>{new Date(entry.at).toLocaleTimeString("vi-VN")}</td>
                      <td>{entry.field_key}</td>
                      <td>{entry.mode}</td>
                      <td>{entry.value_before || "(trống)"}</td>
                      <td>{entry.value_after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </section>
  );
}
