"""Integration tests for tenant management endpoints."""


def register_and_login(client, suffix="1"):
    payload = {
        "tenant_name": f"Company {suffix}",
        "tenant_slug": f"company-{suffix}",
        "full_name": f"User {suffix}",
        "email": f"user{suffix}@example.com",
        "password": "StrongPass123!",
    }

    registration = client.post(
        "/api/v1/auth/register",
        json=payload,
    )
    assert registration.status_code == 201

    login = client.post(
        "/api/v1/auth/login",
        json={
            "email": payload["email"],
            "password": payload["password"],
        },
    )
    assert login.status_code == 200

    return login.json()["access_token"]


def auth_headers(token):
    return {"Authorization": f"Bearer {token}"}


def test_get_current_tenant(client):
    token = register_and_login(client)

    response = client.get(
        "/api/v1/tenants/me",
        headers=auth_headers(token),
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Company 1"
    assert response.json()["slug"] == "company-1"
    assert "id" in response.json()


def test_get_current_tenant_without_token(client):
    response = client.get("/api/v1/tenants/me")

    assert response.status_code == 401


def test_update_tenant_name(client):
    token = register_and_login(client)

    response = client.patch(
        "/api/v1/tenants/me",
        headers=auth_headers(token),
        json={"name": "Updated Company"},
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Updated Company"


def test_update_tenant_slug(client):
    token = register_and_login(client)

    response = client.patch(
        "/api/v1/tenants/me/slug",
        headers=auth_headers(token),
        json={"slug": "updated-company"},
    )

    assert response.status_code == 200
    assert response.json()["slug"] == "updated-company"


def test_duplicate_tenant_slug(client):
    token1 = register_and_login(client, "1")
    register_and_login(client, "2")

    response = client.patch(
        "/api/v1/tenants/me/slug",
        headers=auth_headers(token1),
        json={"slug": "company-2"},
    )

    assert response.status_code == 409


def test_invalid_tenant_slug(client):
    token = register_and_login(client)

    response = client.patch(
        "/api/v1/tenants/me/slug",
        headers=auth_headers(token),
        json={"slug": "invalid slug!"},
    )

    assert response.status_code == 422


def test_tenant_isolation(client):
    token1 = register_and_login(client, "1")
    register_and_login(client, "2")

    response = client.get(
        "/api/v1/tenants/me",
        headers=auth_headers(token1),
    )

    assert response.status_code == 200
    assert response.json()["name"] == "Company 1"
    assert response.json()["slug"] == "company-1"
