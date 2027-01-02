"""Billing and subscription business logic."""

import calendar
import secrets
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import (
    SubscriptionPlan,
    TenantSubscription,
    Invoice,
    Payment,
)


ACTIVE_STATUSES = ("active", "trialing", "past_due", "pending")


def _add_months(value: datetime, months: int) -> datetime:
    """Add calendar months while preserving a valid day."""
    month_index = value.month - 1 + months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


def _period_end(start: datetime, interval: str) -> datetime:
    if interval == "monthly":
        return _add_months(start, 1)
    if interval == "yearly":
        return _add_months(start, 12)
    raise ValueError("Unsupported billing interval")


def list_plans(db: Session) -> list[SubscriptionPlan]:
    """Return available subscription plans."""
    return (
        db.query(SubscriptionPlan)
        .filter(SubscriptionPlan.is_active.is_(True))
        .order_by(SubscriptionPlan.price.asc())
        .all()
    )


def create_subscription(
    db: Session,
    *,
    tenant_id: UUID,
    plan_id: UUID,
) -> TenantSubscription:
    """Subscribe a tenant to a plan and create its initial invoice."""

    plan = (
        db.query(SubscriptionPlan)
        .filter(
            SubscriptionPlan.id == plan_id,
            SubscriptionPlan.is_active.is_(True),
        )
        .first()
    )

    if plan is None:
        raise ValueError("Subscription plan not found or inactive")

    existing = (
        db.query(TenantSubscription)
        .filter(
            TenantSubscription.tenant_id == tenant_id,
            TenantSubscription.status.in_(ACTIVE_STATUSES),
        )
        .first()
    )

    if existing is not None:
        raise ValueError("Tenant already has an active or pending subscription")

    now = datetime.now(timezone.utc)
    period_end = _period_end(now, plan.billing_interval)

    # Free plans activate immediately; paid plans remain pending payment.
    subscription_status = "active" if plan.price == Decimal("0") else "pending"

    try:
        subscription = TenantSubscription(
            tenant_id=tenant_id,
            plan_id=plan.id,
            status=subscription_status,
            starts_at=now,
            current_period_start=now,
            current_period_end=period_end,
        )

        db.add(subscription)
        db.flush()

        invoice = Invoice(
            tenant_id=tenant_id,
            subscription_id=subscription.id,
            invoice_number=(
                f"INV-{now.strftime('%Y%m%d')}-"
                f"{secrets.token_hex(4).upper()}"
            ),
            subtotal=plan.price,
            tax=Decimal("0.00"),
            total=plan.price,
            currency=plan.currency,
            status="paid" if plan.price == Decimal("0") else "open",
            issued_at=now,
            due_at=period_end,
            paid_at=now if plan.price == Decimal("0") else None,
        )

        db.add(invoice)
        db.commit()
        db.refresh(subscription)
        return subscription

    except Exception:
        db.rollback()
        raise


def get_current_subscription(
    db: Session,
    tenant_id: UUID,
) -> TenantSubscription | None:
    """Get the latest subscription belonging to a tenant."""
    return (
        db.query(TenantSubscription)
        .filter(
            TenantSubscription.tenant_id == tenant_id,
            TenantSubscription.status.in_(ACTIVE_STATUSES),
        )
        .order_by(TenantSubscription.created_at.desc())
        .first()
    )

def cancel_subscription(
    db: Session,
    *,
    tenant_id: UUID,
) -> TenantSubscription:
    """Schedule cancellation at the end of the current billing period."""

    subscription = (
        db.query(TenantSubscription)
        .filter(
            TenantSubscription.tenant_id == tenant_id,
            TenantSubscription.status.in_(ACTIVE_STATUSES),
        )
        .order_by(TenantSubscription.created_at.desc())
        .with_for_update()
        .first()
    )

    if subscription is None:
        raise ValueError("No active subscription found")

    if subscription.cancel_at_period_end:
        raise ValueError("Subscription cancellation is already scheduled")

    if subscription.status == "pending":
        raise ValueError("Pending subscription cannot be canceled this way")

    try:
        subscription.cancel_at_period_end = True
        db.commit()
        db.refresh(subscription)
        return subscription
    except Exception:
        db.rollback()
        raise

def list_invoices(
    db: Session,
    tenant_id: UUID,
) -> list[Invoice]:
    """List invoices belonging only to the requested tenant."""
    return (
        db.query(Invoice)
        .filter(Invoice.tenant_id == tenant_id)
        .order_by(Invoice.issued_at.desc())
        .all()
    )


def list_payments(
    db: Session,
    tenant_id: UUID,
) -> list[Payment]:
    """List payment records belonging only to the requested tenant."""
    return (
        db.query(Payment)
        .filter(Payment.tenant_id == tenant_id)
        .order_by(Payment.created_at.desc())
        .all()
    )
