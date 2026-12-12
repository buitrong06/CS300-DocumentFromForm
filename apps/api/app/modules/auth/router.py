from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.models import User
from app.modules.auth.dependencies import CurrentActiveUser, get_current_user
from app.modules.auth.schemas import AuthMeResponse, CurrentUser, DevPersonaOption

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
