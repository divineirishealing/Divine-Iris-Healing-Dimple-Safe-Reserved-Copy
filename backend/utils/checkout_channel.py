"""Classify how a checkout started: Stripe, India landing, India QR, dashboard, pay link."""
from __future__ import annotations

from typing import Any, Dict, Optional

CHECKOUT_CHANNEL_LABELS: Dict[str, str] = {
    "stripe": "Stripe",
    "india_page": "India page",
    "india_qr": "India QR",
    "dashboard": "Dashboard",
    "payment_link": "Pay link",
}


def checkout_channel_label(channel: str) -> str:
    key = (channel or "").strip().lower()
    return CHECKOUT_CHANNEL_LABELS.get(key, "Stripe" if key == "website" else (key or "Stripe"))


def enrollment_from_india_landing_page(enrollment: dict, txn: Optional[dict] = None) -> bool:
    """
    True only when the booker started on a dedicated /india/* landing (or india_landing API).
    Main www enroll / cart / free checkout must not match.
    """
    e = enrollment or {}
    t = txn or {}
    created_via = str(t.get("created_via") or e.get("created_via") or "").strip().lower()
    if created_via == "india_landing":
        return True
    landing = str(e.get("landing_path") or "").strip()
    return landing.startswith("/india/")


def resolve_checkout_channel(enrollment: dict, txn: Optional[dict] = None) -> str:
    """
    Return a stable channel key for admin reports.
    - stripe: www enroll, cart, Stripe Checkout, Razorpay on main site, free enrollments
    - india_page: /india/* Razorpay landing only
    - india_qr: Razorpay Payment Link scanned from poster / WhatsApp QR
    """
    e = enrollment or {}
    t = txn or {}

    if t.get("razorpay_payment_link"):
        return "india_qr"

    if e.get("payment_request_id") or e.get("enrollment_origin") == "payment_link":
        return "payment_link"
    if e.get("dashboard_checkout_ready") or e.get("dashboard_mixed_total") is not None:
        return "dashboard"

    created_via = str(t.get("created_via") or e.get("created_via") or "").strip().lower()
    if created_via == "india_landing_plink":
        return "india_qr"
    utm = e.get("ad_utm") if isinstance(e.get("ad_utm"), dict) else {}
    if str(utm.get("utm_medium") or "").strip().lower() == "razorpay_plink":
        return "india_qr"

    if enrollment_from_india_landing_page(e, t):
        return "india_page"

    provider = str(t.get("payment_provider") or "").strip().lower()
    pm = str(t.get("payment_method") or e.get("payment_method") or "").strip().lower()
    session = str(t.get("stripe_session_id") or e.get("stripe_session_id") or "").strip()

    if provider == "stripe" or pm == "stripe" or session.startswith("cs_"):
        return "stripe"
    if session.startswith("free_") or t.get("is_free") or e.get("is_free"):
        return "stripe"

    stored = str(e.get("checkout_channel") or "").strip().lower()
    if stored in CHECKOUT_CHANNEL_LABELS:
        # Normalize legacy mis-tags on main-site INR / Razorpay rows.
        if stored == "india_page" and not enrollment_from_india_landing_page(e, t):
            return "stripe"
        return stored

    # Main-site Razorpay (rz_*), INR www enroll, etc. → website / Stripe bucket in admin.
    return "stripe"


def checkout_channel_fields(enrollment: dict, txn: Optional[dict] = None) -> Dict[str, Any]:
    channel = resolve_checkout_channel(enrollment, txn)
    return {
        "checkout_channel": channel,
        "checkout_channel_label": checkout_channel_label(channel),
        # Legacy bucket for existing filters (dashboard / payment_link / website)
        "enrollment_origin": _legacy_enrollment_origin(enrollment, channel),
    }


def _legacy_enrollment_origin(enrollment: dict, channel: str) -> str:
    if channel in ("dashboard", "payment_link"):
        return channel
    if channel in ("india_page", "india_qr"):
        return "website"
    return "website"