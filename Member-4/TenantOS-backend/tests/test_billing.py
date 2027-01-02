"""Tests for billing and Razorpay payment processing."""

import json
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.models import Tenant, Invoice, Payment
from app.services import payment_service


def create_test_payment(db_session):
    tenant = Tenant(
        name="Billing Test Company",
        slug="billing-test-company",
    )
    db_session.add(tenant)
    db_session.flush()

    invoice = Invoice(
        tenant_id=tenant.id,
        invoice_number="INV-TEST-001",
        subtotal=Decimal("499.00"),
        tax=Decimal("0.00"),
        total=Decimal("499.00"),
        currency="INR",
        status="open",
        issued_at=datetime.now(timezone.utc),
    )
    db_session.add(invoice)
    db_session.flush()

    payment = Payment(
        tenant_id=tenant.id,
        invoice_id=invoice.id,
        gateway="razorpay",
        gateway_order_id="order_test_123",
        amount=Decimal("499.00"),
        currency="INR",
        status="pending",
    )
    db_session.add(payment)
    db_session.commit()

    return tenant, invoice, payment


def webhook_payload():
    return json.dumps({
        "event": "payment.captured",
        "payload": {
            "payment": {
                "entity": {
                    "id": "pay_test_123",
                    "order_id": "order_test_123",
                    "status": "captured",
                }
            }
        },
    }).encode("utf-8")


class FakeRazorpayGateway:
    webhook_valid = True
    captured_valid = True

    def verify_webhook(self, *, payload, signature):
        return self.webhook_valid

    def verify_captured_payment(
        self, *, order_id, payment_id, amount, currency
    ):
        return self.captured_valid


def test_webhook_rejects_invalid_signature(db_session, monkeypatch):
    create_test_payment(db_session)

    FakeRazorpayGateway.webhook_valid = False
    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    with pytest.raises(ValueError, match="Invalid Razorpay webhook signature"):
        payment_service.process_razorpay_webhook(
            db_session,
            payload=webhook_payload(),
            signature="invalid",
        )

    FakeRazorpayGateway.webhook_valid = True


def test_webhook_rejects_unknown_order(db_session, monkeypatch):
    FakeRazorpayGateway.webhook_valid = True
    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    with pytest.raises(ValueError, match="Payment order not found"):
        payment_service.process_razorpay_webhook(
            db_session,
            payload=webhook_payload(),
            signature="valid",
        )


def test_webhook_processes_captured_payment(db_session, monkeypatch):
    tenant, invoice, payment = create_test_payment(db_session)

    FakeRazorpayGateway.webhook_valid = True
    FakeRazorpayGateway.captured_valid = True
    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    result = payment_service.process_razorpay_webhook(
        db_session,
        payload=webhook_payload(),
        signature="valid",
    )

    db_session.refresh(payment)
    db_session.refresh(invoice)

    assert result == "Payment processed successfully"
    assert payment.status == "success"
    assert payment.gateway_payment_id == "pay_test_123"
    assert payment.paid_at is not None
    assert invoice.status == "paid"
    assert invoice.paid_at is not None


def test_webhook_is_idempotent(db_session, monkeypatch):
    create_test_payment(db_session)

    FakeRazorpayGateway.webhook_valid = True
    FakeRazorpayGateway.captured_valid = True
    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    first = payment_service.process_razorpay_webhook(
        db_session, payload=webhook_payload(), signature="valid"
    )
    second = payment_service.process_razorpay_webhook(
        db_session, payload=webhook_payload(), signature="valid"
    )

    assert first == "Payment processed successfully"
    assert second == "Payment already processed"


def test_webhook_rejects_unverified_captured_payment(
    db_session, monkeypatch
):
    create_test_payment(db_session)

    FakeRazorpayGateway.webhook_valid = True
    FakeRazorpayGateway.captured_valid = False
    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    with pytest.raises(ValueError, match="Payment capture could not be verified"):
        payment_service.process_razorpay_webhook(
            db_session,
            payload=webhook_payload(),
            signature="valid",
        )

    FakeRazorpayGateway.captured_valid = True


def test_billing_lists_are_tenant_isolated(db_session):
    from app.services import billing_service

    tenant, invoice, payment = create_test_payment(db_session)

    other_tenant = Tenant(
        name="Other Company",
        slug="other-company",
    )
    db_session.add(other_tenant)
    db_session.commit()

    assert billing_service.list_invoices(
        db_session, other_tenant.id
    ) == []

    assert billing_service.list_payments(
        db_session, other_tenant.id
    ) == []


def test_other_tenant_cannot_create_payment_order(
    db_session, monkeypatch
):
    from app.services import payment_service

    tenant, invoice, payment = create_test_payment(db_session)

    other_tenant = Tenant(
        name="Other Company",
        slug="other-company",
    )
    db_session.add(other_tenant)
    db_session.commit()

    with pytest.raises(ValueError, match="Invoice not found"):
        payment_service.create_payment_order(
            db_session,
            tenant_id=other_tenant.id,
            invoice_id=invoice.id,
        )


def test_other_tenant_cannot_verify_payment(
    db_session, monkeypatch
):
    tenant, invoice, payment = create_test_payment(db_session)

    other_tenant = Tenant(
        name="Other Company",
        slug="other-company",
    )
    db_session.add(other_tenant)
    db_session.commit()

    with pytest.raises(ValueError, match="Payment order not found"):
        payment_service.verify_and_complete_payment(
            db_session,
            tenant_id=other_tenant.id,
            order_id=payment.gateway_order_id,
            payment_id="pay_test_123",
            signature="invalid",
        )


@pytest.mark.parametrize(
    "method,path",
    [
        ("get", "/api/v1/billing/invoices"),
        ("get", "/api/v1/billing/payments"),
        ("get", "/api/v1/billing/subscriptions/me"),
        ("post", "/api/v1/billing/subscriptions"),
        ("delete", "/api/v1/billing/subscriptions/me"),
        ("post", "/api/v1/billing/payments/order"),
        ("post", "/api/v1/billing/payments/verify"),
    ],
)
def test_billing_protected_endpoints_require_authentication(
    client, method, path
):
    response = client.request(method.upper(), path, json={} if method == "post" else None)
    assert response.status_code == 401

class FakeOrderGateway:
    response = None

    def __init__(self):
        pass

    def create_order(self, *, amount, currency, receipt):
        return self.response


def test_payment_order_is_created_successfully(db_session, monkeypatch):
    tenant, invoice, payment = create_test_payment(db_session)

    # Allow a fresh order to be created.
    payment.status = "failed"
    db_session.commit()

    FakeOrderGateway.response = SimpleNamespace(
        order_id="order_new_123",
        amount=49900,
        currency="INR",
        status="created",
    )

    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeOrderGateway
    )

    result = payment_service.create_payment_order(
        db_session,
        tenant_id=tenant.id,
        invoice_id=invoice.id,
    )

    assert result.gateway_order_id == "order_new_123"
    assert result.amount == Decimal("499.00")
    assert result.currency == "INR"
    assert result.status == "pending"


@pytest.mark.parametrize(
    "amount,currency,order_id",
    [
        (50000, "INR", "order_new_123"),
        (49900, "USD", "order_new_123"),
        (49900, "INR", ""),
    ],
)
def test_payment_order_rejects_invalid_gateway_response(
    db_session, monkeypatch, amount, currency, order_id
):
    tenant, invoice, payment = create_test_payment(db_session)

    payment.status = "failed"
    db_session.commit()

    FakeOrderGateway.response = SimpleNamespace(
        order_id=order_id,
        amount=amount,
        currency=currency,
        status="created",
    )

    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeOrderGateway
    )

    with pytest.raises(RuntimeError, match="invalid order details"):
        payment_service.create_payment_order(
            db_session,
            tenant_id=tenant.id,
            invoice_id=invoice.id,
        )

    assert db_session.query(Payment).filter(
        Payment.gateway_order_id == order_id,
        Payment.invoice_id == invoice.id,
    ).count() == 0


def test_webhook_rejects_malformed_json(db_session, monkeypatch):
    FakeRazorpayGateway.webhook_valid = True

    monkeypatch.setattr(
        payment_service, "RazorpayGateway", FakeRazorpayGateway
    )

    with pytest.raises(ValueError, match="Invalid webhook payload"):
        payment_service.process_razorpay_webhook(
            db_session,
            payload=b"{invalid-json",
            signature="valid",
        )


from app.services import billing_service


def create_test_subscription(db_session, status="active"):
    from app.models import SubscriptionPlan, TenantSubscription

    tenant = Tenant(
        name="Subscription Test Company",
        slug="subscription-test-company",
    )
    db_session.add(tenant)
    db_session.flush()

    plan = SubscriptionPlan(
        name="Test Plan",
        slug="test-plan",
        description="Testing subscription lifecycle",
        price=Decimal("499.00"),
        currency="INR",
        billing_interval="monthly",
        trial_days=0,
        is_active=True,
    )
    db_session.add(plan)
    db_session.flush()

    now = datetime.now(timezone.utc)
    subscription = TenantSubscription(
        tenant_id=tenant.id,
        plan_id=plan.id,
        status=status,
        starts_at=now,
        current_period_start=now,
        current_period_end=now.replace(day=28),
        cancel_at_period_end=False,
    )
    db_session.add(subscription)
    db_session.commit()

    return tenant, subscription


def test_subscription_cancellation_is_scheduled(db_session):
    tenant, subscription = create_test_subscription(db_session)

    result = billing_service.cancel_subscription(
        db_session,
        tenant_id=tenant.id,
    )

    assert result.cancel_at_period_end is True
    assert result.status == "active"


def test_subscription_cannot_be_cancelled_twice(db_session):
    tenant, subscription = create_test_subscription(db_session)

    billing_service.cancel_subscription(
        db_session,
        tenant_id=tenant.id,
    )

    with pytest.raises(ValueError, match="already scheduled"):
        billing_service.cancel_subscription(
            db_session,
            tenant_id=tenant.id,
        )


def test_pending_subscription_cannot_be_cancelled(db_session):
    tenant, subscription = create_test_subscription(
        db_session,
        status="pending",
    )

    with pytest.raises(ValueError, match="Pending subscription"):
        billing_service.cancel_subscription(
            db_session,
            tenant_id=tenant.id,
        )


def test_missing_subscription_cannot_be_cancelled(db_session):
    tenant = Tenant(
        name="No Subscription Company",
        slug="no-subscription-company",
    )
    db_session.add(tenant)
    db_session.commit()

    with pytest.raises(ValueError, match="No active subscription"):
        billing_service.cancel_subscription(
            db_session,
            tenant_id=tenant.id,
        )

