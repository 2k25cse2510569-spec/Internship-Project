"""Tenant management API endpoints."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_db
from app.schemas.tenant import (
    TenantResponse,
    TenantSlugUpdateRequest,
    TenantUpdateRequest,
)
from app.services.tenant_service import (
    get_tenant,
    update_tenant,
    update_tenant_slug,
)

router = APIRouter(prefix="/tenants", tags=["Tenant Management"])


@router.get("/me", response_model=TenantResponse)
def get_current_tenant(
    current_user: CurrentUser,
    db: Session = Depends(get_db),
):
    """Get the authenticated user's tenant."""
    tenant = get_tenant(
        db,
        tenant_id=current_user.tenant_id,
    )

    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tenant not found",
        )

    return tenant


@router.patch("/me", response_model=TenantResponse)
def update_current_tenant(
    payload: TenantUpdateRequest,
    current_user: CurrentUser,
    db: Session = Depends(get_db),
):
    """Update the authenticated user's tenant name."""
    tenant = get_tenant(
        db,
        tenant_id=current_user.tenant_id,
    )

    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tenant not found",
        )

    return update_tenant(
        db,
        tenant=tenant,
        name=payload.name,
    )


@router.patch("/me/slug", response_model=TenantResponse)
def update_current_tenant_slug(
    payload: TenantSlugUpdateRequest,
    current_user: CurrentUser,
    db: Session = Depends(get_db),
):
    """Update the authenticated user's tenant slug."""
    tenant = get_tenant(
        db,
        tenant_id=current_user.tenant_id,
    )

    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tenant not found",
        )

    try:
        return update_tenant_slug(
            db,
            tenant=tenant,
            slug=payload.slug,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
