"""Billing and subscription API schemas."""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class SubscriptionPlanResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    slug: str
    description: str | None
    price: Decimal
    currency: str
    billing_interval: str
    trial_days: int
    is_active: bool


class SubscriptionCreate(BaseModel):
    plan_id: UUID


class SubscriptionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    tenant_id: UUID
    plan_id: UUID
    status: str
    starts_at: datetime
    current_period_start: datetime
    current_period_end: datetime
    cancel_at_period_end: bool
    canceled_at: datetime | None


class InvoiceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    invoice_number: str
    subtotal: Decimal
    tax: Decimal
    total: Decimal
    currency: str
    status: str
    issued_at: datetime
    due_at: datetime | None
    paid_at: datetime | None


class PaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    invoice_id: UUID
    gateway: str
    gateway_payment_id: str | None
    amount: Decimal
    currency: str
    status: str
    payment_method: str | None
    failure_reason: str | None
    paid_at: datetime | None


class PaymentOrderCreate(BaseModel):
    invoice_id: UUID


class PaymentVerificationRequest(BaseModel):
    order_id: str = Field(min_length=1, max_length=150)
    payment_id: str = Field(min_length=1, max_length=150)
    signature: str = Field(min_length=1, max_length=256)
