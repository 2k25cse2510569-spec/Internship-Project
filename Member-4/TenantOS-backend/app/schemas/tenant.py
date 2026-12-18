"""Tenant management request and response schemas."""

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class TenantUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str | None:
        if value is None:
            return value

        value = value.strip()

        if len(value) < 2:
            raise ValueError("Tenant name must contain at least 2 characters")

        return value


class TenantSlugUpdateRequest(BaseModel):
    slug: str = Field(min_length=2, max_length=100)

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str) -> str:
        value = value.strip().lower()

        if not all(c.isalnum() or c == "-" for c in value):
            raise ValueError(
                "Tenant slug may contain only letters, numbers and hyphens"
            )

        return value


class TenantResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    slug: str
    is_active: bool
