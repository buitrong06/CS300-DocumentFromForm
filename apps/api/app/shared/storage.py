from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol, cast, runtime_checkable
from uuid import uuid4

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError
from google.api_core.exceptions import NotFound as GCSNotFound
from google.cloud import storage as gcs_storage

from app.core.config import Settings


class ObjectNotFoundError(FileNotFoundError):
    """Raised when a storage_key does not exist in the configured ObjectStore."""


logger = logging.getLogger(__name__)


def safe_delete_object(store: ObjectStore, storage_key: str) -> None:
    """Delete a stale or orphaned storage object without masking the primary error."""
    try:
        store.delete(storage_key)
    except Exception:
        logger.warning("Failed to delete storage object %s", storage_key, exc_info=True)


class S3BodyProtocol(Protocol):
    def read(self) -> bytes: ...


class S3ClientProtocol(Protocol):
    def put_object(
        self, *, Bucket: str, Key: str, Body: bytes, ContentType: str
    ) -> Mapping[str, Any]: ...

    def get_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]: ...

    def head_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]: ...

    def delete_object(self, *, Bucket: str, Key: str) -> Mapping[str, Any]: ...


@runtime_checkable
class ObjectStore(Protocol):
    """Backend-agnostic binary storage for template sources and render snapshots."""

    def put_bytes(self, storage_key: str, data: bytes, *, content_type: str) -> None: ...

    def get_bytes(self, storage_key: str) -> bytes: ...

    def exists(self, storage_key: str) -> bool: ...

    def delete(self, storage_key: str) -> None: ...


def _normalize_storage_key(storage_key: str) -> str:
    if not storage_key or "\\" in storage_key or storage_key.startswith("/"):
        raise ValueError(f"Invalid storage_key: {storage_key!r}")
    parts = storage_key.split("/")
    if any(part in {"", ".", ".."} or ":" in part for part in parts):
        raise ValueError(f"Invalid storage_key: {storage_key!r}")
    return storage_key


class LocalObjectStore:
    """Filesystem-backed ObjectStore for local development and CI."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir

    def _resolve(self, storage_key: str) -> Path:
        normalized = _normalize_storage_key(storage_key)
        root_abs = Path(os.path.abspath(self.root_dir))
        candidate = Path(os.path.abspath(root_abs / normalized))
        if not candidate.is_relative_to(root_abs):
            raise ValueError(f"storage_key escapes root_dir: {storage_key!r}")
        return candidate

    def put_bytes(self, storage_key: str, data: bytes, *, content_type: str) -> None:
        _ = content_type
        destination = self._resolve(storage_key)
        destination.parent.mkdir(parents=True, exist_ok=True)
        temp = destination.with_name(f"{destination.name}.tmp-{uuid4().hex}")
        try:
            temp.write_bytes(data)
            os.replace(temp, destination)
        finally:
            temp.unlink(missing_ok=True)

    def get_bytes(self, storage_key: str) -> bytes:
        target = self._resolve(storage_key)
        try:
            return target.read_bytes()
        except FileNotFoundError as exc:
            raise ObjectNotFoundError(f"Object not found: {storage_key}") from exc

    def exists(self, storage_key: str) -> bool:
        return self._resolve(storage_key).is_file()

    def delete(self, storage_key: str) -> None:
        self._resolve(storage_key).unlink(missing_ok=True)


def _is_not_found_client_error(exc: ClientError) -> bool:
    response = getattr(exc, "response", None)
    if not isinstance(response, Mapping):
        return False
    error_info = response.get("Error")
    code = str(error_info.get("Code", "")) if isinstance(error_info, Mapping) else ""
    metadata = response.get("ResponseMetadata")
    status_code = metadata.get("HTTPStatusCode") if isinstance(metadata, Mapping) else None
    return code in {"404", "NoSuchKey", "NotFound"} or status_code == 404


class R2ObjectStore:
    """Cloudflare R2 (S3-compatible) ObjectStore for stateless Cloud Run deployments."""

    def __init__(
        self,
        *,
        bucket: str,
        client: S3ClientProtocol,
    ) -> None:
        if not bucket.strip():
            raise ValueError("R2 bucket name must not be empty")
        self._bucket = bucket
        self._client = client

    @classmethod
    def from_credentials(
        cls,
        *,
        endpoint_url: str,
        bucket: str,
        access_key_id: str,
        secret_access_key: str,
    ) -> R2ObjectStore:
        s3_client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
            config=BotoConfig(
                connect_timeout=5,
                read_timeout=30,
                retries={"max_attempts": 2, "mode": "standard"},
                s3={"addressing_style": "path"},
            ),
        )
        return cls(bucket=bucket, client=cast(S3ClientProtocol, s3_client))

    def put_bytes(self, storage_key: str, data: bytes, *, content_type: str) -> None:
        normalized = _normalize_storage_key(storage_key)
        self._client.put_object(
            Bucket=self._bucket,
            Key=normalized,
            Body=data,
            ContentType=content_type,
        )

    def get_bytes(self, storage_key: str) -> bytes:
        normalized = _normalize_storage_key(storage_key)
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=normalized)
        except ClientError as exc:
            if _is_not_found_client_error(exc):
                raise ObjectNotFoundError(f"Object not found in R2: {normalized}") from exc
            raise
        body = cast(S3BodyProtocol, response["Body"])
        return body.read()

    def exists(self, storage_key: str) -> bool:
        normalized = _normalize_storage_key(storage_key)
        try:
            self._client.head_object(Bucket=self._bucket, Key=normalized)
            return True
        except ClientError as exc:
            if _is_not_found_client_error(exc):
                return False
            raise

    def delete(self, storage_key: str) -> None:
        normalized = _normalize_storage_key(storage_key)
        try:
            self._client.delete_object(Bucket=self._bucket, Key=normalized)
        except ClientError as exc:
            if _is_not_found_client_error(exc):
                return
            raise


class GCSBlobProtocol(Protocol):
    def upload_from_string(
        self, data: bytes | str, *, content_type: str | None = None
    ) -> None: ...

    def download_as_bytes(self) -> bytes: ...

    def exists(self) -> bool: ...

    def delete(self) -> None: ...


class GCSBucketProtocol(Protocol):
    def blob(self, blob_name: str) -> GCSBlobProtocol: ...


class GCSObjectStore:
    """Google Cloud Storage ObjectStore using IAM / Application Default Credentials."""

    def __init__(self, *, bucket: GCSBucketProtocol) -> None:
        self._bucket = bucket

    @classmethod
    def from_default_credentials(cls, *, bucket_name: str) -> GCSObjectStore:
        if not bucket_name.strip():
            raise ValueError("GCS bucket name must not be empty")
        client = gcs_storage.Client()
        return cls(bucket=cast(GCSBucketProtocol, client.bucket(bucket_name)))

    def put_bytes(self, storage_key: str, data: bytes, *, content_type: str) -> None:
        normalized = _normalize_storage_key(storage_key)
        self._bucket.blob(normalized).upload_from_string(data, content_type=content_type)

    def get_bytes(self, storage_key: str) -> bytes:
        normalized = _normalize_storage_key(storage_key)
        try:
            return self._bucket.blob(normalized).download_as_bytes()
        except GCSNotFound as exc:
            raise ObjectNotFoundError(f"Object not found in GCS: {normalized}") from exc

    def exists(self, storage_key: str) -> bool:
        normalized = _normalize_storage_key(storage_key)
        return bool(self._bucket.blob(normalized).exists())

    def delete(self, storage_key: str) -> None:
        normalized = _normalize_storage_key(storage_key)
        try:
            self._bucket.blob(normalized).delete()
        except GCSNotFound:
            return


def coerce_object_store(storage: Path | ObjectStore) -> ObjectStore:
    """Normalize a local root Path or an ObjectStore instance into an ObjectStore."""
    if isinstance(storage, Path):
        return LocalObjectStore(storage)
    return storage


@lru_cache(maxsize=4)
def _cached_r2_store(
    endpoint_url: str,
    bucket: str,
    access_key_id: str,
    secret_access_key: str,
) -> R2ObjectStore:
    return R2ObjectStore.from_credentials(
        endpoint_url=endpoint_url,
        bucket=bucket,
        access_key_id=access_key_id,
        secret_access_key=secret_access_key,
    )


@lru_cache(maxsize=4)
def _cached_gcs_store(bucket_name: str) -> GCSObjectStore:
    return GCSObjectStore.from_default_credentials(bucket_name=bucket_name)


def get_object_store(settings: Settings) -> ObjectStore:
    """Return the configured ObjectStore, reusing cloud HTTP connection pools across calls."""
    if settings.storage_backend == "r2":
        return _cached_r2_store(
            settings.r2_endpoint.strip(),
            settings.r2_bucket.strip(),
            settings.r2_access_key_id.strip(),
            settings.r2_secret_access_key.strip(),
        )
    if settings.storage_backend == "gcs":
        return _cached_gcs_store(settings.gcs_bucket.strip())
    return LocalObjectStore(Path(settings.storage_local_dir))
