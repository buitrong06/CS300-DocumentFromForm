from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.dev_profiles import DEV_PROFILE_COOKIE, dev_profiles
from app.modules.auth.schemas import CurrentUser

router = APIRouter(prefix="/api/auth", tags=["auth"])
DevSettings = Annotated[Settings, Depends(get_settings)]


class DevProfileRequest(BaseModel):
    key: str


@router.get("/me", response_model=CurrentUser)
def read_current_user(
    current_user: Annotated[CurrentUser, Depends(get_current_user)],
) -> CurrentUser:
    """Return the currently authenticated user profile."""
    return current_user


@router.get("/dev-profiles", response_model=dict[str, CurrentUser])
def list_dev_profiles(settings: DevSettings) -> dict[str, CurrentUser]:
    return dev_profiles(settings) if settings.auth_dev_profiles else {}


@router.post("/dev-profiles", response_model=CurrentUser)
def select_dev_profile(
    payload: DevProfileRequest, response: Response, settings: DevSettings
) -> CurrentUser:
    if not settings.auth_dev_profiles:
        raise HTTPException(status_code=404, detail="Development profiles are disabled")
    profile = dev_profiles(settings).get(payload.key)
    if profile is None:
        raise HTTPException(status_code=404, detail="Development profile not found")
    response.set_cookie(DEV_PROFILE_COOKIE, payload.key, httponly=True, samesite="lax")
    return profile
