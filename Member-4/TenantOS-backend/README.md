# TenantOS Backend

Multi-tenant SaaS backend built with FastAPI and PostgreSQL.

## Features
- JWT authentication and Argon2id password hashing
- Tenant and user management with tenant isolation
- Subscription plans, invoices and payments
- Razorpay order, payment and webhook verification
- Alembic database migrations
- Login rate limiting with SlowAPI
- Automated tests with pytest

## Setup
```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Configure PostgreSQL credentials in `.env`, then start PostgreSQL and apply migrations:
```bash
sudo pg_ctlcluster 18 main start
python -m alembic upgrade head
python seed_billing_plans.py
```

## Run
```bash
uvicorn app.main:app --reload
```
Swagger: http://127.0.0.1:8000/docs

## Tests
```bash
pytest -v
```

## Razorpay Configuration
Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in the environment when configuring payment integration. Use test credentials during development.
