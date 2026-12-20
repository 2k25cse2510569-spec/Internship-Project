
"""Password hashing and JWT security utilities."""

from datetime import datetime, timedelta, timezone
from typing import Any
import secrets

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import settings


password_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    if not password:
        raise ValueError("Password cannot be empty")

    return password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password without exposing verification errors."""
    try:
        return password_hasher.verify(hashed_password, plain_password)
    except (VerificationError, InvalidHashError, TypeError):
        return False


def create_access_token(user_id: str, tenant_id: str) -> str:
    """Create a signed JWT access token using application settings."""
    now = datetime.now(timezone.utc)

    payload = {
        "userId": user_id,
        "tenantId": tenant_id,
        "iat": now,
        "exp": now + timedelta(
            minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES
        ),
        "type": "access",
        "jti": secrets.token_urlsafe(16),
    }

    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_access_token(token: str) -> dict[str, Any]:
    """Verify a JWT and return its validated payload."""
    payload = jwt.decode(
        token,
        settings.JWT_SECRET_KEY,
        algorithms=[settings.JWT_ALGORITHM],
        options={
            "require": [
                "userId",
                "tenantId",
                "iat",
                "exp",
                "type",
                "jti",
            ]
        },
    )

    if payload.get("type") != "access":
        raise jwt.InvalidTokenError("Invalid token type")

    for claim in ("userId", "tenantId", "jti"):
        value = payload.get(claim)
        if not isinstance(value, str) or not value.strip():
            raise jwt.InvalidTokenError(f"Invalid {claim} claim")

    return payload

