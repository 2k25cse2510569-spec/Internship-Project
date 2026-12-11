"""Business logic for health and status checks."""
from datetime import datetime, timezone
from time import monotonic
 
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
 
from app.core.config import settings
from app.core.logging import get_logger
from app.schemas.health import HealthResponse
from app.schemas.status import DatabaseStatus, StatusResponse
 
logger = get_logger(__name__)
 
_STARTED_AT = datetime.now(timezone.utc)
_STARTED_MONOTONIC = monotonic()
 
 
def get_health() -> HealthResponse:
    """Liveness check: does not touch the database."""
    return HealthResponse(
        status="ok",
        service=settings.APP_NAME,
        version=settings.APP_VERSION,
        timestamp=datetime.now(timezone.utc),
    )
 
 
def check_database(db: Session) -> DatabaseStatus:
    try:
        db.execute(text("SELECT 1"))
        return DatabaseStatus(status="up")
    except SQLAlchemyError as exc:
        logger.error("Database connectivity check failed: %s", exc.__class__.__name__)
        return DatabaseStatus(status="down", detail=exc.__class__.__name__)
 
 
def get_status(db: Session) -> StatusResponse:
    """Readiness/status check: includes database connectivity."""
    database = check_database(db)
    return StatusResponse(
        service=settings.APP_NAME,
        version=settings.APP_VERSION,
        environment=settings.APP_ENV,
        status="operational" if database.status == "up" else "degraded",
        uptime_seconds=round(monotonic() - _STARTED_MONOTONIC, 3),
        started_at=_STARTED_AT,
        timestamp=datetime.now(timezone.utc),
        database=database,
    )
