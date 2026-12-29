"""Integration tests for tenant-isolated user management."""

def register_and_login(client, suffix):
    payload = {
        "tenant_name": f"Company {suffix}",
        "tenant_slug": f"company-{suffix}",
        "full_name": f"User {suffix}",
        "email": f"user{suffix}@example.com",
        "password": "StrongPass123!",
    }

    registration = client.post(
        "/api/v1/auth/register", json=payload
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

    return registration.json(), login.json()["access_token"]


def headers(token):
    return {"Authorization": f"Bearer {token}"}


def test_user_list_only_contains_current_tenant(client):
    user_a, token_a = register_and_login(client, "a")
    register_and_login(client, "b")

    response = client.get(
        "/api/v1/users", headers=headers(token_a)
    )

    assert response.status_code == 200
    assert len(response.json()) == 1
    assert response.json()[0]["id"] == user_a["id"]


def test_cannot_view_another_tenants_user(client):
    _, token_a = register_and_login(client, "a")
    user_b, _ = register_and_login(client, "b")

    response = client.get(
        f"/api/v1/users/{user_b['id']}",
        headers=headers(token_a),
    )

    assert response.status_code == 404


def test_cannot_update_another_tenants_user(client):
    _, token_a = register_and_login(client, "a")
    user_b, _ = register_and_login(client, "b")

    response = client.patch(
        f"/api/v1/users/{user_b['id']}",
        headers=headers(token_a),
        json={"full_name": "Unauthorized Update"},
    )

    assert response.status_code == 403


def test_user_can_view_own_profile(client):
    user_a, token_a = register_and_login(client, "a")

    response = client.get(
        f"/api/v1/users/{user_a['id']}",
        headers=headers(token_a),
    )

    assert response.status_code == 200
    assert response.json()["id"] == user_a["id"]


def test_user_can_update_own_profile(client):
    user_a, token_a = register_and_login(client, "a")

    response = client.patch(
        f"/api/v1/users/{user_a['id']}",
        headers=headers(token_a),
        json={"full_name": "Updated User"},
    )

    assert response.status_code == 200
    assert response.json()["full_name"] == "Updated User"


def test_user_list_requires_authentication(client):
    response = client.get("/api/v1/users")
    assert response.status_code == 401
