"""Declarative base shared by all models. Import models here so metadata is complete."""
from sqlalchemy.orm import DeclarativeBase
 
 
class Base(DeclarativeBase):
    pass
 
 
# Import model modules below so they register on Base.metadata (used by future migrations).
# from app.models import tenant  # noqa: F401  (added in a later day)
