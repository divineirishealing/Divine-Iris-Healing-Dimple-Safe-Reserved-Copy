from utils.checkout_channel import (
    resolve_checkout_channel,
    checkout_channel_label,
    enrollment_from_india_landing_page,
)


def test_india_qr_from_payment_link_flag():
    e = {"created_via": "india_landing", "landing_path": "/india/program/x"}
    t = {"razorpay_payment_link": True, "payment_provider": "razorpay"}
    assert resolve_checkout_channel(e, t) == "india_qr"


def test_india_page_form_checkout_started():
    e = {
        "status": "checkout_started",
        "created_via": "india_landing",
        "landing_path": "/india/program/x",
    }
    t = {"payment_provider": "razorpay", "payment_status": "pending", "created_via": "india_landing"}
    assert resolve_checkout_channel(e, t) == "india_page"


def test_stripe_website():
    e = {"currency": "usd"}
    t = {"payment_provider": "stripe", "stripe_session_id": "cs_test_123"}
    assert resolve_checkout_channel(e, t) == "stripe"
    assert checkout_channel_label("india_qr") == "India QR"


def test_main_site_inr_cart_razorpay_not_india_page():
    e = {"currency": "inr", "cart_items": [{"program_id": "p1"}], "booker_country": "IN"}
    t = {"payment_provider": "razorpay", "stripe_session_id": "rz_abc123", "payment_status": "pending"}
    assert resolve_checkout_channel(e, t) == "stripe"
    assert not enrollment_from_india_landing_page(e, t)


def test_free_www_enrollment_inr_not_india_page():
    e = {"currency": "inr", "booker_country": "IN", "is_free": True}
    t = {"amount": 0, "payment_status": "paid", "stripe_session_id": "free_abc123", "is_free": True}
    assert resolve_checkout_channel(e, t) == "stripe"


def test_legacy_stored_india_page_tag_on_www_normalized():
    e = {
        "checkout_channel": "india_page",
        "currency": "inr",
        "booker_country": "IN",
    }
    t = {"stripe_session_id": "free_abc123"}
    assert resolve_checkout_channel(e, t) == "stripe"