from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.models import User
from app.modules.auth.dependencies import CurrentActiveUser, get_current_user
from app.modules.auth.schemas import (
    AuthMeResponse,
    AuthSyncRequest,
    CurrentUser,
    DevPersonaOption,
)
from app.shared.errors import raise_api_error

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/me", response_model=AuthMeResponse)
def read_current_user(
    active_user: CurrentActiveUser,
    claims: Annotated[CurrentUser, Depends(get_current_user)],
) -> AuthMeResponse:
    """Return the active user profile resolved from the database."""
    return AuthMeResponse(
        id=active_user.id,
        firebase_uid=active_user.firebase_uid,
        email=active_user.email,
        display_name=active_user.display_name,
        auth_mode=claims.auth_mode,
    )


@router.post("/sync", response_model=AuthMeResponse)
def sync_current_user(
    claims: Annotated[CurrentUser, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
    payload: Annotated[AuthSyncRequest | None, Body()] = None,
) -> AuthMeResponse:
    """Idempotently provision or resolve the authenticated user in PostgreSQL."""
    email = claims.email.strip()
    if not email:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Authenticated account must include an email address",
        )

    requested_name = (payload.display_name or "").strip() if payload is not None else ""
    claims_name = claims.display_name.strip()
    email_prefix = email.split("@", 1)[0].strip()
    resolved_name = requested_name or claims_name or email_prefix or claims.firebase_uid

    try:
        with db.begin():
            user = db.scalar(select(User).where(User.firebase_uid == claims.firebase_uid))
            if user is None:
                email_owner = db.scalar(select(User).where(User.email == email))
                if email_owner is not None:
                    raise_api_error(
                        status.HTTP_409_CONFLICT,
                        "AUTH_EMAIL_CONFLICT",
                        "An account with this email already exists under a different identity.",
                    )
                stmt = (
                    pg_insert(User)
                    .values(
                        firebase_uid=claims.firebase_uid,
                        email=email,
                        display_name=resolved_name,
                    )
                    .on_conflict_do_nothing(index_elements=[User.firebase_uid])
                )
                db.execute(stmt)
                user = db.scalar(select(User).where(User.firebase_uid == claims.firebase_uid))

            if user is None:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Failed to resolve synchronized user",
                )
            if not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="An active account is required",
                )
            if requested_name and user.display_name != requested_name:
                user.display_name = requested_name
            elif claims_name and user.display_name in {email_prefix, user.firebase_uid}:
                user.display_name = claims_name

            return AuthMeResponse(
                id=user.id,
                firebase_uid=user.firebase_uid,
                email=user.email,
                display_name=user.display_name,
                auth_mode=claims.auth_mode,
            )
    except IntegrityError:
        raise_api_error(
            status.HTTP_409_CONFLICT,
            "AUTH_EMAIL_CONFLICT",
            "An account with this email already exists under a different identity.",
        )


@router.get("/dev-personas", response_model=list[DevPersonaOption])
def list_dev_personas(
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_db)],
) -> list[DevPersonaOption]:
    """List active users for dev persona switching in development with dev auth on."""
    if settings.app_env != "development" or not settings.auth_dev_bypass:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    with db.begin():
        # actually get all active users when in dev bypass mode
        users = list(db.scalars(select(User).where(User.is_active).order_by(User.id)))
    return [
        DevPersonaOption(
            id=user.id,
            firebase_uid=user.firebase_uid,
            email=user.email,
            display_name=user.display_name,
        )
        for user in users
    ]
