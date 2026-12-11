from fastapi import APIRouter
 
from app.api.deps import DbSession
from app.schemas.status import StatusResponse
from app.services import health_service
 
router = APIRouter(tags=["Status"])
 
 
@router.get("/status", response_model=StatusResponse, summary="Application status")
def application_status(db: DbSession) -> StatusResponse:
    return health_service.get_status(db)
