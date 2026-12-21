"""Payment gateway abstraction and Razorpay integration."""

import hashlib
import hmac
import os
from dataclasses import dataclass
from typing import Protocol


@dataclass
class PaymentOrder:
    order_id: str
    amount: int
    currency: str
    status: str


class PaymentGateway(Protocol):
    def create_order(
        self,
        *,
        amount: int,
        currency: str,
        receipt: str,
    ) -> PaymentOrder:
        ...

    def verify_payment(
        self,
        *,
        order_id: str,
        payment_id: str,
        signature: str,
    ) -> bool:
        ...


class RazorpayGateway:
    """Razorpay provider adapter."""

    def __init__(self):
        key_id = os.getenv("RAZORPAY_KEY_ID")
        key_secret = os.getenv("RAZORPAY_KEY_SECRET")

        if not key_id or not key_secret:
            raise RuntimeError("Razorpay credentials are not configured")

        import razorpay

        self.key_secret = key_secret
        self.client = razorpay.Client(auth=(key_id, key_secret))

    def create_order(
        self,
        *,
        amount: int,
        currency: str,
        receipt: str,
    ) -> PaymentOrder:
        if amount <= 0:
            raise ValueError("Payment amount must be greater than zero")

        order = self.client.order.create(
            data={
                "amount": amount,
                "currency": currency,
                "receipt": receipt,
            }
        )

        return PaymentOrder(
            order_id=order["id"],
            amount=order["amount"],
            currency=order["currency"],
            status=order["status"],
        )

    def verify_payment(
        self,
        *,
        order_id: str,
        payment_id: str,
        signature: str,
    ) -> bool:
        try:
            self.client.utility.verify_payment_signature(
                {
                    "razorpay_order_id": order_id,
                    "razorpay_payment_id": payment_id,
                    "razorpay_signature": signature,
                }
            )
            return True
        except Exception:
            return False

    def verify_captured_payment(
        self,
        *,
        order_id: str,
        payment_id: str,
        amount: int,
        currency: str,
    ) -> bool:
        try:
            payment = self.client.payment.fetch(payment_id)

            return (
                payment.get("order_id") == order_id
                and payment.get("status") == "captured"
                and payment.get("amount") == amount
                and payment.get("currency") == currency
            )
        except Exception:
            return False

    def verify_webhook(self, *, payload: bytes, signature: str) -> bool:
        webhook_secret = os.getenv("RAZORPAY_WEBHOOK_SECRET")

        if not webhook_secret or not signature:
            return False

        expected = hmac.new(
            webhook_secret.encode("utf-8"),
            payload,
            hashlib.sha256,
        ).hexdigest()

        return hmac.compare_digest(expected, signature)
