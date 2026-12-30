"""Shared booker email must not mark every participant as annual self seat."""
from routes.student import _enrollment_participant_is_booker, _participant_seat_rows_for_program_line
from utils.enrollment_cart_programs import (
    _match_participant_seat_row,
    _stored_participant_seats_need_booker_fixup,
)


def test_booker_seat_requires_name_when_email_shared():
    enrollment = {
        "booker_name": "Jesal Mehta",
        "booker_email": "jesal@example.com",
    }
    jesal = {"name": "Jesal Mehta", "email": "jesal@example.com", "program_id": "p1"}
    nalin = {"name": "Nalin Vora", "email": "jesal@example.com", "program_id": "p1"}
    assert _enrollment_participant_is_booker(jesal, enrollment)
    assert not _enrollment_participant_is_booker(nalin, enrollment)


def test_participant_seat_rows_use_self_only_for_booker():
    enrollment = {
        "booker_name": "Jesal Mehta",
        "booker_email": "jesal@example.com",
        "participants": [
            {"name": "Jesal Mehta", "email": "jesal@example.com", "program_id": "amrp"},
            {"name": "Nalin Vora", "email": "jesal@example.com", "program_id": "amrp"},
        ],
    }
    pricing = {
        "self_after_promos": 16500.0,
        "immediate_family_only_count": 1,
        "immediate_family_only_after_promos": 18000.0,
        "extended_guest_count": 0,
        "annual_household_peer_count": 0,
    }
    rows = _participant_seat_rows_for_program_line(
        enrollment,
        "amrp",
        "inr",
        pricing,
        client={},
        fam_by_row={},
        include_self=True,
        household_peer_ids=set(),
        included_in_package=False,
        annual_package_program_ids=[],
        program={},
    )
    by_name = {r["participant_name"]: r for r in rows}
    assert by_name["Jesal Mehta"]["seat_price"] == 16500.0
    assert by_name["Jesal Mehta"]["pricing_bucket"] == "self"
    assert by_name["Nalin Vora"]["seat_price"] == 18000.0
    assert by_name["Nalin Vora"]["pricing_bucket"] == "plain"


def test_match_seat_row_by_name_when_email_shared():
    seats = [
        {
            "participant_name": "Jesal Mehta",
            "participant_email": "jesal@example.com",
            "seat_price": 16500,
            "pricing_bucket": "self",
        },
        {
            "participant_name": "Nalin Vora",
            "participant_email": "jesal@example.com",
            "seat_price": 18000,
            "pricing_bucket": "plain",
        },
    ]
    nalin = {"name": "Nalin Vora", "email": "jesal@example.com"}
    hit = _match_participant_seat_row(nalin, seats)
    assert hit and hit["seat_price"] == 18000


def test_stored_breakdown_fixup_detects_wrong_self_bucket():
    enrollment = {"booker_name": "Jesal Mehta"}
    stored = [
        {
            "participant_seats": [
                {"participant_name": "Nalin Vora", "pricing_bucket": "self", "seat_price": 16500},
            ]
        }
    ]
    assert _stored_participant_seats_need_booker_fixup(enrollment, stored)