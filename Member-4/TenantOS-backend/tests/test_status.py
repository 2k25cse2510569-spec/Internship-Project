from sqlalchemy.exc import OperationalError
 
 
def test_status_operational_when_db_up(client):
    response = client.get("/api/v1/status")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "operational"
    assert body["database"]["status"] == "up"
    assert body["environment"] == "testing"
    assert body["uptime_seconds"] >= 0
 
 
def test_status_degraded_when_db_down(client, db_session, monkeypatch):
    def boom(*args, **kwargs):
        raise OperationalError("SELECT 1", {}, Exception("connection refused"))
 
    monkeypatch.setattr(db_session, "execute", boom)
    response = client.get("/api/v1/status")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "degraded"
    assert body["database"]["status"] == "down"
    assert "connection refused" not in str(body)  # internal details are not leaked
