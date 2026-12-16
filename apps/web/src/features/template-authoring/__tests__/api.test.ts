import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createPresetTemplate,
  getPresetDetail,
  importPresetDocx,
  previewDraftPreset,
  savePreset,
  getTemplateSourcePreview,
  previewPresetDocumentType,
  listAvailablePresets,
  normalizeTemplatePageFont,
  publishTemplate,
  saveTemplateReview,
  setTemplateCompliancePreset,
  uploadTemplate,
} from "../api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("canonical Template authoring API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uploads DOCX to the canonical Template endpoint", async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ id: 7 }, 201));
    vi.stubGlobal("fetch", fetch);

    await uploadTemplate(
      new File(["DOCX"], "mau.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );

    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/templates/uploaded-docx",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Filename": "mau.docx" }),
      }),
    );
  });

  it("passes an optional preset id when uploading a DOCX for compliance", async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ id: 9 }, 201));
    vi.stubGlobal("fetch", fetch);

    await uploadTemplate(new File(["DOCX"], "mau.docx"), { presetId: 4 });

    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/templates/uploaded-docx?preset_id=4",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("attaches a compliance preset and normalizes page setup on the template", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: 7, compliance: null }))
      .mockResolvedValueOnce(jsonResponse({ id: 7, compliance: { deviations: [] } }));
    vi.stubGlobal("fetch", fetch);

    await setTemplateCompliancePreset(7, null);
    await normalizeTemplatePageFont(7);

    expect(fetch.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual([
      [
        "http://localhost:8000/api/templates/7/compliance-preset",
        "PUT",
        JSON.stringify({ preset_id: null }),
      ],
      ["http://localhost:8000/api/templates/7/normalize-page-font", "POST", undefined],
    ]);
  });

  it("percent-encodes a Vietnamese filename so the browser accepts the header", async () => {
    // Building real Headers reproduces the browser rule that a plain fetch mock skips.
    const fetch = vi.fn((_url: string, init: RequestInit) => {
      const sent = new Headers(init.headers).get("X-Filename");
      return Promise.resolve(jsonResponse({ id: 8, sent }, 201));
    });
    vi.stubGlobal("fetch", fetch);
    const filename = "Mẫu tờ trình đề nghị (số 1).docx";

    const result = (await uploadTemplate(new File(["DOCX"], filename))) as unknown as {
      sent: string;
    };

    expect(result.sent).toBe(encodeURIComponent(filename));
    expect(decodeURIComponent(result.sent)).toBe(filename);
  });

  it("uses canonical review, preset, publication, and preview routes", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{ id: 1, name: "ND30" }]))
      .mockResolvedValueOnce(jsonResponse({ id: 2 }, 201))
      .mockResolvedValueOnce(jsonResponse({ id: 2 }))
      .mockResolvedValueOnce(jsonResponse({ id: 2 }))
      .mockResolvedValueOnce(new Response("<article>preview</article>"));
    vi.stubGlobal("fetch", fetch);

    await listAvailablePresets();
    await createPresetTemplate({
      preset_id: 1,
      document_type_key: "to_trinh",
      name: "Tờ trình",
      org_constants: { issuing_org: "Khoa CNTT" },
    });
    await saveTemplateReview(2, 1, []);
    await publishTemplate(2);
    await getTemplateSourcePreview(2);

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "http://localhost:8000/api/presets",
      "http://localhost:8000/api/templates/from-preset",
      "http://localhost:8000/api/templates/2/field-review",
      "http://localhost:8000/api/templates/2/publish",
      "http://localhost:8000/api/templates/2/source-preview",
    ]);
  });

  it("reads preset detail and previews one document type without saving", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: 3 }))
      .mockResolvedValueOnce(jsonResponse({ document_type_key: "cong_van", html: "", fields: [] }));
    vi.stubGlobal("fetch", fetch);

    await getPresetDetail(3);
    await previewPresetDocumentType(3, "cong_van", { issuing_org: "Khoa CNTT" });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "http://localhost:8000/api/presets/3",
      "http://localhost:8000/api/presets/3/preview",
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body as string)).toEqual({
      document_type_key: "cong_van",
      org_constants: { issuing_org: "Khoa CNTT" },
    });
  });


  it("uploads a sample DOCX for preset import and saves the reviewed preset", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ filename: "mau.docx" }))
      .mockResolvedValueOnce(jsonResponse({ id: 4 }))
      .mockResolvedValueOnce(jsonResponse({ document_type_key: "quyet_dinh", html: "", fields: [] }));
    vi.stubGlobal("fetch", fetch);
    const file = new File(["x"], "Mẫu quyết định.docx");
    const core = { page: { margin: {} }, font: {}, styles: {} };

    await importPresetDocx(file);
    await savePreset({ name: "A", base_preset_id: null, core, advanced: {}, evidence: {} });
    await previewDraftPreset({
      base_preset_id: 1,
      core,
      advanced: {},
      document_type_key: "quyet_dinh",
      org_constants: {},
    });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "http://localhost:8000/api/presets/import",
      "http://localhost:8000/api/presets",
      "http://localhost:8000/api/presets/draft-preview",
    ]);
    expect(fetch.mock.calls[0][1].headers["X-Filename"]).toBe(
      encodeURIComponent("Mẫu quyết định.docx"),
    );
    expect(fetch.mock.calls[0][1].body).toBe(file);
    expect(JSON.parse(fetch.mock.calls[1][1].body as string).name).toBe("A");
  });

});
