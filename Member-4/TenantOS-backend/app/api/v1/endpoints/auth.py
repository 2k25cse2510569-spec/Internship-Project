
"""Authentication API endpoints."""
from app.api.deps import CurrentUser
from fastapi import APIRouter, Depends, HTTPException, Request, status
from app.core.rate_limit import limiter
from sqlalchemy.orm import Session


from datetime import datetime, timezone
from fastapi import Response
from fastapi.security import HTTPAuthorizationCredentials
from app.models import RevokedToken
from app.api.deps import bearer_scheme
from app.core.security import decode_access_token


from app.api.deps import get_db
from app.core.security import create_access_token
from app.schemas.auth import (
    LoginRequest,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)
from app.services.auth_service import register_user, authenticate_user

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
)
@limiter.limit("5/minute")
def register(
    request: Request,
    payload: RegisterRequest,
    db: Session = Depends(get_db),
):
    try:
        user = register_user(
            db,
            tenant_name=payload.tenant_name,
            tenant_slug=payload.tenant_slug,
            full_name=payload.full_name,
            email=payload.email,
            password=payload.password,
        )
        return user
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

@router.post("/login", response_model=TokenResponse)
@limiter.limit("5/minute")
def login(
    request: Request,
    payload: LoginRequest,
    db: Session = Depends(get_db),
):

    user = authenticate_user(db, payload.email, payload.password)

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = create_access_token(
        user_id=str(user.id),
        tenant_id=str(user.tenant_id),
    )

    return TokenResponse(access_token=token)



# ADD THIS BELOW THE LOGIN FUNCTION

@router.get("/me", response_model=UserResponse)
def get_me(current_user: CurrentUser):
    """Return the currently authenticated user."""
    return current_user

@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    current_user: CurrentUser,
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    payload = decode_access_token(credentials.credentials)

    revoked = db.query(RevokedToken).filter(
        RevokedToken.jti == payload["jti"]
    ).first()

    if revoked is None:
        db.add(
            RevokedToken(
                jti=payload["jti"],
                expires_at=datetime.fromtimestamp(
                    payload["exp"], tz=timezone.utc
                ),
            )
        )
        db.commit()

    return Response(status_code=status.HTTP_204_NO_CONTENT)
