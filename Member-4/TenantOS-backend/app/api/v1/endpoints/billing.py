"""Billing and subscription API endpoints."""

from fastapi import APIRouter, HTTPException, Request, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.billing import (
    SubscriptionCreate,
    SubscriptionPlanResponse,
    SubscriptionResponse,
    InvoiceResponse,
    PaymentResponse,
    PaymentOrderCreate,
    PaymentVerificationRequest,
)
from app.services import billing_service

router = APIRouter(prefix="/billing", tags=["Billing"])


@router.get("/plans", response_model=list[SubscriptionPlanResponse])
def get_plans(db: DbSession):
    return billing_service.list_plans(db)


@router.post(
    "/subscriptions",
    response_model=SubscriptionResponse,
    status_code=status.HTTP_201_CREATED,
)
def subscribe(
    payload: SubscriptionCreate,
    current_user: CurrentUser,
    db: DbSession,
):
    try:
        return billing_service.create_subscription(
            db,
            tenant_id=current_user.tenant_id,
            plan_id=payload.plan_id,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.get("/subscriptions/me", response_model=SubscriptionResponse)
def get_my_subscription(current_user: CurrentUser, db: DbSession):
    subscription = billing_service.get_current_subscription(
        db, current_user.tenant_id
    )

    if subscription is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No current subscription found",
        )

    return subscription


@router.delete("/subscriptions/me", response_model=SubscriptionResponse)
def cancel_my_subscription(current_user: CurrentUser, db: DbSession):
    try:
        return billing_service.cancel_subscription(
            db, tenant_id=current_user.tenant_id
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


@router.get("/invoices", response_model=list[InvoiceResponse])
def get_invoices(current_user: CurrentUser, db: DbSession):
    return billing_service.list_invoices(db, current_user.tenant_id)


@router.get("/payments", response_model=list[PaymentResponse])
def get_payments(current_user: CurrentUser, db: DbSession):
    return billing_service.list_payments(db, current_user.tenant_id)


@router.post("/payments/order", response_model=PaymentResponse)
def create_payment_order(
    payload: PaymentOrderCreate,
    current_user: CurrentUser,
    db: DbSession,
):
    from app.services.payment_service import create_payment_order

    try:
        return create_payment_order(
            db,
            tenant_id=current_user.tenant_id,
            invoice_id=payload.invoice_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/payments/verify", response_model=PaymentResponse)
def verify_payment(
    payload: PaymentVerificationRequest,
    current_user: CurrentUser,
    db: DbSession,
):
    from app.services.payment_service import verify_and_complete_payment

    try:
        return verify_and_complete_payment(
            db,
            tenant_id=current_user.tenant_id,
            order_id=payload.order_id,
            payment_id=payload.payment_id,
            signature=payload.signature,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/webhooks/razorpay")
async def razorpay_webhook(
    request: Request,
    db: DbSession,
):
    from app.services.payment_service import process_razorpay_webhook

    signature = request.headers.get("X-Razorpay-Signature", "")
    payload = await request.body()

    try:
        message = process_razorpay_webhook(
            db,
            payload=payload,
            signature=signature,
        )
        return {"status": "ok", "message": message}

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc),
        ) from exc
