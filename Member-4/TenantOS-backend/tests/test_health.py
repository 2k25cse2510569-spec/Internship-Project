from datetime import datetime
 
 
def test_health_returns_ok(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "TenantOS"
    assert body["version"]
    datetime.fromisoformat(body["timestamp"].replace("Z", "+00:00"))
 
 
def test_health_does_not_require_database(client):
    from app.db.session import get_db
    from app.main import app
 
    def broken_db():
        raise RuntimeError("DB should not be touched by /health")
        yield  # pragma: no cover
 
    app.dependency_overrides[get_db] = broken_db
    assert client.get("/api/v1/health").status_code == 200
 
 
def test_root_endpoint(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["service"] == "TenantOS"
