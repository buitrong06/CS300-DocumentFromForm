from fastapi import APIRouter

# Owner: TV5 (GET /api/me/notifications in-app Inbox feed).
router = APIRouter(prefix="/api", tags=["notifications"])
