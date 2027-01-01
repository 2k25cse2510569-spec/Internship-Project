"""Payment order and verification services."""

from decimal import Decimal
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import Invoice, Payment
from app.services.payment_gateway import RazorpayGateway


def create_payment_order(
    db: Session,
    *,
    tenant_id: UUID,
    invoice_id: UUID,
) -> Payment:
    invoice = (
        db.query(Invoice)
        .filter(
            Invoice.id == invoice_id,
            Invoice.tenant_id == tenant_id,
        )
        .with_for_update()
        .first()
    )

    if invoice is None:
        raise ValueError("Invoice not found")

    if invoice.status == "paid":
        raise ValueError("Invoice is already paid")

    if invoice.status not in ("open", "overdue"):
        raise ValueError("Invoice is not payable")

    existing = (
        db.query(Payment)
        .filter(
            Payment.invoice_id == invoice.id,
            Payment.tenant_id == tenant_id,
            Payment.status == "pending",
            Payment.gateway_order_id.isnot(None),
        )
        .first()
    )

    if existing:
        return existing

    if invoice.total <= Decimal("0"):
        raise ValueError("Invoice amount must be greater than zero")

    amount_paise = int(invoice.total * 100)

    gateway = RazorpayGateway()

    order = gateway.create_order(
        amount=amount_paise,
        currency=invoice.currency,
        receipt=invoice.invoice_number,
    )

    # Validate Razorpay's response before saving the payment.
    if (
        order.amount != amount_paise
        or order.currency != invoice.currency
        or not order.order_id
    ):
        raise RuntimeError("Razorpay returned invalid order details")

    payment = Payment(
        tenant_id=tenant_id,
        invoice_id=invoice.id,
        gateway="razorpay",
        gateway_order_id=order.order_id,
        amount=invoice.total,
        currency=invoice.currency,
        status="pending",
    )

    try:
        db.add(payment)
        db.commit()
        db.refresh(payment)
        return payment
    except Exception:
        db.rollback()
        raise


def verify_and_complete_payment(
    db: Session,
    *,
    tenant_id: UUID,
    order_id: str,
    payment_id: str,
    signature: str,
) -> Payment:
    from datetime import datetime, timezone

    payment = (
        db.query(Payment)
        .filter(
            Payment.tenant_id == tenant_id,
            Payment.gateway_order_id == order_id,
            Payment.gateway == "razorpay",
        )
        .with_for_update()
        .first()
    )

    if payment is None:
        raise ValueError("Payment order not found")

    if payment.status == "success":
        if payment.gateway_payment_id == payment_id:
            return payment
        raise ValueError("Payment already completed with another transaction")

    if payment.status != "pending":
        raise ValueError("Payment is not pending")

    invoice = (
        db.query(Invoice)
        .filter(
            Invoice.id == payment.invoice_id,
            Invoice.tenant_id == tenant_id,
        )
        .with_for_update()
        .first()
    )

    if invoice is None or invoice.status == "paid":
        raise ValueError("Invoice is unavailable or already paid")

    gateway = RazorpayGateway()

    if not gateway.verify_payment(
        order_id=order_id,
        payment_id=payment_id,
        signature=signature,
    ):
        raise ValueError("Invalid payment signature")

    if not gateway.verify_captured_payment(
        order_id=order_id,
        payment_id=payment_id,
        amount=int(payment.amount * 100),
        currency=payment.currency,
    ):
        raise ValueError("Payment is not captured or payment details do not match")

    now = datetime.now(timezone.utc)

    try:
        payment.gateway_payment_id = payment_id
        payment.status = "success"
        payment.paid_at = now

        invoice.status = "paid"
        invoice.paid_at = now

        if invoice.subscription_id:
            from app.models import TenantSubscription

            subscription = (
                db.query(TenantSubscription)
                .filter(
                    TenantSubscription.id == invoice.subscription_id,
                    TenantSubscription.tenant_id == tenant_id,
                )
                .with_for_update()
                .first()
            )

            if subscription and subscription.status == "pending":
                subscription.status = "active"

        db.commit()
        db.refresh(payment)
        return payment

    except Exception:
        db.rollback()
        raise


def process_razorpay_webhook(
    db: Session,
    *,
    payload: bytes,
    signature: str,
) -> str:
    import json
    from datetime import datetime, timezone
    from app.models import TenantSubscription

    gateway = RazorpayGateway()

    if not gateway.verify_webhook(payload=payload, signature=signature):
        raise ValueError("Invalid Razorpay webhook signature")

    try:
        event = json.loads(payload)
    except (ValueError, UnicodeDecodeError):
        raise ValueError("Invalid webhook payload")

    if event.get("event") != "payment.captured":
        return "Event ignored"

    entity = (
        event.get("payload", {})
        .get("payment", {})
        .get("entity", {})
    )

    order_id = entity.get("order_id")
    payment_id = entity.get("id")

    if not order_id or not payment_id:
        raise ValueError("Missing payment identifiers")

    payment = (
        db.query(Payment)
        .filter(
            Payment.gateway_order_id == order_id,
            Payment.gateway == "razorpay",
        )
        .with_for_update()
        .first()
    )

    if payment is None:
        raise ValueError("Payment order not found")

    if payment.status == "success":
        if payment.gateway_payment_id == payment_id:
            return "Payment already processed"
        raise ValueError("Payment already completed with another transaction")

    if payment.status != "pending":
        raise ValueError("Payment is not pending")

    invoice = (
        db.query(Invoice)
        .filter(
            Invoice.id == payment.invoice_id,
            Invoice.tenant_id == payment.tenant_id,
        )
        .with_for_update()
        .first()
    )

    if invoice is None or invoice.status == "paid":
        raise ValueError("Invoice is unavailable or already paid")

    if not gateway.verify_captured_payment(
        order_id=order_id,
        payment_id=payment_id,
        amount=int(payment.amount * 100),
        currency=payment.currency,
    ):
        raise ValueError("Payment capture could not be verified")

    try:
        now = datetime.now(timezone.utc)

        payment.gateway_payment_id = payment_id
        payment.status = "success"
        payment.paid_at = now

        invoice.status = "paid"
        invoice.paid_at = now

        if invoice.subscription_id:
            subscription = (
                db.query(TenantSubscription)
                .filter(
                    TenantSubscription.id == invoice.subscription_id,
                    TenantSubscription.tenant_id == payment.tenant_id,
                )
                .with_for_update()
                .first()
            )

            if subscription and subscription.status == "pending":
                subscription.status = "active"

        db.commit()
        return "Payment processed successfully"

    except Exception:
        db.rollback()
        raise
