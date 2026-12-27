"""Application configuration loaded from environment variables / .env file."""

from functools import lru_cache
from typing import List, Optional

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )

    # Application
    APP_NAME: str = "TenantOS"
    APP_VERSION: str = "0.1.0"
    APP_ENV: str = "development"
    DEBUG: bool = False
    API_V1_PREFIX: str = "/api/v1"
    LOG_LEVEL: str = "INFO"

    # PostgreSQL
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_USER: str = "tenantos"
    POSTGRES_PASSWORD: str = ""
    POSTGRES_DB: str = "tenantos"
    DATABASE_URL: Optional[str] = None

    # SQLAlchemy engine tuning
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 10
    DB_ECHO: bool = False

    # CORS
    CORS_ORIGINS: str = ""

    # Authentication & JWT
    JWT_SECRET_KEY: str = ""
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 30


    @field_validator("JWT_SECRET_KEY")
    @classmethod
    def validate_jwt_secret(cls, value: str, info) -> str:
        environment = str(info.data.get("APP_ENV", "development")).lower()

        if environment == "production":
            if not value or not value.strip():
                raise ValueError("JWT_SECRET_KEY is required in production")

            placeholders = {
                "change_me",
                "changeme",
                "secret",
                "your-secret-key",
                "your_jwt_secret",
            }

            if value.strip().lower() in placeholders:
                raise ValueError("JWT_SECRET_KEY cannot use a placeholder secret in production")

            if len(value) < 32:
                raise ValueError("JWT_SECRET_KEY must be at least 32 characters in production")

        elif value and len(value) < 32:
            raise ValueError("JWT_SECRET_KEY must be at least 32 characters")

        return value

    @field_validator("JWT_ALGORITHM")
    @classmethod
    def validate_jwt_algorithm(cls, value: str) -> str:
        if value not in {"HS256", "HS384", "HS512"}:
            raise ValueError("Unsupported JWT algorithm")
        return value

    @field_validator("JWT_ACCESS_TOKEN_EXPIRE_MINUTES")
    @classmethod
    def validate_token_expiry(cls, value: int) -> int:
        if value <= 0:
            raise ValueError("JWT token expiry must be positive")
        return value

    @field_validator("LOG_LEVEL")
    @classmethod
    def _validate_log_level(cls, value: str) -> str:
        value = value.upper()
        if value not in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}:
            raise ValueError(f"Invalid LOG_LEVEL: {value}")
        return value

    @property
    def sqlalchemy_database_uri(self) -> str:
        """Return a full SQLAlchemy URL (password-safe, rendered unmasked for the engine)."""
        if self.DATABASE_URL:
            return self.DATABASE_URL
        return URL.create(
            drivername="postgresql+psycopg2",
            username=self.POSTGRES_USER,
            password=self.POSTGRES_PASSWORD,
            host=self.POSTGRES_HOST,
            port=self.POSTGRES_PORT,
            database=self.POSTGRES_DB,
        ).render_as_string(hide_password=False)

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.APP_ENV.lower() == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
