"""Resolve all program titles for multi-program cart / portal checkouts."""
from __future__ import annotations

from typing import Dict, List, Optional, Sequence, Tuple


def _add_title(titles: List[str], raw: Optional[str]) -> None:
    t = (raw or "").strip()
    if t and t not in titles:
        titles.append(t)


def collect_program_titles_from_enrollment(
    enrollment: dict,
    *,
    programs_by_id: Optional[Dict[str, dict]] = None,
) -> List[str]:
    """Unique program titles in cart order (portal lines, cart_items, then participant rows)."""
    if not enrollment:
        return []
    titles: List[str] = []

    for line in enrollment.get("portal_cart_lines") or []:
        if not isinstance(line, dict):
            continue
        pid = str(line.get("program_id") or "").strip()
        if programs_by_id and pid and pid in programs_by_id:
            _add_title(titles, (programs_by_id[pid] or {}).get("title"))
        else:
            _add_title(titles, line.get("program_title") or line.get("title"))

    for ci in enrollment.get("cart_items") or []:
        if not isinstance(ci, dict):
            continue
        pid = str(ci.get("program_id") or ci.get("item_id") or "").strip()
        if programs_by_id and pid and pid in programs_by_id:
            _add_title(titles, (programs_by_id[pid] or {}).get("title"))
        _add_title(titles, ci.get("program_title") or ci.get("item_title"))

    for p in enrollment.get("participants") or []:
        if isinstance(p, dict):
            _add_title(titles, p.get("program_title") or p.get("programTitle"))

    if not titles:
        _add_title(titles, enrollment.get("item_title"))
    elif len(titles) == 1:
        lead = (enrollment.get("item_title") or "").strip()
        if lead and lead not in titles:
            pass
    return titles


def format_program_titles(titles: Sequence[str]) -> str:
    clean = [(t or "").strip() for t in titles if (t or "").strip()]
    if not clean:
        return ""
    if len(clean) == 1:
        return clean[0]
    return " · ".join(clean)


async def hydrate_cart_items_titles(db, cart_items: list, *, currency: str = "") -> list:
    """Attach program_title and catalog line totals for reporting."""
    from routes.enrollment import _per_person_price_for_program

    cur = (currency or "").strip().lower()
    out: list = []
    for ci in cart_items or []:
        if not isinstance(ci, dict):
            continue
        row = dict(ci)
        pid = str(row.get("program_id") or row.get("item_id") or "").strip()
        prog = None
        if pid:
            prog = await db.programs.find_one({"id": pid}, {"_id": 0, "title": 1})
            if prog and not (row.get("program_title") or row.get("item_title")):
                row["program_title"] = (prog.get("title") or "").strip()
        if cur and prog and row.get("line_total") is None:
            try:
                tier = row.get("tier_index")
                per = float(_per_person_price_for_program(prog, tier, cur))
                npc = max(1, int(row.get("participants_count") or 1))
                row["unit_price"] = round(per, 2)
                row["line_total"] = round(per * npc, 2)
                row["currency"] = cur
            except (TypeError, ValueError):
                pass
        out.append(row)
    return out


def _normalize_person_name_key(name: str) -> str:
    return " ".join((name or "").strip().lower().split())


def _match_participant_seat_row(participant: dict, seat_rows: list) -> Optional[dict]:
    if not participant or not seat_rows:
        return None
    pem = (participant.get("email") or "").strip().lower()
    pname = _normalize_person_name_key(participant.get("name") or "")
    # Name first — bookers often use one email for every participant on the form.
    if pname:
        for ps in seat_rows:
            if not isinstance(ps, dict):
                continue
            if pname == _normalize_person_name_key(ps.get("participant_name") or ""):
                return ps
    if pem:
        email_hits = [
            ps
            for ps in seat_rows
            if isinstance(ps, dict) and pem == (ps.get("participant_email") or "").strip().lower()
        ]
        if len(email_hits) == 1:
            return email_hits[0]
    return None


def _enrollment_uses_portal_dashboard_quote(enrollment: dict, txn: Optional[dict] = None) -> bool:
    """Portal Divine Cart bucket pricing — not India landing / public program checkout."""
    e = enrollment or {}
    if not (
        e.get("portal_cart_lines")
        or e.get("dashboard_checkout_ready")
        or e.get("dashboard_mixed_total") is not None
    ):
        return False
    from utils.checkout_channel import resolve_checkout_channel

    return resolve_checkout_channel(e, txn) == "dashboard"


def _checkout_paid_total_and_currency(
    enrollment: dict,
    txn: Optional[dict],
) -> Tuple[Optional[float], str]:
    total = None
    cur = ""
    for src in (txn, enrollment or {}):
        if not isinstance(src, dict):
            continue
        try:
            if total is None and src.get("amount") is not None:
                total = float(src.get("amount"))
        except (TypeError, ValueError):
            pass
        if not cur:
            cur = str(
                src.get("currency")
                or src.get("dashboard_mixed_currency")
                or enrollment.get("currency")
                or ""
            ).strip().lower()
    if total is None:
        try:
            total = float(enrollment.get("dashboard_mixed_total"))
        except (TypeError, ValueError):
            total = None
    if not cur:
        cur = str(enrollment.get("dashboard_mixed_currency") or enrollment.get("currency") or "").strip().lower()
    return total, cur


def _public_checkout_pricing_lines_from_paid(
    enrollment: dict,
    txn: Optional[dict],
    *,
    programs_by_id: Optional[Dict[str, dict]] = None,
) -> List[dict]:
    """India page / Stripe program checkout: per-seat from what was actually charged."""
    total, cur = _checkout_paid_total_and_currency(enrollment, txn)
    if total is None or total <= 0:
        return []

    groups: List[tuple] = []
    seen: Dict[str, int] = {}
    for p in enrollment.get("participants") or []:
        if not isinstance(p, dict):
            continue
        title = (p.get("program_title") or p.get("programTitle") or "").strip()
        pid = str(p.get("program_id") or "").strip()
        if not title and programs_by_id and pid:
            title = (programs_by_id.get(pid) or {}).get("title") or ""
        if not title and not pid:
            pid = str(enrollment.get("item_id") or "").strip()
            if programs_by_id and pid:
                title = (programs_by_id.get(pid) or {}).get("title") or ""
        key = pid or title.lower()
        if not key:
            continue
        if key not in seen:
            seen[key] = len(groups)
            groups.append([title or pid, pid, []])
        groups[seen[key]][2].append(p)

    if not groups and enrollment.get("item_id"):
        pid = str(enrollment.get("item_id") or "").strip()
        title = ""
        if programs_by_id and pid:
            title = (programs_by_id.get(pid) or {}).get("title") or ""
        booker = {
            "name": enrollment.get("booker_name") or "",
            "email": enrollment.get("booker_email") or "",
            "program_id": pid,
            "program_title": title,
        }
        groups.append([title or pid, pid, [booker]])

    if not groups:
        return []

    seat_sum = sum(len(g[2]) for g in groups)
    out: List[dict] = []
    for title, pid, plist in groups:
        seats = max(1, len(plist))
        if seat_sum > 0 and len(groups) > 1:
            line_amt = round(float(total) * (seats / seat_sum), 2)
        else:
            line_amt = round(float(total), 2)
        per = round(line_amt / seats, 2)
        participant_seats = []
        for p in plist:
            participant_seats.append(
                {
                    "participant_name": (p.get("name") or "").strip(),
                    "participant_email": (p.get("email") or "").strip().lower(),
                    "seat_price": per,
                    "currency": cur,
                    "pricing_bucket": "paid_checkout",
                }
            )
        out.append(
            {
                "program_id": pid,
                "program_title": title,
                "participant_count": seats,
                "amount": line_amt,
                "currency": cur,
                "unit_price": per,
                "participant_seats": participant_seats,
                "estimated": False,
            }
        )
    return out


def apply_participant_seat_prices(enrollment: dict, pricing_lines: List[dict]) -> None:
    """Attach seat_price on each participant from portal quote buckets (self / family / extended)."""
    if not enrollment or not pricing_lines:
        return
    participants = enrollment.get("participants")
    if not isinstance(participants, list):
        return
    lines_by_pid: Dict[str, dict] = {}
    lines_by_title: Dict[str, dict] = {}
    for line in pricing_lines:
        if not isinstance(line, dict):
            continue
        seats = line.get("participant_seats") or []
        if not seats:
            continue
        pid = (line.get("program_id") or "").strip()
        if pid:
            lines_by_pid[pid] = line
        title = (line.get("program_title") or "").strip().lower()
        if title:
            lines_by_title[title] = line
    for p in participants:
        if not isinstance(p, dict):
            continue
        pid = (p.get("program_id") or "").strip()
        title = (p.get("program_title") or p.get("programTitle") or "").strip().lower()
        line = lines_by_pid.get(pid) if pid else None
        if line is None and title:
            line = lines_by_title.get(title)
        if not line:
            continue
        hit = _match_participant_seat_row(p, line.get("participant_seats") or [])
        if not hit:
            continue
        try:
            seat_amt = float(hit.get("seat_price"))
        except (TypeError, ValueError):
            continue
        bucket = (hit.get("pricing_bucket") or "").strip().lower()
        try:
            line_amt = float(line.get("amount") or 0)
        except (TypeError, ValueError):
            line_amt = 0
        if seat_amt <= 0 and bucket != "waived" and line_amt > 0:
            continue
        p["seat_price"] = seat_amt
        cur = (hit.get("currency") or line.get("currency") or "").strip().lower()
        if cur:
            p["seat_currency"] = cur
        if bucket:
            p["seat_pricing_bucket"] = bucket


def _normalize_seat_name(name: str) -> str:
    return " ".join((name or "").strip().lower().split())


def _stored_participant_seats_need_booker_fixup(enrollment: dict, stored: list) -> bool:
    """Re-quote when a non-booker was tagged as annual self seat (shared contact email)."""
    bname = _normalize_seat_name((enrollment or {}).get("booker_name") or "")
    if not bname:
        return False
    for row in stored or []:
        if not isinstance(row, dict):
            continue
        for seat in row.get("participant_seats") or []:
            if not isinstance(seat, dict):
                continue
            if str(seat.get("pricing_bucket") or "").lower() != "self":
                continue
            sname = _normalize_seat_name(seat.get("participant_name") or "")
            if sname and sname != bname:
                return True
    return False


def _stored_breakdown_needs_requote(stored: list) -> bool:
    """Old rows used line_total ÷ seats (e.g. 932.4); re-quote when per-person seats are missing."""
    if not stored:
        return True
    for row in stored:
        if not isinstance(row, dict):
            continue
        if row.get("estimated"):
            continue
        seats = row.get("participant_seats")
        if isinstance(seats, list) and len(seats) > 0:
            try:
                line_amt = float(row.get("amount") or 0)
            except (TypeError, ValueError):
                line_amt = 0
            if line_amt > 0:
                prices = []
                for s in seats:
                    if isinstance(s, dict):
                        try:
                            prices.append(float(s.get("seat_price") or 0))
                        except (TypeError, ValueError):
                            prices.append(0.0)
                if prices and max(prices) <= 0:
                    return True
            return False
    return True


def _norm_pricing_line(row: dict) -> dict:
    title = (row.get("program_title") or row.get("title") or "").strip()
    cur = (row.get("currency") or "").strip().lower()
    try:
        amt = float(row.get("amount"))
    except (TypeError, ValueError):
        amt = None
    try:
        seats = int(row.get("participant_count") or row.get("participants_count") or 0)
    except (TypeError, ValueError):
        seats = 0
    participant_seats = row.get("participant_seats")
    if not isinstance(participant_seats, list):
        participant_seats = []
    unit = row.get("unit_price")
    if unit is None and participant_seats:
        try:
            unit = float(participant_seats[0].get("seat_price"))
        except (TypeError, ValueError, AttributeError):
            unit = None
    if unit is None and amt is not None and seats > 0:
        unit = round(amt / seats, 2)
    out = {
        "program_id": (row.get("program_id") or "").strip(),
        "program_title": title,
        "tier_index": row.get("tier_index"),
        "participant_count": seats,
        "amount": amt,
        "currency": cur,
        "unit_price": unit,
        "estimated": bool(row.get("estimated")),
    }
    if participant_seats:
        out["participant_seats"] = participant_seats
    return out


def _fallback_pricing_from_participants(
    enrollment: dict,
    txn: Optional[dict],
) -> List[dict]:
    """Split paid total across programs by seat count when line breakdown was not stored."""
    groups: List[tuple] = []
    seen: Dict[str, int] = {}
    for p in enrollment.get("participants") or []:
        if not isinstance(p, dict):
            continue
        title = (p.get("program_title") or p.get("programTitle") or "").strip()
        pid = str(p.get("program_id") or "").strip()
        key = pid or title.lower()
        if not key:
            continue
        if key not in seen:
            seen[key] = len(groups)
            groups.append([title or pid, pid, 0])
        groups[seen[key]][2] += 1
    if not groups:
        return []

    total = None
    cur = ""
    for src in (txn, enrollment):
        if not isinstance(src, dict):
            continue
        try:
            if total is None and src.get("amount") is not None:
                total = float(src.get("amount"))
        except (TypeError, ValueError):
            pass
        if not cur:
            cur = str(src.get("currency") or src.get("dashboard_mixed_currency") or "").strip().lower()
    if total is None:
        try:
            total = float(enrollment.get("dashboard_mixed_total"))
        except (TypeError, ValueError):
            total = None
    if not cur:
        cur = str(enrollment.get("dashboard_mixed_currency") or enrollment.get("currency") or "").strip().lower()

    seat_sum = sum(g[2] for g in groups)
    out: List[dict] = []
    for title, pid, seats in groups:
        amt = None
        if total is not None and seat_sum > 0:
            amt = round(float(total) * (seats / seat_sum), 2)
        out.append(
            _norm_pricing_line(
                {
                    "program_id": pid,
                    "program_title": title,
                    "participant_count": seats,
                    "amount": amt,
                    "currency": cur,
                    "estimated": True,
                }
            )
        )
    return out


async def cart_pricing_lines_for_enrollment(
    db,
    enrollment: dict,
    txn: Optional[dict] = None,
    *,
    programs_by_id: Optional[Dict[str, dict]] = None,
    persist_recomputed: bool = False,
) -> List[dict]:
    """Per-program booked amounts (portal quote / cart line — never equal-split of checkout total)."""
    if not enrollment:
        return []

    stored = enrollment.get("portal_cart_checkout_breakdown")
    if (
        isinstance(stored, list)
        and stored
        and _enrollment_uses_portal_dashboard_quote(enrollment, txn)
        and not _stored_breakdown_needs_requote(stored)
        and not _stored_participant_seats_need_booker_fixup(enrollment, stored)
    ):
        lines = [_norm_pricing_line(x) for x in stored if isinstance(x, dict)]
        apply_participant_seat_prices(enrollment, lines)
        return lines

    if _enrollment_uses_portal_dashboard_quote(enrollment, txn):
        from routes.student import portal_cart_breakdown_for_enrollment

        rows = await portal_cart_breakdown_for_enrollment(enrollment)
        if rows:
            if persist_recomputed and db is not None and enrollment.get("id"):
                try:
                    await db.enrollments.update_one(
                        {"id": enrollment["id"]},
                        {"$set": {"portal_cart_checkout_breakdown": rows}},
                    )
                except Exception:
                    pass
            lines = [_norm_pricing_line(x) for x in rows]
            apply_participant_seat_prices(enrollment, lines)
            return lines

    from_cart: List[dict] = []
    cur_hint = str(
        (txn or {}).get("currency")
        or enrollment.get("dashboard_mixed_currency")
        or enrollment.get("currency")
        or ""
    ).strip().lower()
    for ci in enrollment.get("cart_items") or []:
        if not isinstance(ci, dict):
            continue
        pid = str(ci.get("program_id") or ci.get("item_id") or "").strip()
        title = (ci.get("program_title") or ci.get("item_title") or "").strip()
        if not title and programs_by_id and pid:
            title = (programs_by_id.get(pid) or {}).get("title") or ""
        if ci.get("line_total") is None and ci.get("amount") is None:
            continue
        try:
            amt = float(ci.get("line_total") if ci.get("line_total") is not None else ci.get("amount"))
        except (TypeError, ValueError):
            amt = None
        try:
            seats = int(ci.get("participants_count") or ci.get("participant_count") or 0)
        except (TypeError, ValueError):
            seats = 0
        from_cart.append(
            _norm_pricing_line(
                {
                    "program_id": pid,
                    "program_title": title,
                    "tier_index": ci.get("tier_index"),
                    "participant_count": seats,
                    "amount": amt,
                    "currency": (ci.get("currency") or cur_hint),
                    "unit_price": ci.get("unit_price"),
                }
            )
        )
    if from_cart:
        return from_cart

    if not _enrollment_uses_portal_dashboard_quote(enrollment, txn):
        paid_lines = _public_checkout_pricing_lines_from_paid(
            enrollment, txn, programs_by_id=programs_by_id
        )
        if paid_lines:
            lines = [_norm_pricing_line(x) for x in paid_lines]
            apply_participant_seat_prices(enrollment, lines)
            return lines

    # Multi-program public cart without stored lines: do not guess per-seat from total ÷ headcount.
    if enrollment.get("portal_cart_lines") or len(collect_program_titles_from_enrollment(enrollment, programs_by_id=programs_by_id)) > 1:
        return []

    return _fallback_pricing_from_participants(enrollment, txn)


def program_ids_for_title_lookup(enrollment: dict) -> List[str]:
    ids: List[str] = []
    for key in ("item_id",):
        v = str((enrollment or {}).get(key) or "").strip()
        if v and v not in ids:
            ids.append(v)
    for line in enrollment.get("portal_cart_lines") or []:
        if isinstance(line, dict):
            pid = str(line.get("program_id") or "").strip()
            if pid and pid not in ids:
                ids.append(pid)
    for ci in enrollment.get("cart_items") or []:
        if isinstance(ci, dict):
            pid = str(ci.get("program_id") or ci.get("item_id") or "").strip()
            if pid and pid not in ids:
                ids.append(pid)
    for p in enrollment.get("participants") or []:
        if isinstance(p, dict):
            pid = str(p.get("program_id") or "").strip()
            if pid and pid not in ids:
                ids.append(pid)
    return ids