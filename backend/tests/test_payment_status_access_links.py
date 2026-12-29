"""Unpaid checkouts must not expose workshop access links via status API helpers."""
from routes.payments import program_links_from_program_doc, transaction_payment_confirmed


def test_transaction_payment_confirmed_requires_paid():
    assert transaction_payment_confirmed({"payment_status": "paid"})
    assert transaction_payment_confirmed({"payment_status": "Paid"})
    assert not transaction_payment_confirmed({"payment_status": "pending"})
    assert not transaction_payment_confirmed({"payment_status": "unpaid"})
    assert not transaction_payment_confirmed({})


def test_program_links_from_program_doc_respects_flags():
    program = {
        "show_whatsapp_link": True,
        "whatsapp_group_link": "https://chat.whatsapp.com/example",
        "show_zoom_link": False,
        "zoom_link": "https://zoom.us/j/secret",
    }
    links = program_links_from_program_doc(program)
    assert links.get("whatsapp_group_link") == program["whatsapp_group_link"]
    assert "zoom_link" not in links