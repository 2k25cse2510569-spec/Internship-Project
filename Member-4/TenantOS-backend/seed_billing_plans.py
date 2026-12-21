from decimal import Decimal

from app.db.session import SessionLocal
from app.models import SubscriptionPlan

plans = [
    {
        "name": "Free",
        "slug": "free",
        "description": "Free plan for getting started.",
        "price": Decimal("0.00"),
        "currency": "INR",
        "billing_interval": "monthly",
        "trial_days": 0,
        "is_active": True,
    },
    {
        "name": "Basic",
        "slug": "basic",
        "description": "Essential features for small teams.",
        "price": Decimal("499.00"),
        "currency": "INR",
        "billing_interval": "monthly",
        "trial_days": 7,
        "is_active": True,
    },
    {
        "name": "Pro",
        "slug": "pro",
        "description": "Advanced features for growing teams.",
        "price": Decimal("1499.00"),
        "currency": "INR",
        "billing_interval": "monthly",
        "trial_days": 14,
        "is_active": True,
    },
]

db = SessionLocal()

try:
    for plan_data in plans:
        existing = (
            db.query(SubscriptionPlan)
            .filter_by(slug=plan_data["slug"])
            .first()
        )

        if existing:
            print(f"Already exists: {plan_data['name']}")
        else:
            db.add(SubscriptionPlan(**plan_data))
            print(f"Added: {plan_data['name']}")

    db.commit()

    print("\nAvailable plans:")
    for plan in db.query(SubscriptionPlan).order_by(
        SubscriptionPlan.price
    ).all():
        print(f"{plan.name}: {plan.currency} {plan.price}/{plan.billing_interval}")

except Exception:
    db.rollback()
    raise
finally:
    db.close()
