from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.models import User
from app.modules.auth.dev_profiles import DEV_PROFILE_COOKIE, dev_profiles
from app.modules.auth.schemas import CurrentUser

bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    settings: Annotated[Settings, Depends(get_settings)],
    dev_profile: Annotated[str | None, Cookie(alias=DEV_PROFILE_COOKIE)] = None,
) -> CurrentUser:
    """Resolve the current user via Week 0 dev bypass or Firebase bearer token."""
    if settings.auth_dev_bypass:
        profiles = dev_profiles(settings)
        if settings.auth_dev_profiles and dev_profile is not None and dev_profile in profiles:
            return profiles[dev_profile]
        return profiles["default"]

    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer authentication token",
        )

    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail="Firebase authentication verification is not enabled yet",
    )


Database = Annotated[Session, Depends(get_db)]


def get_active_user_id(
    user: Annotated[CurrentUser, Depends(get_current_user)], db: Database
) -> int:
    with db.begin():
        user_id = db.scalar(select(User.id).where(User.firebase_uid == user.id, User.is_active))
    if user_id is None:
        raise HTTPException(status_code=403, detail="An active account is required")
    return user_id


ActiveUserId = Annotated[int, Depends(get_active_user_id)]
