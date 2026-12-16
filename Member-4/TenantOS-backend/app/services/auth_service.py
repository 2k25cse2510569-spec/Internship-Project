"""Authentication business logic."""

from sqlalchemy.orm import Session

from app.core.security import hash_password, verify_password
from app.models import Tenant, User


def register_user(
    db: Session,
    *,
    tenant_name: str,
    tenant_slug: str,
    full_name: str,
    email: str,
    password: str,
) -> User:
    """Create a tenant and its first user."""
    if db.query(User).filter(User.email == email).first():
        raise ValueError("Email is already registered")

    if db.query(Tenant).filter(Tenant.slug == tenant_slug).first():
        raise ValueError("Tenant slug is already registered")

    try:
        tenant = Tenant(name=tenant_name, slug=tenant_slug)
        db.add(tenant)
        db.flush()

        user = User(
            tenant_id=tenant.id,
            email=email,
            full_name=full_name,
            hashed_password=hash_password(password),
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return user
    except Exception:
        db.rollback()
        raise


def authenticate_user(db: Session, email: str, password: str) -> User | None:
    """Return an active user when the credentials are valid."""
    user = db.query(User).filter(User.email == email.strip().lower()).first()

    if user is None or not user.is_active:
        return None

    if not verify_password(password, user.hashed_password):
        return None

    if not user.tenant.is_active:
        return None

    return user
