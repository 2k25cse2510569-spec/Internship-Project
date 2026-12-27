from app.core.config import Settings
 
 
def test_database_url_built_from_parts():
    s = Settings(
        _env_file=None,
        POSTGRES_USER="u",
        POSTGRES_PASSWORD="p@ss/word",
        POSTGRES_HOST="db",
        POSTGRES_PORT=5433,
        POSTGRES_DB="d",
    )
    uri = s.sqlalchemy_database_uri
    assert uri.startswith("postgresql+psycopg2://u:")
    assert "@db:5433/d" in uri
    assert "p@ss/word" not in uri  # special chars must be URL-encoded
 
 
def test_database_url_override():
    s = Settings(_env_file=None, DATABASE_URL="postgresql+psycopg2://a:b@h/x")
    assert s.sqlalchemy_database_uri == "postgresql+psycopg2://a:b@h/x"
 
 
def test_cors_origins_parsing():
    s = Settings(_env_file=None, CORS_ORIGINS="http://a.com, http://b.com ,")
    assert s.cors_origins_list == ["http://a.com", "http://b.com"]

import pytest


def test_production_rejects_empty_jwt_secret():
    with pytest.raises(ValueError, match="required in production"):
        Settings(_env_file=None, APP_ENV="production", JWT_SECRET_KEY="")


def test_production_rejects_short_jwt_secret():
    with pytest.raises(ValueError, match="at least 32 characters"):
        Settings(_env_file=None, APP_ENV="production", JWT_SECRET_KEY="short")


def test_production_accepts_valid_jwt_secret():
    s = Settings(
        _env_file=None,
        APP_ENV="production",
        JWT_SECRET_KEY="a" * 32,
    )
    assert s.JWT_SECRET_KEY == "a" * 32


def test_production_rejects_placeholder_jwt_secret():
    with pytest.raises(ValueError, match="placeholder"):
        Settings(
            _env_file=None,
            APP_ENV="production",
            JWT_SECRET_KEY="change_me",
        )


def test_development_allows_empty_jwt_secret():
    s = Settings(_env_file=None, APP_ENV="development", JWT_SECRET_KEY="")
    assert s.JWT_SECRET_KEY == ""
