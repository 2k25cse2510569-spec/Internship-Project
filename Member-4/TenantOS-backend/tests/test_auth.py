
"""Integration tests for authentication endpoints."""

def test_register_user(client):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Test Company",
            "tenant_slug": "test-company",
            "full_name": "Test User",
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    assert response.status_code == 201
    data = response.json()
    assert data["email"] == "test@example.com"
    assert "hashed_password" not in data


def test_duplicate_registration(client):
    payload = {
        "tenant_name": "Test Company",
        "tenant_slug": "test-company",
        "full_name": "Test User",
        "email": "test@example.com",
        "password": "StrongPass123!",
    }

    client.post("/api/v1/auth/register", json=payload)
    response = client.post("/api/v1/auth/register", json=payload)

    assert response.status_code == 409


def test_login_success(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Test Company",
            "tenant_slug": "test-company",
            "full_name": "Test User",
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    assert response.status_code == 200
    assert response.json()["token_type"] == "bearer"
    assert response.json()["access_token"]


def test_login_wrong_password(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Test Company",
            "tenant_slug": "test-company",
            "full_name": "Test User",
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "test@example.com",
            "password": "WrongPassword123!",
        },
    )

    assert response.status_code == 401


def test_me_without_token(client):
    response = client.get("/api/v1/auth/me")

    assert response.status_code == 401


def test_me_with_valid_token(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Test Company",
            "tenant_slug": "test-company",
            "full_name": "Test User",
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    login_response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "test@example.com",
            "password": "StrongPass123!",
        },
    )

    token = login_response.json()["access_token"]

    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json()["email"] == "test@example.com"

def test_login_rejects_invalid_email(client):
    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "invalid-email",
            "password": "StrongPass123!",
        },
    )

    assert response.status_code == 422


def test_login_rejects_empty_password(client):
    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "test@example.com",
            "password": "",
        },
    )

    assert response.status_code == 422


def test_login_rejects_oversized_password(client):
    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "test@example.com",
            "password": "A" * 129,
        },
    )

    assert response.status_code == 422


def test_login_normalizes_email(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Test Company",
            "tenant_slug": "normalization-company",
            "full_name": "Test User",
            "email": "normalize@example.com",
            "password": "StrongPass123!",
        },
    )

    response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "  NORMALIZE@EXAMPLE.COM  ",
            "password": "StrongPass123!",
        },
    )

    assert response.status_code == 200

def test_me_rejects_malformed_token(client):
    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer invalid.token.value"},
    )

    assert response.status_code == 401


def test_me_rejects_tampered_token(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "JWT Test Company",
            "tenant_slug": "jwt-test-company",
            "full_name": "JWT Test User",
            "email": "jwt-test@example.com",
            "password": "StrongPass123!",
        },
    )

    login = client.post(
        "/api/v1/auth/login",
        json={
            "email": "jwt-test@example.com",
            "password": "StrongPass123!",
        },
    )

    token = login.json()["access_token"]
    tampered_token = token[:-5] + "abcde"

    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {tampered_token}"},
    )

    assert response.status_code == 401

def test_login_rate_limit(client):
    from app.core.rate_limit import limiter

    limiter.reset()

    payload = {
        "email": "ratelimit@example.com",
        "password": "WrongPassword123!",
    }

    responses = [
        client.post("/api/v1/auth/login", json=payload)
        for _ in range(6)
    ]

    assert all(response.status_code == 401 for response in responses[:5])
    assert responses[5].status_code == 429

    limiter.reset()

def test_logout_success(client):
    client.post(
        "/api/v1/auth/register",
        json={
            "tenant_name": "Logout Company",
            "tenant_slug": "logout-company",
            "full_name": "Logout User",
            "email": "logout@example.com",
            "password": "StrongPass123!",
        },
    )

    login = client.post(
        "/api/v1/auth/login",
        json={
            "email": "logout@example.com",
            "password": "StrongPass123!",
        },
    )
    token = login.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    logout = client.post("/api/v1/auth/logout", headers=headers)
    assert logout.status_code == 204

    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 401


def test_logout_without_token(client):
    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 401
