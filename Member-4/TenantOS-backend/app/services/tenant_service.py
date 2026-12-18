"""Tenant management business logic."""

from uuid import UUID

from sqlalchemy.orm import Session

from app.models import Tenant


def get_tenant(
    db: Session,
    *,
    tenant_id: UUID,
) -> Tenant | None:
    """Get a tenant by its ID."""
    return (
        db.query(Tenant)
        .filter(Tenant.id == tenant_id)
        .first()
    )


def update_tenant(
    db: Session,
    *,
    tenant: Tenant,
    name: str | None = None,
) -> Tenant:
    """Update tenant details."""
    if name is not None:
        tenant.name = name

    try:
        db.commit()
        db.refresh(tenant)
        return tenant
    except Exception:
        db.rollback()
        raise


def update_tenant_slug(
    db: Session,
    *,
    tenant: Tenant,
    slug: str,
) -> Tenant:
    """Update tenant slug after checking uniqueness."""

    existing_tenant = (
        db.query(Tenant)
        .filter(
            Tenant.slug == slug,
            Tenant.id != tenant.id,
        )
        .first()
    )

    if existing_tenant:
        raise ValueError("Tenant slug is already registered")

    tenant.slug = slug

    try:
        db.commit()
        db.refresh(tenant)
        return tenant
    except Exception:
        db.rollback()
        raise
