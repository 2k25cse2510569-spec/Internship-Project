"""Shared API dependencies."""

from typing import Annotated
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.core.security import decode_access_token
from app.db.session import get_db
from app.models import User, RevokedToken

DbSession = Annotated[Session, Depends(get_db)]
bearer_scheme = HTTPBearer()


def get_current_user(
    credentials: Annotated[
        HTTPAuthorizationCredentials,
        Depends(bearer_scheme),
    ],
    db: DbSession,
) -> User:
    """Validate JWT and return the authenticated user."""

    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired authentication token",
        headers={"WWW-Authenticate": "Bearer"},
    )

    try:
        payload = decode_access_token(credentials.credentials)
        user_id = UUID(payload["userId"])
        tenant_id = UUID(payload["tenantId"])
    except (jwt.InvalidTokenError, KeyError, ValueError, TypeError):
        raise credentials_error

    revoked = (
        db.query(RevokedToken)
        .filter(RevokedToken.jti == payload["jti"])
        .first()
    )
    if revoked is not None:
        raise credentials_error

    user = (
        db.query(User)
        .filter(
            User.id == user_id,
            User.tenant_id == tenant_id,
            User.is_active.is_(True),
        )
        .first()
    )

    if user is None or not user.tenant.is_active:
        raise credentials_error

    return user


CurrentUser = Annotated[User, Depends(get_current_user)]
