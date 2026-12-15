from __future__ import annotations

import io
from pathlib import Path
from typing import cast

import boto3
import pytest
from botocore.exceptions import ClientError
from botocore.stub import Stubber
from google.api_core.exceptions import NotFound as GCSNotFound
from pydantic import ValidationError

import app.shared.storage as storage_module
from app.core.config import Settings
from app.shared.storage import (
    GCSObjectStore,
    LocalObjectStore,
    ObjectNotFoundError,
    R2ObjectStore,
    S3ClientProtocol,
    coerce_object_store,
    get_object_store,
)


def test_local_object_store_roundtrip_and_missing_key(tmp_path: Path) -> None:
    store = LocalObjectStore(tmp_path)
    key = "render-snapshots/sample.pdf"

    assert store.exists(key) is False
    store.put_bytes(key, b"%PDF-1.7-first", content_type="application/pdf")
    assert store.exists(key) is True
    assert store.get_bytes(key) == b"%PDF-1.7-first"

    store.put_bytes(key, b"%PDF-1.7-updated", content_type="application/pdf")
    assert store.get_bytes(key) == b"%PDF-1.7-updated"

    store.delete(key)
    assert store.exists(key) is False
    store.delete(key)  # idempotent when missing

    with pytest.raises(ObjectNotFoundError) as exc_info:
        store.get_bytes(key)
    assert isinstance(exc_info.value, FileNotFoundError)


@pytest.mark.parametrize(
    "bad_key",
    [
        "",
        "/absolute/path.pdf",
        "../escape.pdf",
        "nested/../../escape.pdf",
        "nested//empty.pdf",
        "windows\\slash.pdf",
        "C:drive.pdf",
    ],
)
def test_storage_rejects_unsafe_keys(tmp_path: Path, bad_key: str) -> None:
    store = LocalObjectStore(tmp_path)
    with pytest.raises(ValueError, match="Invalid storage_key"):
        store.put_bytes(bad_key, b"data", content_type="application/octet-stream")


def test_r2_object_store_s3_protocol_with_botocore_stubber() -> None:
    raw_client = boto3.client(
        "s3",
        endpoint_url="https://account123.r2.cloudflarestorage.com",
        aws_access_key_id="test-key",
        aws_secret_access_key="test-secret",
        region_name="auto",
    )
    store = R2ObjectStore(bucket="docfill-artifacts", client=cast(S3ClientProtocol, raw_client))
    key = "template-sources/abc.docx"
    payload = b"PK\x03\x04fake-docx"
    content_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

    with Stubber(raw_client) as stubber:
        stubber.add_response(
            "put_object",
            {"ETag": '"etag-1"'},
            {
                "Bucket": "docfill-artifacts",
                "Key": key,
                "Body": payload,
                "ContentType": content_type,
            },
        )
        stubber.add_response(
            "head_object",
            {"ContentLength": len(payload)},
            {"Bucket": "docfill-artifacts", "Key": key},
        )
        stubber.add_response(
            "get_object",
            {"Body": io.BytesIO(payload)},
            {"Bucket": "docfill-artifacts", "Key": key},
        )
        stubber.add_client_error(
            "head_object",
            service_error_code="404",
            service_message="Not Found",
            http_status_code=404,
            expected_params={"Bucket": "docfill-artifacts", "Key": "render-snapshots/missing.pdf"},
        )
        stubber.add_client_error(
            "get_object",
            service_error_code="NoSuchKey",
            service_message="The specified key does not exist.",
            http_status_code=404,
            expected_params={"Bucket": "docfill-artifacts", "Key": "render-snapshots/missing.pdf"},
        )
        stubber.add_response(
            "delete_object",
            {},
            {"Bucket": "docfill-artifacts", "Key": key},
        )
        stubber.add_client_error(
            "get_object",
            service_error_code="AccessDenied",
            service_message="Access Denied",
            http_status_code=403,
            expected_params={"Bucket": "docfill-artifacts", "Key": key},
        )

        store.put_bytes(key, payload, content_type=content_type)
        assert store.exists(key) is True
        assert store.get_bytes(key) == payload
        assert store.exists("render-snapshots/missing.pdf") is False

        with pytest.raises(ObjectNotFoundError):
            store.get_bytes("render-snapshots/missing.pdf")

        store.delete(key)

        with pytest.raises(ClientError):
            store.get_bytes(key)


def test_settings_r2_validation_and_cached_store_factory(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="R2_ENDPOINT, R2_BUCKET"):
        Settings(
            _env_file=None,
            storage_backend="r2",
            r2_endpoint="",
            r2_bucket="",
            r2_access_key_id="",
            r2_secret_access_key="",
        )

    r2_settings_a = Settings(
        _env_file=None,
        storage_backend="r2",
        r2_endpoint="https://acc.r2.cloudflarestorage.com",
        r2_bucket="docfill-prod",
        r2_access_key_id="ak-1",
        r2_secret_access_key="sk-1",
    )
    r2_settings_b = Settings(
        _env_file=None,
        storage_backend="r2",
        r2_endpoint="https://acc.r2.cloudflarestorage.com",
        r2_bucket="docfill-prod",
        r2_access_key_id="ak-1",
        r2_secret_access_key="sk-1",
    )
    store_a = get_object_store(r2_settings_a)
    store_b = get_object_store(r2_settings_b)
    assert isinstance(store_a, R2ObjectStore)
    assert store_a is store_b

    local_settings = Settings(
        _env_file=None,
        storage_backend="local",
        storage_local_dir=str(tmp_path),
    )
    local_store = get_object_store(local_settings)
    assert isinstance(local_store, LocalObjectStore)
    assert isinstance(coerce_object_store(tmp_path), LocalObjectStore)
    assert coerce_object_store(local_store) is local_store


def test_gcs_object_store_and_settings_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValidationError, match="GCS_BUCKET must be set"):
        Settings(_env_file=None, storage_backend="gcs", gcs_bucket="")

    blobs: dict[str, tuple[bytes, str | None]] = {}

    class FakeBlob:
        def __init__(self, key: str) -> None:
            self._key = key

        def upload_from_string(
            self, data: bytes | str, *, content_type: str | None = None
        ) -> None:
            payload = data.encode("utf-8") if isinstance(data, str) else data
            blobs[self._key] = (payload, content_type)

        def download_as_bytes(self) -> bytes:
            entry = blobs.get(self._key)
            if entry is None:
                raise cast(type[Exception], GCSNotFound)("missing")
            return entry[0]

        def exists(self) -> bool:
            return self._key in blobs

        def delete(self) -> None:
            if self._key not in blobs:
                raise cast(type[Exception], GCSNotFound)("missing")
            blobs.pop(self._key, None)

    class FakeBucket:
        def blob(self, blob_name: str) -> FakeBlob:
            return FakeBlob(blob_name)

    store = GCSObjectStore(bucket=FakeBucket())
    key = "render-snapshots/gcs-test.pdf"
    assert store.exists(key) is False
    store.put_bytes(key, b"%PDF-1.7-gcs", content_type="application/pdf")
    assert store.exists(key) is True
    assert store.get_bytes(key) == b"%PDF-1.7-gcs"
    store.delete(key)
    store.delete(key)  # idempotent when missing
    with pytest.raises(ObjectNotFoundError):
        store.get_bytes(key)

    storage_module._cached_gcs_store.cache_clear()
    monkeypatch.setattr(
        GCSObjectStore,
        "from_default_credentials",
        classmethod(lambda cls, *, bucket_name: cls(bucket=FakeBucket())),
    )
    try:
        gcs_settings = Settings(_env_file=None, storage_backend="gcs", gcs_bucket="docfill-prod")
        assert get_object_store(gcs_settings) is get_object_store(gcs_settings)
    finally:
        storage_module._cached_gcs_store.cache_clear()


def test_safe_delete_object_logs_warning_and_does_not_raise(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class FailingStore:
        def put_bytes(self, storage_key: str, data: bytes, *, content_type: str) -> None:
            raise NotImplementedError

        def get_bytes(self, storage_key: str) -> bytes:
            raise NotImplementedError

        def exists(self, storage_key: str) -> bool:
            return False

        def delete(self, storage_key: str) -> None:
            raise RuntimeError(f"cannot delete {storage_key}")

    with caplog.at_level("WARNING"):
        storage_module.safe_delete_object(FailingStore(), "render-snapshots/orphan.pdf")

    assert "render-snapshots/orphan.pdf" in caplog.text
