"""Pytest fixtures. Tests use an in-memory SQLite DB so no PostgreSQL server is required."""
import os
 
# Must be set before the app is imported so settings pick it up.
os.environ.setdefault("APP_ENV", "testing")
os.environ.setdefault("LOG_LEVEL", "WARNING")
 
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
 
from app.db.session import get_db
from app.main import app
 
 
@pytest.fixture()
def db_session():
    engine = create_engine(
        "sqlite+pysqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = TestingSession()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()
 
 
@pytest.fixture()
def client(db_session):
    def override_get_db():
        yield db_session
 
    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
