"""Basic logging configuration for TenantOS."""
import logging
import sys
 
from app.core.config import settings
 
LOG_FORMAT = "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s"
DATE_FORMAT = "%Y-%m-%d %H:%M:%S"
 
 
def setup_logging() -> None:
    """Configure root logging once (idempotent)."""
    root = logging.getLogger()
    root.setLevel(settings.LOG_LEVEL)
 
    if not any(getattr(h, "_tenantos", False) for h in root.handlers):
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(logging.Formatter(LOG_FORMAT, DATE_FORMAT))
        handler._tenantos = True  # type: ignore[attr-defined]
        root.addHandler(handler)
 
    # Keep noisy libraries quieter unless explicitly debugging SQL
    logging.getLogger("sqlalchemy.engine").setLevel(
        logging.INFO if settings.DB_ECHO else logging.WARNING
    )
 
 
def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
