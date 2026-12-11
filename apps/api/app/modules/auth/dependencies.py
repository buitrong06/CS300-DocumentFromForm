from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.models import User
from app.modules.auth.firebase_verifier import verify_firebase_id_token
from app.modules.auth.schemas import CurrentUser

bearer_scheme = HTTPBearer(auto_error=False)

def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> CurrentUser:
    """Resolve the current user via Week 0 dev bypass or Firebase bearer token."""
    if settings.auth_dev_bypass:
        if credentials is None:
            return CurrentUser(
                firebase_uid="dev-user-001",
                email=settings.auth_dev_user_email,
                display_name="Dev User",
                auth_mode="dev_bypass",
            )
        
        # FastAPI's solve_dependencies(request) calls bearer_scheme(request),
        # which reads the Authorization header and returns `credentials`
        # (containing the bearer token) to pass into get_current_user().
        token = credentials.credentials.strip()
        if not token.startswith("dev:"):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid dev bypass bearer token; expected 'dev:<uid>'",
            )
        uid = token.removeprefix("dev:").strip()
        if not uid:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid dev bypass bearer token; expected 'dev:<uid>'",
            )
        return CurrentUser(
            firebase_uid=uid,
            email=settings.auth_dev_user_email if uid == "dev-user-001" else f"{uid}@example.com",
            display_name="Dev User" if uid == "dev-user-001" else uid,
            auth_mode="dev_bypass",
        )

    if credentials is None or not credentials.credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer authentication token",
        )

    claims = verify_firebase_id_token(
        credentials.credentials.strip(),
        settings.firebase_project_id,
    )
    return CurrentUser(
        firebase_uid=claims.firebase_uid,
        email=claims.email,
        display_name=claims.display_name,
        auth_mode="firebase",
    )


def get_current_active_user(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    """Resolve the active User database row from the authenticated user's Firebase UID."""
    with db.begin():
        active_user = db.scalar(
            select(User).where(User.firebase_uid == user.firebase_uid, User.is_active)
        )
    if active_user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An active account is required",
        )
    return active_user


CurrentActiveUser = Annotated[User, Depends(get_current_active_user)]


def get_current_user_id(active_user: CurrentActiveUser) -> int:
    """Resolve the active internal user ID from the authenticated user's database row."""
    return active_user.id


CurrentUserId = Annotated[int, Depends(get_current_user_id)]
