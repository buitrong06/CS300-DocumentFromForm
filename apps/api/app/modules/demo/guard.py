"""Dev-only guard for the Group B `<endpoint>/mock` routes (Owner: TV2).

The routes exist so the Task screens can be walked before TV1/TV3/TV5 land.
They return static payloads, never touch the database, and disappear (404)
unless the instance runs in development with the local-dev auth bypass on.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, HTTPException, status

from app.core.config import Settings, get_settings


def require_mock_mode(settings: Annotated[Settings, Depends(get_settings)]) -> None:
    """Allow mock routes only on a development instance; otherwise look uninvolved."""
    if settings.app_env != "development" or not settings.auth_dev_bypass:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
