from typing import Literal

from pydantic import BaseModel


class CurrentUser(BaseModel):
    """Authenticated user identity claims extracted from the request bearer token."""

    firebase_uid: str
    email: str
    display_name: str
    auth_mode: Literal["dev_bypass", "firebase"]


# define response model for 2 endpoints in router
class AuthMeResponse(CurrentUser):
    """Active user profile resolved from the database for GET /api/auth/me."""

    id: int  # row idx in db record


class AuthSyncRequest(BaseModel):
    """Optional profile hint passed when provisioning/syncing an authenticated user."""

    display_name: str | None = None


class DevPersonaOption(BaseModel):
    """Selectable user persona exposed only when AUTH_DEV_BYPASS is enabled."""

    id: int  # row idx in db record
    firebase_uid: str
    email: str
    display_name: str
