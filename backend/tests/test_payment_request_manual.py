from routes.payment_requests import (
    MANUAL_PAYMENT_METHODS,
    _checkout_state_for_row,
    _down_then_emi_amounts,
    _quarter_plus_nine_monthly_amounts,
)


def test_manual_payment_methods_include_gpay_cash():
    assert "gpay" in MANUAL_PAYMENT_METHODS
    assert "cash" in MANUAL_PAYMENT_METHODS
    assert "stripe" in MANUAL_PAYMENT_METHODS


def test_checkout_state_single_payment():
    row = {"amount": 100, "installments_enabled": False, "status": "active"}
    state = _checkout_state_for_row(row)
    assert state["checkout_amount"] == 100


def test_checkout_state_pay_as_you_wish():
    row = {
        "amount": 500,
        "pay_as_you_wish": True,
        "minimum_amount": 100,
        "installments_enabled": False,
        "status": "active",
    }
    state = _checkout_state_for_row(row)
    assert state["pay_as_you_wish"] is True
    assert state["suggested_amount"] == 500
    assert state["minimum_amount"] == 100
    assert state["checkout_amount"] == 0


def test_quarter_plus_nine_monthly_splits_twelve_months():
    amounts = _quarter_plus_nine_monthly_amounts(1200.0)
    assert len(amounts) == 10
    assert amounts[0] == 300.0
    assert amounts[1] == 100.0
    assert sum(amounts) == 1200.0


def test_checkout_state_annual_emi_first_is_quarter():
    row = {
        "amount": 1200,
        "installments_enabled": True,
        "installment_plan": "quarter_then_monthly",
        "num_installments": 10,
        "installment_amounts": _quarter_plus_nine_monthly_amounts(1200),
        "installments_paid": 0,
    }
    state = _checkout_state_for_row(row)
    assert state["checkout_amount"] == 300.0
    assert state["num_installments"] == 10


def test_down_then_emi_custom_percent():
    amounts = _down_then_emi_amounts(1000.0, 30.0, 6)
    assert len(amounts) == 7
    assert amounts[0] == 300.0
    assert sum(amounts) == 1000.0
    assert len(set(amounts[1:])) <= 2  # equal EMIs ± cent remainder


def test_resolve_installment_setup_flexi_via_payment_mode():
    from routes.payment_requests import CreatePaymentRequestBody, _resolve_installment_setup

    body = CreatePaymentRequestBody(
        title="Test",
        amount=1000,
        currency="inr",
        payment_mode="flexi",
        installments_enabled=True,
        installment_plan="equal",
        num_installments=2,
        minimum_amount=100,
    )
    setup = _resolve_installment_setup(body)
    assert setup["installment_plan"] == "flexi"
    assert setup["num_installments"] == 0
    assert setup["payment_mode"] == "flexi"


def test_resolve_installment_setup_equal_two_installments():
    from routes.payment_requests import CreatePaymentRequestBody, _resolve_installment_setup

    body = CreatePaymentRequestBody(
        title="SoulSync Annual",
        amount=151_200,
        currency="inr",
        payment_mode="fixed_schedule",
        installments_enabled=True,
        installment_plan="equal",
        num_installments=2,
    )
    setup = _resolve_installment_setup(body)
    assert setup["installment_plan"] == "equal"
    assert setup["num_installments"] == 2


def test_checkout_state_flexi_installments():
    row = {
        "amount": 1000,
        "installments_enabled": True,
        "installment_plan": "flexi",
        "minimum_amount": 100,
        "installment_payments": [{"amount": 250, "paid_at": "2026-01-01T00:00:00+00:00"}],
    }
    state = _checkout_state_for_row(row)
    assert state["flexi"] is True
    assert state["balance_remaining"] == 750.0
    assert state["amount_paid_so_far"] == 250.0
    assert state["minimum_amount"] == 100.0
