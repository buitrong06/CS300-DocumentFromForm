from __future__ import annotations

import io
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import quote
from zipfile import ZipFile

import pytest
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient

import app.modules.rendering.service as rendering_service
import app.shared.storage as storage_module
from app.core.config import Settings, get_settings
from app.main import app
from app.modules.templates.schemas import CandidateStatus
from app.modules.templates.store import DOCX_MEDIA_TYPE
from app.shared.storage import R2ObjectStore
from tests.pa04.test_drafts_and_exports import renderable_docx_with_marker


class InMemoryS3Client:
    """In-memory S3-compatible client implementing S3ClientProtocol for R2 workflow tests."""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], tuple[bytes, str]] = {}

    def put_object(
        self, *, Bucket: str, Key: str, Body: bytes, ContentType: str
    ) -> Mapping[str, Any]:
        self.objects[(Bucket, Key)] = (Body, ContentType)
        return {"ETag": '"in-memory-etag"'}

    def get_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]:
        entry = self.objects.get((Bucket, Key))
        if entry is None:
            raise ClientError(
                {
                    "Error": {"Code": "NoSuchKey", "Message": "The specified key does not exist."},
                    "ResponseMetadata": {"HTTPStatusCode": 404},
                },
                "GetObject",
            )
        payload, content_type = entry
        return {"Body": io.BytesIO(payload), "ContentType": content_type}

    def head_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]:
        entry = self.objects.get((Bucket, Key))
        if entry is None:
            raise ClientError(
                {
                    "Error": {"Code": "404", "Message": "Not Found"},
                    "ResponseMetadata": {"HTTPStatusCode": 404},
                },
                "HeadObject",
            )
        payload, content_type = entry
        return {"ContentLength": len(payload), "ContentType": content_type}

    def delete_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]:
        self.objects.pop((Bucket, Key), None)
        return {}


def test_full_template_preview_and_export_workflow_on_r2_storage(
    client: TestClient,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    s3_fake = InMemoryS3Client()
    local_unused_dir = tmp_path / "local-should-stay-empty"

    storage_module._cached_r2_store.cache_clear()
    monkeypatch.setattr(
        R2ObjectStore,
        "from_credentials",
        classmethod(lambda cls, **kwargs: cls(bucket=kwargs["bucket"], client=s3_fake)),
    )
    monkeypatch.setattr(
        rendering_service,
        "_run_render_service",
        lambda docx, settings: b"%PDF-1.7-r2-rendered-" + str(len(docx)).encode("ascii"),
    )

    def r2_settings() -> Settings:
        return Settings(
            _env_file=None,
            auth_dev_bypass=False,
            storage_backend="r2",
            storage_local_dir=str(local_unused_dir),
            r2_endpoint="https://test-account.r2.cloudflarestorage.com",
            r2_bucket="docfill-r2-test",
            r2_access_key_id="r2-ak",
            r2_secret_access_key="r2-sk",
            render_service_url="http://gotenberg.internal:3000",
        )

    overrides: dict[Any, Any] = app.dependency_overrides
    monkeypatch.setitem(overrides, get_settings, r2_settings)

    try:
        # 1. Upload DOCX template, preview HTML, review fields, test-fill, and publish
        source = renderable_docx_with_marker()
        created = client.post(
            "/api/templates/uploaded-docx",
            content=source,
            headers={"Content-Type": DOCX_MEDIA_TYPE, "X-Filename": quote("r2_template.docx")},
        )
        assert created.status_code == 201, created.text
        template = created.json()
        template_id = template["id"]

        source_preview = client.get(f"/api/templates/{template_id}/source-preview")
        assert source_preview.status_code == 200, source_preview.text
        assert "Ngày ký" in source_preview.text

        candidate = dict(template["review"]["candidates"][0])
        candidate["status"] = CandidateStatus.ACCEPTED
        candidate["rules"] = {**candidate["rules"], "required": True}
        field_key = candidate["id"]

        reviewed = client.put(
            f"/api/templates/{template_id}/field-review",
            json={"revision": template["review"]["revision"], "candidates": [candidate]},
        )
        assert reviewed.status_code == 200, reviewed.text

        filled_sample = client.post(
            f"/api/templates/{template_id}/test-fill",
            json={"values": {field_key: "2026-12-12"}},
        )
        assert filled_sample.status_code == 200, filled_sample.text

        published = client.post(f"/api/templates/{template_id}/publish")
        assert published.status_code == 200, published.text

        # 2. Create Draft, fill required field, render PDF preview, fetch snapshot, and export
        draft_res = client.post(
            f"/api/templates/{template_id}/drafts",
            json={"title": "Hồ sơ chạy trên R2"},
        )
        assert draft_res.status_code == 201, draft_res.text
        draft_id = draft_res.json()["draft"]["id"]

        saved = client.put(
            f"/api/drafts/{draft_id}",
            json={"expected_version": 1, "field_values": {field_key: "2026-12-12"}},
        )
        assert saved.status_code == 200, saved.text

        preview = client.post(
            f"/api/drafts/{draft_id}/renders/preview",
            json={"expected_version": 2},
        )
        assert preview.status_code == 200, preview.text
        preview_body = preview.json()

        downloaded_pdf = client.get(preview_body["content_url"])
        assert downloaded_pdf.status_code == 200
        assert downloaded_pdf.content.startswith(b"%PDF-1.7-r2-rendered-")

        exported_pdf = client.post(
            f"/api/drafts/{draft_id}/exports",
            json={"expected_version": 2, "format": "pdf", "purpose": "final_export"},
        )
        assert exported_pdf.status_code == 200
        # Canonical PDF reuse: final export shares the exact preview PDF bytes
        assert exported_pdf.content == downloaded_pdf.content

        exported_docx = client.post(
            f"/api/drafts/{draft_id}/exports",
            json={"expected_version": 2, "format": "docx", "purpose": "final_export"},
        )
        assert exported_docx.status_code == 200
        with ZipFile(io.BytesIO(exported_docx.content)) as archive:
            xml = archive.read("word/document.xml").decode("utf-8")
        assert "12/12/2026" in xml

        # 3. Stateless container proof: local storage folder was never created/touched
        assert not local_unused_dir.exists()
        stored_keys = {key for (bucket, key) in s3_fake.objects if bucket == "docfill-r2-test"}
        assert any(
            key.startswith("template-sources/") and key.endswith(".docx") for key in stored_keys
        )
        assert any(
            key.startswith("render-snapshots/") and key.endswith(".pdf") for key in stored_keys
        )
        assert any(
            key.startswith("render-snapshots/") and key.endswith(".docx") for key in stored_keys
        )
    finally:
        storage_module._cached_r2_store.cache_clear()
