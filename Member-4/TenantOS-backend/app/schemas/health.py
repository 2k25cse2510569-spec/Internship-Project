from datetime import datetime
 
from pydantic import BaseModel, Field
 
 
class HealthResponse(BaseModel):
    status: str = Field(examples=["ok"])
    service: str = Field(examples=["TenantOS"])
    version: str = Field(examples=["0.1.0"])
    timestamp: datetime
