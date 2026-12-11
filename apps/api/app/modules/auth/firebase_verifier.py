from __future__ import annotations

import logging
import threading
from typing import Any

import firebase_admin
import google.auth.credentials
from fastapi import HTTPException, status
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials as firebase_credentials
from firebase_admin import exceptions as firebase_exceptions
from pydantic import BaseModel

logger = logging.getLogger(__name__)
_app_init_lock = threading.Lock()


class _AnonymousCredential(firebase_credentials.Base):  # type: ignore[misc]
    """Avoid Application Default Credentials lookup when only verifying ID tokens via JWKS."""

    def get_credential(self) -> Any:
        return google.auth.credentials.AnonymousCredentials()  # type: ignore[no-untyped-call]


class FirebaseClaims(BaseModel):
    """Verified identity claims extracted from a Firebase ID token."""

    firebase_uid: str
    email: str
    display_name: str


def _get_firebase_app(project_id: str) -> firebase_admin.App:
    app_name = f"docfill:{project_id}"
    with _app_init_lock:
        try:
            return firebase_admin.get_app(app_name)
        except ValueError:
            return firebase_admin.initialize_app(
                credential=_AnonymousCredential(),
                options={"projectId": project_id},
                name=app_name,
            )


def verify_firebase_id_token(token: str, project_id: str) -> FirebaseClaims:
    """Verify a Firebase ID token (RS256, exp, aud, iss) for the configured project."""
    cleaned_project_id = project_id.strip()
    if not cleaned_project_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="FIREBASE_PROJECT_ID is not configured",
        )

    fb_app = _get_firebase_app(cleaned_project_id)
    try:
        decoded: dict[str, Any] = firebase_auth.verify_id_token(
            token,
            app=fb_app,
            clock_skew_seconds=60,
        )
    except firebase_auth.CertificateFetchError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to fetch Firebase public keys",
        ) from exc
    except (
        firebase_auth.ExpiredIdTokenError,
        firebase_auth.RevokedIdTokenError,
        firebase_auth.InvalidIdTokenError,
        firebase_auth.UserDisabledError,
        ValueError,
    ) as exc:
        logger.warning("Firebase ID token rejected (%s): %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Firebase authentication token",
        ) from exc
    except firebase_exceptions.FirebaseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Firebase authentication failed",
        ) from exc

    uid = str(decoded.get("uid") or decoded.get("sub") or "").strip()
    if not uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Firebase token missing uid claim",
        )

    email = str(decoded.get("email") or "").strip()
    display_name = str(decoded.get("name") or "").strip()
    return FirebaseClaims(
        firebase_uid=uid,
        email=email,
        display_name=display_name,
    )
