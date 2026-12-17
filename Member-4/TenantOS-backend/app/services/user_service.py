
"""User management business logic."""

from uuid import UUID

from sqlalchemy.orm import Session

from app.models import User


def list_users(
    db: Session,
    *,
    tenant_id: UUID,
    skip: int = 0,
    limit: int = 50,
) -> list[User]:
    """List users belonging to the specified tenant."""
    return (
        db.query(User)
        .filter(User.tenant_id == tenant_id)
        .order_by(User.created_at.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )


def get_user(
    db: Session,
    *,
    user_id: UUID,
    tenant_id: UUID,
) -> User | None:
    """Get a user only if they belong to the specified tenant."""
    return (
        db.query(User)
        .filter(
            User.id == user_id,
            User.tenant_id == tenant_id,
        )
        .first()
    )


def update_user(
    db: Session,
    *,
    user: User,
    full_name: str | None = None,
    email: str | None = None,
) -> User:
    """Update a user's profile details."""
    if email is not None:
        existing_user = (
            db.query(User)
            .filter(
                User.email == email,
                User.id != user.id,
            )
            .first()
        )

        if existing_user:
            raise ValueError("Email is already registered")

        user.email = email

    if full_name is not None:
        user.full_name = full_name

    try:
        db.commit()
        db.refresh(user)
        return user
    except Exception:
        db.rollback()
        raise


def set_user_active_status(
    db: Session,
    *,
    user: User,
    is_active: bool,
) -> User:
    """Activate or deactivate a user."""
    user.is_active = is_active

    try:
        db.commit()
        db.refresh(user)
        return user
    except Exception:
        db.rollback()
        raise


def delete_user(
    db: Session,
    *,
    user: User,
) -> None:
    """Delete a user."""
    try:
        db.delete(user)
        db.commit()
    except Exception:
        db.rollback()
        raise
