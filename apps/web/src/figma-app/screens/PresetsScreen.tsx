import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listAvailablePresets } from '../../features/template-authoring/api';
import type { FormattingPresetOption } from '../../features/template-authoring/formGeneration';

export function PresetsScreen() {
  const [presets, setPresets] = useState<FormattingPresetOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void listAvailablePresets().then(
      (items) => { if (active) setPresets(items); },
      (failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'Không thể tải preset.');
      },
    );
    return () => { active = false; };
  }, []);

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!presets && !error && <p role="status">Đang tải preset…</p>}
      {presets?.length === 0 && <p>Chưa có preset nào khả dụng.</p>}
      {presets?.map((preset) => (
        <section key={preset.id} className="fapp-card">
          <h2>{preset.name} · v{preset.version}</h2>
          {preset.document_type_keys.includes('to_trinh') ? (
            <Link to={`/app/forms/new?preset=${preset.id}`} className="fapp-btn fapp-btn-primary">
              Tạo tờ trình từ preset
            </Link>
          ) : (
            <p>Chưa hỗ trợ tạo mẫu biểu từ preset này.</p>
          )}
        </section>
      ))}
    </>
  );
}
