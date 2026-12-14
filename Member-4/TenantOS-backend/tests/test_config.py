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
