from fastapi import APIRouter
from fastapi.testclient import TestClient
 
from app.core.exceptions import NotFoundError
from app.main import app
 
_router = APIRouter()
 
 
@_router.get("/_test/not-found")
def _not_found():
    raise NotFoundError("Thing not found")
 
 
@_router.get("/_test/crash")
def _crash():
    raise RuntimeError("secret internal detail")
 
 
@_router.get("/_test/validate/{item_id}")
def _validate(item_id: int):
    return {"item_id": item_id}
 
 
app.include_router(_router)
 
 
def test_unknown_route_returns_json_404(client):
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "http_error"
 
 
def test_app_exception_is_mapped(client):
    response = client.get("/_test/not-found")
    assert response.status_code == 404
    assert response.json() == {"error": {"code": "not_found", "message": "Thing not found"}}
 
 
def test_validation_error_format(client):
    response = client.get("/_test/validate/abc")
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["details"]
 
 
def test_unhandled_exception_returns_500_without_leaking(client):
    safe_client = TestClient(app, raise_server_exceptions=False)
    response = safe_client.get("/_test/crash")
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_server_error"
    assert "secret internal detail" not in response.text
