from datetime import datetime
from typing import Literal
 
from pydantic import BaseModel, Field
 
 
class DatabaseStatus(BaseModel):
    status: Literal["up", "down"]
    detail: str | None = Field(default=None, description="Error summary when status is 'down'")
 
 
class StatusResponse(BaseModel):
    service: str
    version: str
    environment: str
    status: Literal["operational", "degraded"]
    uptime_seconds: float
    started_at: datetime
    timestamp: datetime
    database: DatabaseStatus
