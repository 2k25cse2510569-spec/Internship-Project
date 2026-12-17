
"""User management API endpoints."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_db
from app.models import User
from app.schemas.user import UserManagementResponse, UserUpdateRequest
from app.services.user_service import (
    get_user,
    list_users,
    update_user,
)

router = APIRouter(prefix="/users", tags=["User Management"])


@router.get("", response_model=list[UserManagementResponse])
def get_users(
    current_user: CurrentUser,
    db: Session = Depends(get_db),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
):
    """List users belonging to the current tenant."""
    return list_users(
        db,
        tenant_id=current_user.tenant_id,
        skip=skip,
        limit=limit,
    )


@router.get("/{user_id}", response_model=UserManagementResponse)
def get_user_details(
    user_id: UUID,
    current_user: CurrentUser,
    db: Session = Depends(get_db),
):
    """Get a user belonging to the current tenant."""
    user = get_user(
        db,
        user_id=user_id,
        tenant_id=current_user.tenant_id,
    )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    return user


@router.patch("/{user_id}", response_model=UserManagementResponse)
def update_user_details(
    user_id: UUID,
    payload: UserUpdateRequest,
    current_user: CurrentUser,
    db: Session = Depends(get_db),
):
    """Update the authenticated user's own profile."""
    if user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only update your own profile",
        )

    user = get_user(
        db,
        user_id=user_id,
        tenant_id=current_user.tenant_id,
    )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    try:
        return update_user(
            db,
            user=user,
            full_name=payload.full_name,
            email=payload.email,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
