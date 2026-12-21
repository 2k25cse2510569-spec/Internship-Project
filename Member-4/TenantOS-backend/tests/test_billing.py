"""Tests for billing and Razorpay payment processing."""

import json
from datetime import datetime, timezone
from decimal import Decimal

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
