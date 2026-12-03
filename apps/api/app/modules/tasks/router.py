from fastapi import APIRouter

# Owner: TV2 (UC-B01 create task, UC-B02 my assignments/detail, UC-B08 progress/cancel/reassign).
router = APIRouter(prefix="/api", tags=["tasks"])
