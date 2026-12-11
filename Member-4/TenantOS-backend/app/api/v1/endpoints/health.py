from fastapi import APIRouter
 
from app.schemas.health import HealthResponse
from app.services import health_service
 
router = APIRouter(tags=["Health"])
 
 
@router.get("/health", response_model=HealthResponse, summary="Liveness health check")
def health_check() -> HealthResponse:
    return health_service.get_health()
