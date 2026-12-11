import asyncio

from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Query, Request
from typing import Any, Dict, List, Optional, Tuple
import os, uuid, logging
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv
from pathlib import Path
import calendar
from datetime import datetime, timezone, date, timedelta
import re
import mimetypes

import s3_storage
from routes.clients import ensure_client_from_enrollment_lead
from utils.enrollment_checkout_status import (
    effective_enrollment_status,
    get_stripe_api_key,
    reconcile_enrollment_checkout_from_db,
    transaction_is_paid,
    INCOMPLETE_CHECKOUT_STATUSES,
)

ROOT_DIR = Path(__file__).parent.parent
load_dotenv(ROOT_DIR / '.env')

router = APIRouter(prefix="/api/india-payments", tags=["India Payments"])

mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

logger = logging.getLogger(__name__)

# ─── Admin enrollment reporting: one `enrollments` collection for all flows ───


def _paid_at_for_report(e: dict, txn: Optional[dict], *, is_done: bool) -> str:
    """Best-effort payment/completion timestamp for admin participant reports."""
    if txn:
        pst = _clean_str(txn.get("payment_status")).lower()
        for key in ("paid_at", "updated_at", "created_at"):
            v = _clean_str(txn.get(key))
            if not v:
                continue
            if key == "paid_at" or pst in ("paid", "complete", "completed"):
                return v
    if is_done:
        return _clean_str(e.get("updated_at")) or _clean_str(e.get("created_at"))
    return ""


def _txn_sort_key(t: dict) -> float:
    v = t.get("updated_at") or t.get("created_at") or t.get("paid_at")
    if v is None:
        return 0.0
    if hasattr(v, "timestamp"):
        try:
            return float(v.timestamp())
        except Exception:
            return 0.0
    if isinstance(v, str):
        try:
            from datetime import datetime as dt

            return dt.fromisoformat(v.replace("Z", "+00:00")).timestamp()
        except Exception:
            return 0.0
    return 0.0


def _norm_cmp_id(val: Any) -> str:
    if val is None:
        return ""
    return str(val).strip()


def _pick_best_transaction_for_enrollment(enrollment: dict, txns: List[dict]) -> Optional[dict]:
    """Prefer paid txns that match this enrollment's catalog line, then highest amount (not merely latest touch)."""
    if not txns:
        return None

    def _is_paid(t: dict) -> bool:
        return transaction_is_paid(t)

    paid_pool = [t for t in txns if _is_paid(t)]
    pool = paid_pool if paid_pool else list(txns)
    e_it = _norm_cmp_id(enrollment.get("item_id"))
    e_ty = _clean_str(enrollment.get("item_type")).lower()

    candidates = list(pool)
    if e_it:
        matched = [t for t in pool if _norm_cmp_id(t.get("item_id")) == e_it]
        if matched:
            candidates = matched
    if e_ty:
        ty_m = [t for t in candidates if _clean_str(t.get("item_type")).lower() == e_ty]
        if ty_m:
            candidates = ty_m

    def amt_key(t: dict) -> float:
        try:
            return float(t.get("amount") or 0)
        except (TypeError, ValueError):
            return 0.0

    return max(candidates, key=lambda t: (amt_key(t), _txn_sort_key(t)))


async def _transactions_grouped_by_enrollment(enrollment_ids: List[str]) -> Dict[str, List[dict]]:
    if not enrollment_ids:
        return {}
    all_tx = await db.payment_transactions.find(
        {"enrollment_id": {"$in": enrollment_ids}},
        {"_id": 0},
    ).to_list(20000)
    out: Dict[str, List[dict]] = {}
    for t in all_tx:
        eid = t.get("enrollment_id")
        if not eid:
            continue
        out.setdefault(eid, []).append(t)
    return out


def _enrollment_origin(e: dict, txn: Optional[dict] = None) -> str:
    """Rough source: dashboard, custom payment link, or public website checkout."""
    from utils.checkout_channel import checkout_channel_fields

    return checkout_channel_fields(e, txn).get("enrollment_origin") or "website"


def _payment_tracking_fields_for_report(e: dict, txn: Optional[dict]) -> dict:
    """Payment link + manual-tracking fields for participant report rows."""
    pm = _clean_str((txn or {}).get("payment_method")) or _clean_str(e.get("payment_method"))
    return {
        "payment_request_id": _clean_str(e.get("payment_request_id")),
        "payment_method": pm,
        "payment_provider": _clean_str((txn or {}).get("payment_provider")),
        "created_via": _clean_str((txn or {}).get("created_via")),
    }


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    s = str(val)
    if s in ("None", "null"):
        return ""
    return s


def _program_title_without_batch_suffix(val: Any) -> str:
    """Match Enrollments program filter: drop ``· batch YYYY-MM-DD - …`` cohort suffix."""
    s = _clean_str(val)
    if not s:
        return ""
    return re.sub(r"\s*·\s*batch\s+.+$", "", s, flags=re.I).strip() or s


_HC_YEAR_TAIL_RE = re.compile(
    r"\s*(?:[·•]\s*|—\s*|–\s|-\s)\s*Year\s+(\d+)\s*$",
    re.I,
)


def _title_looks_like_home_coming(title: str) -> bool:
    t = (_clean_str(title) or "").lower()
    if not t:
        return False
    if "home coming" in t:
        return True
    return "homecoming" in t.replace(" ", "")


def _split_hc_title_base_year(title: str) -> Tuple[str, str]:
    """
    Split Home Coming journey labels such as ``… · Year 2`` into base title and ``Year 2``.
    Non–Home Coming titles are returned unchanged with an empty year label.
    """
    t = _clean_str(title)
    if not t or not _title_looks_like_home_coming(t):
        return t, ""
    m = _HC_YEAR_TAIL_RE.search(t)
    if not m:
        return t, ""
    base = t[: m.start()].rstrip()
    try:
        n = int(m.group(1))
    except (TypeError, ValueError):
        return t, ""
    if not base:
        return t, ""
    return base, f"Year {n}"


def _normalize_hc_year_separator_in_title(title: str) -> str:
    """Use `` — Year N`` so the product name and renewal year read as two clear parts."""
    base, yrl = _split_hc_title_base_year(title)
    if not yrl:
        return _clean_str(title)
    return f"{base} — {yrl}"


def _scalar_field(d: dict, *keys: str) -> Any:
    """First non-empty value for any of the keys (exact or case-insensitive)."""
    if not isinstance(d, dict):
        return None
    lower_map = {str(k).lower(): v for k, v in d.items()}
    for k in keys:
        if k in d:
            v = d[k]
            if v is not None and v != "":
                return v
        lk = k.lower()
        if lk in lower_map:
            v = lower_map[lk]
            if v is not None and v != "":
                return v
    return None


def display_program_title_for_enrollment(
    enrollment: dict,
    participants: Optional[List[dict]] = None,
    catalog_item: Optional[dict] = None,
    *,
    programs_by_id: Optional[Dict[str, dict]] = None,
) -> str:
    """Label for admin/reporting; joins every program in cart / portal checkout."""
    from utils.enrollment_cart_programs import collect_program_titles_from_enrollment, format_program_titles

    enr = dict(enrollment or {})
    if participants is not None:
        enr = {**enr, "participants": participants}
    et = _clean_str(enrollment.get("item_title"))
    if et and "home coming" in et.lower():
        n_raw = enrollment.get("checkout_emi_months_covered")
        if n_raw not in (None, ""):
            try:
                n = int(str(n_raw).strip())
                if n >= 1:

                    def _ord(v: int) -> str:
                        if 10 <= (v % 100) <= 20:
                            suffix = "th"
                        else:
                            suffix = {1: "st", 2: "nd", 3: "rd"}.get(v % 10, "th")
                        return f"{v}{suffix}"

                    return f"Home Coming Package · {_ord(n)} EMI"
            except (TypeError, ValueError):
                pass
        return et

    titles = collect_program_titles_from_enrollment(enr, programs_by_id=programs_by_id)
    for t in titles:
        if "home coming" in t.lower():
            return t
    joined = format_program_titles(titles)
    if joined:
        return joined
    cat = _clean_str((catalog_item or {}).get("title"))
    return cat or et


def _format_age_for_report(val: Any) -> str:
    if val is None or val == "":
        return ""
    try:
        if isinstance(val, float):
            return str(int(val)) if val == int(val) else str(val).strip()
        return str(int(val))
    except (TypeError, ValueError):
        s = str(val).strip()
        return s


def _participant_row_payment_amount(participant: dict, checkout_total: float) -> float:
    """Per-seat booked price when dashboard quote attached; else full checkout total."""
    if not isinstance(participant, dict):
        return checkout_total
    try:
        seat = participant.get("seat_price")
        if seat is not None and float(seat) >= 0:
            return float(seat)
    except (TypeError, ValueError):
        pass
    return checkout_total


def _merge_participants_for_report(enrollment: dict, txn: Optional[dict]) -> List[dict]:
    """
    Prefer enrollment.participants; merge with transaction.participants index-wise so
    missing fields on one side are filled from the other. If enrollment has no dict rows
    but the txn snapshot does, use txn (fixes sparse / legacy enrollments).
    """
    raw = [x for x in (enrollment.get("participants") or []) if isinstance(x, dict)]
    tx_list = [x for x in ((txn or {}).get("participants") or []) if isinstance(x, dict)]
    if not raw:
        return list(tx_list)
    if not tx_list:
        return list(raw)
    merged: List[dict] = []
    n = max(len(raw), len(tx_list))
    for i in range(n):
        a = raw[i] if i < len(raw) else {}
        b = tx_list[i] if i < len(tx_list) else {}
        m = {**b, **a}
        for k, v in b.items():
            if (m.get(k) in (None, "")) and v not in (None, ""):
                m[k] = v
        merged.append(m)
    return merged


def _notify_yes_from_participant(p: dict) -> bool:
    v = _scalar_field(p, "notify", "notify_enrollment", "Notify")
    if v is None:
        return False
    if isinstance(v, bool):
        return v
    s = str(v).strip().lower()
    return s in ("1", "true", "yes", "y", "on")


def _attendance_mode_from_participant(p: dict) -> str:
    v = _scalar_field(p, "attendance_mode", "attendanceMode", "session_mode", "mode")
    return _clean_str(v).lower() if v is not None and v != "" else ""


def _payment_amount_currency(e: dict, txn: Optional[dict]) -> tuple:
    """Display amount + currency; fall back to dashboard quote when no txn yet."""
    if txn:
        return txn.get("amount", 0) or 0, _clean_str(txn.get("currency")).lower()
    amt = e.get("dashboard_mixed_total")
    cur = _clean_str(e.get("dashboard_mixed_currency")).lower()
    if amt is not None:
        try:
            return float(amt), cur
        except Exception:
            return 0, cur
    return 0, cur


def _client_portal_cohort_from_client_doc(client: Optional[dict]) -> str:
    """Same precedence as subscriber/client editing: top-level awrp_batch_id, then subscription, then annual."""
    if not isinstance(client, dict):
        return ""
    for key in ("awrp_batch_id",):
        raw = client.get(key)
        if raw is not None and str(raw).strip():
            return str(raw).strip()
    sub = client.get("subscription") or {}
    raw = sub.get("awrp_batch_id")
    if raw is not None and str(raw).strip():
        return str(raw).strip()
    annual_sub = client.get("annual_subscription") or {}
    raw = annual_sub.get("awrp_batch_id")
    if raw is not None and str(raw).strip():
        return str(raw).strip()
    return ""


def _all_portal_client_ids_from_txns(txns_by_eid: Dict[str, List[dict]]) -> List[str]:
    out: List[str] = []
    seen = set()
    for txns in (txns_by_eid or {}).values():
        for t in txns or []:
            cid = _norm_cmp_id(t.get("portal_client_id"))
            if cid and cid not in seen:
                seen.add(cid)
                out.append(cid)
    return out


def _client_ids_for_emi_context(enrollments: List[dict], txns_by_eid: Dict[str, List[dict]]) -> List[str]:
    """Portal client ids from txns plus ``enrollment.client_id`` (dashboard Sacred Home often has the latter only)."""
    out: List[str] = []
    seen = set()

    def add(raw: Any) -> None:
        cid = _norm_cmp_id(raw)
        if cid and cid not in seen:
            seen.add(cid)
            out.append(cid)

    for e in enrollments or []:
        add((e or {}).get("client_id"))
        eid = (e or {}).get("id")
        for t in txns_by_eid.get(eid) or []:
            add((t or {}).get("portal_client_id"))
    return out


async def _booker_email_client_ids_for_emi_overlay(
    enrollments: List[dict],
    txns_by_eid: Dict[str, List[dict]],
) -> Tuple[List[str], Dict[str, str]]:
    """
    When ``enrollment.client_id`` is missing, map contact emails → ``clients.id`` so EMI tier tagging
    can still load ``subscription.emis``. Uses booker email on the enrollment plus payer / booker
    emails on linked payment rows (Sacred Home often stores the portal payer only on the txn).
    """
    emails: List[str] = []
    seen_em = set()

    def add_em(raw: Any) -> None:
        em = (_clean_str(raw) or "").strip().lower()
        if em and em not in seen_em:
            seen_em.add(em)
            emails.append(em)

    for e in enrollments or []:
        if _norm_cmp_id((e or {}).get("client_id")):
            continue
        add_em((e or {}).get("booker_email"))
        eid = (e or {}).get("id")
        for t in txns_by_eid.get(eid) or []:
            add_em((t or {}).get("booker_email"))
            add_em((t or {}).get("payer_email"))
    if not emails:
        return [], {}
    try:
        from pymongo.collation import Collation

        coll = Collation(locale="en", strength=2)
    except Exception:
        coll = None
    q = db.clients.find(
        {"email": {"$in": emails[:3000]}},
        {"_id": 0, "id": 1, "email": 1},
    )
    if coll is not None:
        q = q.collation(coll)
    rows = await q.to_list(len(emails) + 100)
    by_email: Dict[str, str] = {}
    out_ids: List[str] = []
    seen_id = set()
    for r in rows:
        cid = _norm_cmp_id(r.get("id"))
        em = (_clean_str(r.get("email")) or "").strip().lower()
        if not cid or not em:
            continue
        if em not in by_email:
            by_email[em] = cid
        if cid not in seen_id:
            seen_id.add(cid)
            out_ids.append(cid)
    return out_ids, by_email


async def _load_portal_clients_emi_context_map(client_ids: List[str]) -> Dict[str, dict]:
    """Minimal client projection for Home Coming EMI tier labels on admin participant reports."""
    uniq: List[str] = []
    seen = set()
    for x in client_ids or []:
        s = _norm_cmp_id(x)
        if s and s not in seen:
            seen.add(s)
            uniq.append(s)
    if not uniq:
        return {}
    rows = await db.clients.find(
        {"id": {"$in": uniq}},
        {"_id": 0, "id": 1, "subscription": 1, "annual_package_offer_prefs": 1},
    ).to_list(len(uniq) + 50)
    return {str(r.get("id") or "").strip(): r for r in rows if r.get("id") is not None}


async def _portal_cohort_by_client_ids(client_ids: List[str]) -> Dict[str, str]:
    """Map client id → portal cohort id (``awrp_batch_id``) for txns that store ``portal_client_id``."""
    uniq: List[str] = []
    seen = set()
    for x in client_ids or []:
        s = _norm_cmp_id(x)
        if s and s not in seen:
            seen.add(s)
            uniq.append(s)
    if not uniq:
        return {}
    rows = await db.clients.find(
        {"id": {"$in": uniq}},
        {"_id": 0, "id": 1, "awrp_batch_id": 1, "subscription": 1, "annual_subscription": 1},
    ).to_list(len(uniq) + 50)
    return {
        str(r.get("id") or "").strip(): _client_portal_cohort_from_client_doc(r)
        for r in rows
        if r.get("id") is not None
    }


async def _portal_cohort_by_contact_emails(
    enrollments: List[dict],
    txns_by_eid: Dict[str, List[dict]],
) -> Dict[str, str]:
    """Map normalized email → portal cohort id for booker, participants, and payment txn contacts."""
    uniq: List[str] = []
    seen = set()

    def add_em(raw: Any) -> None:
        em = (_clean_str(raw) or "").strip().lower()
        if em and em not in seen:
            seen.add(em)
            uniq.append(em)

    for e in enrollments:
        add_em(e.get("booker_email"))
        for p in (e.get("participants") or []):
            if isinstance(p, dict):
                add_em(_scalar_field(p, "email", "Email"))
        eid = e.get("id") or ""
        for t in txns_by_eid.get(eid) or []:
            add_em(t.get("booker_email"))
            add_em(t.get("payer_email"))
    if not uniq:
        return {}
    try:
        from pymongo.collation import Collation

        coll = Collation(locale="en", strength=2)
    except Exception:
        coll = None
    q = db.clients.find(
        {"email": {"$in": uniq}},
        {"_id": 0, "email": 1, "awrp_batch_id": 1, "subscription": 1, "annual_subscription": 1},
    )
    if coll is not None:
        q = q.collation(coll)
    rows = await q.to_list(20000)
    out: Dict[str, str] = {}
    for c in rows:
        ce = (_clean_str(c.get("email")) or "").strip().lower()
        bid = _client_portal_cohort_from_client_doc(c)
        if ce and bid and ce not in out:
            out[ce] = bid
    return out


async def _programs_duration_tiers_by_item_id(
    enrollments: List[dict],
    txns_by_eid: Dict[str, List[dict]],
) -> Dict[str, dict]:
    """Catalog program id → program doc subset (duration_tiers) for checkout tier/dates."""
    ids = set()
    for e in enrollments:
        eid = e.get("id") or ""
        txn = _pick_best_transaction_for_enrollment(e, txns_by_eid.get(eid) or [])
        it = (_clean_str(e.get("item_type")) or _clean_str((txn or {}).get("item_type"))).lower()
        if it != "program":
            continue
        e_pid = _clean_str(e.get("item_id"))
        if it == "program" and e_pid:
            pid = e_pid
        else:
            pid = _clean_str((txn or {}).get("item_id")) or e_pid
        if pid:
            ids.add(pid)
    if not ids:
        return {}
    id_list = list(ids)
    id_query: List[Any] = []
    for s in id_list:
        id_query.append(s)
        if s.isdigit():
            try:
                id_query.append(int(s))
            except (ValueError, TypeError):
                pass
    rows = await db.programs.find(
        {"id": {"$in": id_query}},
        {"_id": 0, "id": 1, "title": 1, "duration_tiers": 1},
    ).to_list(len(id_query) + 50)
    return {str(r.get("id")): r for r in rows if r.get("id") is not None}


def _tier_index_from_enrollment(enrollment: dict, txn: Optional[dict]) -> Optional[int]:
    raw = enrollment.get("tier_index")
    if raw is None and txn:
        raw = txn.get("tier_index")
    if raw is None or str(raw).strip() == "":
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _tier_index_from_participant(p: dict) -> Optional[int]:
    if not isinstance(p, dict):
        return None
    raw = p.get("tier_index")
    if raw is None:
        raw = p.get("tierIndex")
    if raw is None or str(raw).strip() == "":
        return None
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _program_display_label_for_non_hc_seat(
    p: dict,
    *,
    programs_by_id: Optional[Dict[str, dict]],
    row_tf: dict,
    enrollment: Optional[dict] = None,
    txn: Optional[dict] = None,
) -> str:
    """
    Program column for seats that are not Home Coming: use that seat's line + tier window so mixed
    carts do not show every participant under the combined Home Coming title (and program-batch filters
    stay accurate).
    """
    ptitle = _clean_str(_scalar_field(p, "program_title", "programTitle"))
    ppid = _clean_str(_scalar_field(p, "program_id", "programId"))
    cat_title = ""
    if programs_by_id and ppid:
        pr = programs_by_id.get(ppid)
        if isinstance(pr, dict):
            cat_title = _clean_str(pr.get("title"))
    base = ""
    for cand in (
        ptitle,
        cat_title,
        _clean_str((enrollment or {}).get("item_title")),
        _clean_str((txn or {}).get("item_title")),
    ):
        c = _clean_str(cand)
        if c and c.lower() != "program":
            base = c
            break
    if not base:
        base = "Catalog program (title missing)"
    cs = _clean_str(row_tf.get("chosen_start_date"))
    ce = _clean_str(row_tf.get("chosen_end_date"))
    if cs and ce:
        return f"{base} · batch {cs} – {ce}"
    if cs:
        return f"{base} · batch from {cs}"
    return base


def _participant_seat_is_home_coming(p: dict) -> bool:
    """
    True when this seat is the Home Coming annual line (not an AWRP-only add-on).
    Prefer participant ``program_title``; avoid using combined enrollment program text when the seat
    title is missing (would mis-tag AWRP-only seats on mixed carts).
    """
    if not isinstance(p, dict):
        return False
    pt = (_clean_str(_scalar_field(p, "program_title", "programTitle")) or "").lower()
    if not pt:
        return False
    tcompact = pt.replace(" ", "")
    if "homecoming" in tcompact or "home coming" in pt:
        return True
    if "home" not in pt and ("atomic weight" in pt or " awrp" in f" {pt}" or "awrp)" in pt):
        return False
    return False


def _format_hc_emi_compact_label(*, emi_n: int, total_n: int, cadence: str) -> str:
    """Admin-facing compact label, e.g. HC-EMI-1st, HC-EMI-final (monthly)."""
    if total_n > 1 and emi_n >= total_n:
        core = "HC-EMI-final"
    else:
        n = max(1, emi_n)
        if 11 <= (n % 100) <= 13:
            suf = f"{n}th"
        else:
            r = n % 10
            if r == 1:
                suf = f"{n}st"
            elif r == 2:
                suf = f"{n}nd"
            elif r == 3:
                suf = f"{n}rd"
            else:
                suf = f"{n}th"
        core = f"HC-EMI-{suf}"
    cad = (cadence or "").strip().lower()
    if cad:
        return f"{core} ({cad})"
    return core


def _tier_fields_for_non_hc_participant_seat(
    p: dict,
    enrollment: dict,
    txn: Optional[dict],
    *,
    item_type: str,
    catalog_pid: str,
    enrollment_tier_idx: Optional[int],
    programs_by_id: Optional[Dict[str, dict]],
    base_tier_fields: dict,
    is_done: bool,
) -> dict:
    """Catalog tier row for a participant seat that is not Home Coming (e.g. one-month AWRP add-on)."""
    ppid = _clean_str(_scalar_field(p, "program_id", "programId"))
    alt_pid = ppid or catalog_pid
    tix_alt = _tier_index_from_participant(p)
    if tix_alt is None:
        tix_alt = enrollment_tier_idx if alt_pid == catalog_pid else None
    prog_doc = programs_by_id.get(alt_pid) if programs_by_id and alt_pid else None
    if tix_alt is None and isinstance(prog_doc, dict):
        tix_alt = _infer_tier_index_from_inr_list_prices(enrollment, txn, prog_doc, 1)
    if tix_alt is None:
        tix_alt = 0
    return _resolve_chosen_tier_fields_for_report(
        enrollment,
        txn,
        item_type=item_type,
        catalog_pid=alt_pid,
        tier_index=tix_alt,
        programs_by_id=programs_by_id,
        is_done=is_done,
        portal_cohort=base_tier_fields.get("portal_cohort", ""),
    )


def _infer_tier_index_from_inr_list_prices(
    enrollment: dict,
    txn: Optional[dict],
    program: dict,
    seat_count: int,
) -> Optional[int]:
    """
    Legacy dashboard enrollments often omitted ``tier_index`` on the enrollment document.
    When checkout total is INR, pick the duration tier whose list ``price_inr`` is closest to the
    per-seat total, within a loose tolerance (discounts / GST).
    """
    if not isinstance(program, dict):
        return None
    tiers = program.get("duration_tiers") or []
    if not tiers:
        return None
    amt, cur = _payment_amount_currency(enrollment, txn)
    if txn and amt <= 0:
        try:
            alt = float(txn.get("enrollment_list_inr") or 0)
            if alt > 0:
                amt, cur = alt, "inr"
        except (TypeError, ValueError):
            pass
    if amt <= 0:
        try:
            dq = float(enrollment.get("dashboard_mixed_total") or 0)
        except (TypeError, ValueError):
            dq = 0.0
        if dq > 0 and _clean_str(enrollment.get("dashboard_mixed_currency")).lower() == "inr":
            amt, cur = dq, "inr"
    if amt <= 0 or (_clean_str(cur).lower() != "inr"):
        return None
    try:
        seats = max(1, int(seat_count or 1))
    except (TypeError, ValueError):
        seats = 1
    tx_pc = (txn or {}).get("participant_count")
    try:
        if tx_pc is not None and int(tx_pc) > 0:
            seats = max(seats, int(tx_pc))
    except (TypeError, ValueError):
        pass
    per_seat = float(amt) / float(seats)
    best_i: Optional[int] = None
    best_diff: Optional[float] = None
    for i, t in enumerate(tiers):
        if not isinstance(t, dict):
            continue
        try:
            list_inr = float(t.get("price_inr") or 0)
        except (TypeError, ValueError):
            list_inr = 0.0
        try:
            offer_inr = float(t.get("offer_price_inr") or 0)
        except (TypeError, ValueError):
            offer_inr = 0.0
        anchors = [x for x in (list_inr, offer_inr) if x > 0]
        if not anchors:
            continue
        anchor = min(anchors, key=lambda x: abs(per_seat - x))
        diff = abs(per_seat - anchor)
        if best_diff is None or diff < best_diff:
            best_diff = diff
            best_i = i
    if best_i is None or best_diff is None:
        return None
    tier_at = tiers[best_i] if isinstance(tiers[best_i], dict) else {}
    try:
        list_ref = float(tier_at.get("price_inr") or 0)
        off_ref = float(tier_at.get("offer_price_inr") or 0)
        ref = max([x for x in (list_ref, off_ref) if x > 0] or [0.0])
    except (TypeError, ValueError):
        return None
    if ref <= 0:
        return None
    # Loose match: India totals include GST/platform; cohort / CRM discounts widen the gap.
    if best_diff / ref <= 0.55 or best_diff <= 12000:
        return int(best_i)
    return None


def _is_three_month_duration_tier(tier: Optional[dict]) -> bool:
    if not isinstance(tier, dict):
        return False
    label = (tier.get("label") or "").lower()
    if re.search(r"\b3\s*[- ]?\s*months?\b", label):
        return True
    if re.search(r"\bthree\s+months?\b", label):
        return True
    dm = tier.get("duration_months")
    try:
        if int(dm) == 3:
            return True
    except (TypeError, ValueError):
        pass
    dur = (tier.get("duration") or "").lower()
    if "3 month" in dur or "90 day" in dur or "90 days" in dur:
        return True
    return False


def _program_tier_fields_for_report(
    item_type: str,
    catalog_program_id: str,
    tier_index: Optional[int],
    programs_by_id: Optional[Dict[str, dict]],
) -> Dict[str, Any]:
    """Chosen tier label + tier window from catalog ``duration_tiers`` (program checkouts only)."""
    base: Dict[str, Any] = {
        "program_catalog_id": _clean_str(catalog_program_id),
        "catalog_program_title": "",
        "tier_index": None,
        "tier_label": "",
        "chosen_start_date": "",
        "chosen_end_date": "",
        "is_three_month_tier": False,
    }
    it = (item_type or "").lower()
    if it != "program" or not catalog_program_id or not programs_by_id:
        return base
    prog = programs_by_id.get(catalog_program_id)
    if isinstance(prog, dict):
        base["catalog_program_title"] = _clean_str(prog.get("title"))
    if tier_index is None:
        return base
    if not prog:
        base["tier_index"] = tier_index
        return base
    tiers = prog.get("duration_tiers") or []
    if tier_index < 0 or tier_index >= len(tiers):
        base["tier_index"] = tier_index
        return base
    tier = tiers[tier_index] if isinstance(tiers[tier_index], dict) else {}
    base["tier_index"] = tier_index
    base["tier_label"] = _clean_str(tier.get("label")) or f"Tier {tier_index + 1}"
    base["chosen_start_date"] = _clean_str(tier.get("start_date"))
    base["chosen_end_date"] = _clean_str(tier.get("end_date"))
    base["is_three_month_tier"] = bool(_is_three_month_duration_tier(tier))
    return base


def _parse_iso_date_only(s: Optional[str]) -> Optional[date]:
    raw = _clean_str(s)[:10]
    if len(raw) < 10:
        return None
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError:
        return None


def _report_anchor_date(enrollment: dict, txn: Optional[dict], *, is_done: bool) -> Optional[date]:
    """Calendar day to match historical catalog tiers (prefer payment, then enrollment created)."""
    paid_raw = _paid_at_for_report(enrollment, txn, is_done=is_done)
    for raw in (paid_raw, enrollment.get("created_at"), enrollment.get("updated_at")):
        d = _parse_iso_date_only(str(raw) if raw else "")
        if d:
            return d
    return None


def _enrollment_snapshot_dates_look_stale(enrollment: dict, anchor: Optional[date]) -> bool:
    """True when saved tier dates are far after payment (live catalog overwritten checkout snapshot)."""
    cs_d = _parse_iso_date_only(enrollment.get("chosen_start_date"))
    if not cs_d or not anchor:
        return False
    return (cs_d - anchor).days > 45


def _match_duration_tier_by_anchor(
    program: Optional[dict],
    anchor: Optional[date],
    *,
    tier_index_hint: Optional[int] = None,
    tier_label_hint: str = "",
) -> Optional[dict]:
    """Pick the catalog ``duration_tiers`` row whose window best matches when the member paid."""
    if not isinstance(program, dict) or not anchor:
        return None
    tiers = program.get("duration_tiers") or []
    if not tiers:
        return None

    best_t: Optional[dict] = None
    best_rank: Optional[tuple] = None
    label_hint = (tier_label_hint or "").strip().lower()

    for i, t in enumerate(tiers):
        if not isinstance(t, dict):
            continue
        sd = _parse_iso_date_only(_clean_str(t.get("start_date")))
        ed = _parse_iso_date_only(_clean_str(t.get("end_date")))
        if not sd:
            continue
        label = _clean_str(t.get("label")).lower()

        rank: Optional[tuple] = None
        if ed and sd <= anchor <= ed:
            rank = (0, 0)
        elif anchor < sd and (sd - anchor).days <= 180:
            rank = (1, (sd - anchor).days)
        elif ed and sd < anchor <= ed + timedelta(days=28):
            rank = (2, (anchor - ed).days)
        elif sd <= anchor and not ed:
            rank = (3, (anchor - sd).days)

        if rank is None:
            continue
        boost = 0
        if tier_index_hint is not None and i == tier_index_hint:
            boost -= 2
        if label_hint and label_hint in label:
            boost -= 1
        rank_key = (rank[0], rank[1] + boost, i)
        if best_rank is None or rank_key < best_rank:
            best_rank = rank_key
            best_t = t

    return best_t


def _one_month_batch_window_for_year_month(y: int, mo: int) -> Tuple[str, str]:
    """Typical 1-month MMM batch: opens ~22nd, ends ~12th of the following month."""
    if mo < 1 or mo > 12:
        return "", ""
    dim = calendar.monthrange(y, mo)[1]
    start = date(y, mo, min(22, dim))
    if mo == 12:
        ny, nm = y + 1, 1
    else:
        ny, nm = y, mo + 1
    end_dim = calendar.monthrange(ny, nm)[1]
    end = date(ny, nm, min(12, end_dim))
    if end <= start:
        end = start + timedelta(days=20)
    return start.isoformat(), end.isoformat()


def _payment_cohort_year_month_from_anchor(anchor: date) -> Tuple[int, int]:
    """Batch month for a payment/enrollment day (after the 15th rolls to next month)."""
    y, m = anchor.year, anchor.month
    if anchor.day > 15:
        m += 1
        if m > 12:
            return y + 1, 1
    return y, m


def _infer_one_month_batch_window_from_anchor(anchor: date) -> Tuple[str, str]:
    y, m = _payment_cohort_year_month_from_anchor(anchor)
    return _one_month_batch_window_for_year_month(y, m)


def _tier_label_is_one_month(label: str) -> bool:
    s = (label or "").lower()
    return bool(re.search(r"\b1\s*[- ]?\s*months?\b", s))


def _matched_tier_start_ok_for_anchor(matched: dict, anchor: Optional[date]) -> bool:
    """Reject catalog tiers whose start is far in the future vs when the member paid."""
    if not anchor:
        return True
    sd = _parse_iso_date_only(_clean_str(matched.get("start_date")))
    if not sd:
        return False
    if anchor <= sd:
        return (sd - anchor).days <= 45
    ed = _parse_iso_date_only(_clean_str(matched.get("end_date")))
    if ed and sd <= anchor <= ed:
        return True
    if ed and anchor <= ed + timedelta(days=28):
        return True
    return (anchor - sd).days <= 28


def _dates_from_awrp_batch_id(batch_id: str) -> Tuple[str, str]:
    """
    Derive a batch window from cohort ids like ``2026-04`` (Admin → AWRP cohorts).
    Start anchors on the 22nd when possible; end is ~20 days later (typical 1-month MMM row).
    """
    bid = _clean_str(batch_id)
    if not bid:
        return "", ""
    m = re.match(r"^(\d{4})[-_](\d{1,2})$", bid)
    if not m:
        return "", ""
    y, mo = int(m.group(1)), int(m.group(2))
    return _one_month_batch_window_for_year_month(y, mo)


def _resolve_chosen_tier_fields_for_report(
    enrollment: dict,
    txn: Optional[dict],
    *,
    item_type: str,
    catalog_pid: str,
    tier_index: Optional[int],
    programs_by_id: Optional[Dict[str, dict]],
    is_done: bool,
    portal_cohort: str = "",
) -> Dict[str, Any]:
    """
    Tier label + start/end for admin enrollment grids.

    Prefers checkout snapshot on the enrollment, then payment-window catalog tier match,
    then AWRP cohort batch id, then corrects stale snapshots that post-date payment by months.
    """
    tier_fields = _program_tier_fields_for_report(item_type, catalog_pid, tier_index, programs_by_id)
    prog = (programs_by_id or {}).get(catalog_pid) if catalog_pid else None
    anchor = _report_anchor_date(enrollment, txn, is_done=is_done)

    p_cs = _clean_str(enrollment.get("chosen_start_date"))
    p_ce = _clean_str(enrollment.get("chosen_end_date"))
    p_cl = _clean_str(enrollment.get("chosen_tier_label"))
    stale = bool(p_cs) and _enrollment_snapshot_dates_look_stale(enrollment, anchor)

    if p_cs and not stale:
        tier_fields["chosen_start_date"] = p_cs
        if p_ce:
            tier_fields["chosen_end_date"] = p_ce
        if p_cl:
            tier_fields["tier_label"] = p_cl
        tier_fields["tier_dates_source"] = "enrollment_snapshot"
        return tier_fields

    matched = _match_duration_tier_by_anchor(
        prog,
        anchor,
        tier_index_hint=tier_index,
        tier_label_hint=tier_fields.get("tier_label") or p_cl,
    )
    if matched and _matched_tier_start_ok_for_anchor(matched, anchor):
        cs = _clean_str(matched.get("start_date"))
        ce = _clean_str(matched.get("end_date"))
        if cs:
            tier_fields["chosen_start_date"] = cs
            if ce:
                tier_fields["chosen_end_date"] = ce
            lab = _clean_str(matched.get("label"))
            if lab:
                tier_fields["tier_label"] = lab
            tier_fields["tier_dates_source"] = "payment_window_match" if not stale else "payment_window_corrected"
            return tier_fields

    cohort_cs, cohort_ce = _dates_from_awrp_batch_id(portal_cohort)
    if cohort_cs:
        tier_fields["chosen_start_date"] = cohort_cs
        if cohort_ce:
            tier_fields["chosen_end_date"] = cohort_ce
        tier_fields["tier_dates_source"] = "portal_cohort_batch"
        return tier_fields

    label_for_infer = p_cl or tier_fields.get("tier_label") or ""
    if anchor and _tier_label_is_one_month(label_for_infer) and not tier_fields.get("is_three_month_tier"):
        inf_cs, inf_ce = _infer_one_month_batch_window_from_anchor(anchor)
        if inf_cs:
            tier_fields["chosen_start_date"] = inf_cs
            if inf_ce:
                tier_fields["chosen_end_date"] = inf_ce
            tier_fields["tier_dates_source"] = "payment_cohort_inferred"
            return tier_fields

    if p_cs:
        tier_fields["chosen_start_date"] = p_cs
        if p_ce:
            tier_fields["chosen_end_date"] = p_ce
        if p_cl:
            tier_fields["tier_label"] = p_cl
        tier_fields["tier_dates_source"] = "enrollment_snapshot_stale"
        return tier_fields

    tier_fields["tier_dates_source"] = "catalog_current"
    return tier_fields


def _annual_emi_cadence_word(prefs: dict, subscription: dict) -> str:
    """Human cadence for EMI tier column: monthly / quarterly / yearly."""
    pm = str((prefs or {}).get("payment_mode") or "").strip().lower()
    if pm == "emi_monthly":
        return "monthly"
    if pm == "emi_quarterly":
        return "quarterly"
    if pm == "emi_yearly":
        return "yearly"
    if str((subscription or {}).get("payment_mode") or "").strip().upper() == "EMI":
        emis = (subscription or {}).get("emis") or []
        n = len(emis) if isinstance(emis, list) else 0
        if n >= 12:
            return "monthly"
        if n > 4:
            return "quarterly"
        if n > 1:
            return "yearly"
    return ""


def _txn_inr_amount_tolerance(tx_amt: float) -> float:
    """Allow GST / platform drift between checkout txn amount and CRM EMI split rows."""
    if tx_amt <= 0:
        return 2.0
    return max(75.0, min(float(tx_amt) * 0.12, 15000.0))


def _emi_row_amount(emi: dict) -> float:
    for k in ("amount", "amount_inr", "Amount"):
        try:
            v = float(emi.get(k) or 0)
            if v > 0:
                return v
        except (TypeError, ValueError):
            continue
    return 0.0


def _emi_installment_match_for_txn(txn: dict, emis: List[dict]) -> Optional[Tuple[int, int]]:
    """
    Map a paid checkout txn to (installment_number, total_installments) using CRM EMI rows.
    Prefers transaction_id vs session / Razorpay ids; then amount match (paid rows, then due/pending).
    """
    if not txn or not emis:
        return None
    st_pay = str(txn.get("payment_status") or "").lower()
    if st_pay not in ("paid", "complete", "completed"):
        return None
    total = len(emis)
    if total < 2:
        return None
    sid = str(txn.get("stripe_session_id") or "").strip()
    rzp = str(txn.get("razorpay_payment_id") or "").strip()
    rz_order = str(txn.get("razorpay_order_id") or "").strip()
    try:
        tx_amt = float(txn.get("amount") or 0)
    except (TypeError, ValueError):
        tx_amt = 0.0
    tol = _txn_inr_amount_tolerance(tx_amt)

    def ref_hit(emi: dict) -> bool:
        tid = str(emi.get("transaction_id") or "").strip()
        if not tid:
            return False
        if sid and (tid == sid or sid in tid or tid in sid):
            return True
        if rzp and (tid == rzp or rzp in tid or tid in rzp):
            return True
        if rz_order and (tid == rz_order or rz_order in tid or tid in rz_order):
            return True
        return False

    ref_ns: List[int] = []
    for emi in emis:
        if not isinstance(emi, dict):
            continue
        if ref_hit(emi):
            try:
                n = int(emi.get("number") or emi.get("emi_number") or 0)
            except (TypeError, ValueError):
                continue
            if n >= 1:
                ref_ns.append(n)
    if ref_ns:
        return min(ref_ns), total

    def amount_match_pool(paid_only: bool) -> List[dict]:
        out: List[dict] = []
        for x in emis:
            if not isinstance(x, dict):
                continue
            s = str(x.get("status") or "").strip().lower()
            if paid_only:
                if s == "paid":
                    out.append(x)
            else:
                if s not in ("rejected", "cancelled", "canceled"):
                    out.append(x)
        return out

    for paid_only in (True, False):
        pool = amount_match_pool(paid_only)
        cand: List[dict] = []
        for emi in pool:
            ea = _emi_row_amount(emi)
            if ea > 0 and tx_amt > 0 and abs(ea - tx_amt) <= tol:
                cand.append(emi)
        if not cand:
            continue
        cand.sort(key=_emi_sort_number)
        try:
            n0 = int(cand[0].get("number") or cand[0].get("emi_number") or 0)
        except (TypeError, ValueError):
            continue
        if n0 >= 1:
            return n0, total
    return None


def _compute_hc_emi_overlay_context(
    *,
    tier_label_for_eligibility: str,
    enrollment: dict,
    program_display: str,
    txn_for_amount: Optional[dict],
    all_txns: List[dict],
    clients_by_id: Optional[Dict[str, dict]],
    portal_client_id: str,
) -> Optional[dict]:
    """
    When the linked CRM client has a Home Coming–eligible EMI schedule, return installment metadata
    for per-participant tier labels (HC seats vs non-HC seats in the same enrollment).
    """
    if not clients_by_id:
        return None
    pcid = _norm_cmp_id(portal_client_id)
    ecid = _norm_cmp_id((enrollment or {}).get("client_id"))
    cl = None
    if pcid:
        cl = clients_by_id.get(pcid)
    if cl is None and ecid:
        cl = clients_by_id.get(ecid)
    if not isinstance(cl, dict):
        return None
    sub = cl.get("subscription") if isinstance(cl.get("subscription"), dict) else {}
    emis = sub.get("emis")
    if not isinstance(emis, list):
        return None
    n_sched = sum(1 for x in emis if isinstance(x, dict))
    if n_sched < 2:
        return None
    prefs = cl.get("annual_package_offer_prefs") if isinstance(cl.get("annual_package_offer_prefs"), dict) else {}
    pm_pref = str(prefs.get("payment_mode") or "").strip().lower()
    pm_sub = str(sub.get("payment_mode") or "").strip().upper()
    try:
        num_emis_sub = int(sub.get("num_emis") or 0)
    except (TypeError, ValueError):
        num_emis_sub = 0
    looks_emi = (
        pm_sub == "EMI"
        or pm_pref.startswith("emi_")
        or num_emis_sub >= 2
        or n_sched >= 3
    )
    if not looks_emi:
        return None

    tier_now = _clean_str(tier_label_for_eligibility)
    if not _eligible_for_annual_emi_admin_tier_tag(
        enrollment or {},
        program_display,
        tier_now,
        emi_row_count=n_sched,
    ):
        return None

    cadence = _annual_emi_cadence_word(prefs, sub)
    ordered_txns = sorted(
        [t for t in (all_txns or []) if str(t.get("payment_status") or "").lower() in ("paid", "complete", "completed")],
        key=_txn_sort_key,
        reverse=True,
    )
    hit: Optional[Tuple[int, int]] = None
    for t in ordered_txns:
        hit = _emi_installment_match_for_txn(t, emis)
        if hit:
            break
    if not hit and txn_for_amount:
        hit = _emi_installment_match_for_txn(txn_for_amount, emis)
    if hit:
        emi_n, total_n = hit
        if emi_n <= 0:
            return {"hit": False, "emi_n": 0, "total_n": n_sched, "cadence": cadence, "n_sched": n_sched}
        return {"hit": True, "emi_n": emi_n, "total_n": total_n, "cadence": cadence, "n_sched": n_sched}
    return {"hit": False, "emi_n": 0, "total_n": n_sched, "cadence": cadence, "n_sched": n_sched}


def _hc_emi_tier_label_from_context(ctx: dict) -> str:
    """Compact HC EMI label for admin participant / program batch rows."""
    if ctx.get("hit"):
        return _format_hc_emi_compact_label(
            emi_n=int(ctx.get("emi_n") or 0),
            total_n=int(ctx.get("total_n") or 0),
            cadence=str(ctx.get("cadence") or ""),
        )
    return "HC-EMI-1st"


def _participant_row_identity_batch_key(r: dict) -> Tuple[str, str, str, str, str]:
    """
    Stable key: participant (name + email), booker email, tier window, catalog program.
    Name is always part of identity so guests who share the booker's email (common on
    family enrollments) are not dropped when the booker has a solo checkout elsewhere.
    Program is included so a solo AWRP seat does not suppress the same person on a
    multi-seat Unleash Her Fire enrollment.
    """
    pem = (_clean_str(r.get("participant_email")) or "").strip().lower()
    pnm = (_clean_str(r.get("participant_name")) or "").strip().lower()
    be = (_clean_str(r.get("booker_email")) or "").strip().lower()
    cs = _clean_str(r.get("chosen_start_date"))
    ce = _clean_str(r.get("chosen_end_date"))
    prog = _program_title_without_batch_suffix(_clean_str(r.get("program")) or "").lower()
    if pnm and pem:
        ident = f"{pnm}|{pem}"
    elif pem:
        ident = pem
    else:
        ident = f"name:{pnm}"
    return (ident, be, cs, ce, prog)


def _participant_row_text_has_home_coming(row: dict) -> bool:
    blob = " ".join(
        [
            _clean_str(row.get("participant_program_title")),
            _clean_str(row.get("program")),
        ]
    ).lower()
    compact = blob.replace(" ", "")
    return "homecoming" in compact or "home coming" in blob


def _dedupe_mixed_cart_shadow_participant_rows(rows: List[dict]) -> List[dict]:
    """
    When the same person is both (a) a non–Home-Coming line on a multi-seat enrollment and (b) the
    only participant on another enrollment for the same batch window, drop (a). Matches portal order
    history where the AWRP seat is its own checkout, not duplicated under the combined cart row.
    """
    solo_non_hc_keys = set()
    for r in rows:
        try:
            tot = int(r.get("participant_total") or 0)
        except (TypeError, ValueError):
            tot = 0
        if tot != 1:
            continue
        if _participant_row_text_has_home_coming(r):
            continue
        k = _participant_row_identity_batch_key(r)
        if k[0] and k[1]:
            solo_non_hc_keys.add(k)

    out: List[dict] = []
    for r in rows:
        try:
            tot = int(r.get("participant_total") or 0)
        except (TypeError, ValueError):
            tot = 0
        if tot > 1 and not _participant_row_text_has_home_coming(r):
            k = _participant_row_identity_batch_key(r)
            if k in solo_non_hc_keys:
                continue
        out.append(r)
    return out


def build_participant_report_rows(
    enrollments: List[dict],
    txns_by_eid: Dict[str, List[dict]],
    *,
    paid_completed_only: bool = False,
    programs_by_id: Optional[Dict[str, dict]] = None,
    portal_cohort_by_email: Optional[Dict[str, str]] = None,
    portal_cohort_by_client_id: Optional[Dict[str, str]] = None,
    portal_clients_by_id: Optional[Dict[str, dict]] = None,
    booker_email_to_client_id: Optional[Dict[str, str]] = None,
) -> List[dict]:
    """
    One row per participant (or one booker row if participants missing).
    Includes enrollment form fields: relationship, gender, city, state, attendance, notify, referral, etc.
    Covers dashboard, cart, program page, session page, upcoming — all use `enrollments`.
    """
    rows: List[dict] = []
    done_status = frozenset(
        {
            "completed",
            "paid",
            "india_payment_approved",
        }
    )

    for e in enrollments:
        eid = e.get("id") or ""
        st = (e.get("status") or "").lower()
        txn = _pick_best_transaction_for_enrollment(e, txns_by_eid.get(eid) or [])
        pay_st = _clean_str((txn or {}).get("payment_status")).lower()
        display_status = effective_enrollment_status(e, txn)
        is_done = (
            pay_st in ("paid", "complete", "completed")
            or st in done_status
            or str(display_status or "").lower() in done_status
            or e.get("step") == 5
        )

        if paid_completed_only and not is_done:
            continue

        amt, cur = _payment_amount_currency(e, txn)
        inv = _clean_str((txn or {}).get("invoice_number")) or _clean_str(e.get("invoice_number"))
        participants = _merge_participants_for_report(e, txn)
        raw_program = display_program_title_for_enrollment(
            e, participants, None, programs_by_id=programs_by_id
        )
        program = _normalize_hc_year_separator_in_title(
            _program_title_without_batch_suffix(raw_program) or raw_program
        )
        _, enc_hc_year = _split_hc_title_base_year(program)
        item_type = _clean_str(e.get("item_type")) or _clean_str((txn or {}).get("item_type"))
        booker_name = _clean_str(e.get("booker_name"))
        booker_email = _clean_str(e.get("booker_email"))
        booker_phone = _clean_str(e.get("phone"))
        booker_country = _clean_str(e.get("booker_country"))
        created = _clean_str(e.get("created_at"))
        paid_at = _paid_at_for_report(e, txn, is_done=is_done)
        from utils.checkout_channel import checkout_channel_fields

        channel_fields = checkout_channel_fields(e, txn)
        origin = channel_fields["enrollment_origin"]

        booker_email_key = (_clean_str(e.get("booker_email")) or "").strip().lower()
        payer_email_key = (_clean_str((txn or {}).get("payer_email")) or "").strip().lower()
        txn_booker_email_key = (_clean_str((txn or {}).get("booker_email")) or "").strip().lower()
        portal_cohort = ""
        cid_key = _norm_cmp_id((txn or {}).get("portal_client_id"))
        if cid_key and portal_cohort_by_client_id:
            portal_cohort = (portal_cohort_by_client_id or {}).get(cid_key, "") or ""
        if portal_cohort_by_email:
            portal_cohort = portal_cohort or portal_cohort_by_email.get(booker_email_key, "")
            portal_cohort = portal_cohort or portal_cohort_by_email.get(payer_email_key, "")
            portal_cohort = portal_cohort or portal_cohort_by_email.get(txn_booker_email_key, "")
        if item_type.lower() == "program" and _clean_str(e.get("item_id")):
            catalog_pid = _clean_str(e.get("item_id"))
        else:
            catalog_pid = _clean_str((txn or {}).get("item_id")) or _clean_str(e.get("item_id"))
        total_slots = len(participants) if participants else 1
        tier_idx = _tier_index_from_enrollment(e, txn)
        if tier_idx is None and item_type.lower() == "program" and catalog_pid and programs_by_id:
            prog_doc = programs_by_id.get(catalog_pid)
            if isinstance(prog_doc, dict):
                inferred = _infer_tier_index_from_inr_list_prices(e, txn, prog_doc, total_slots)
                if inferred is not None:
                    tier_idx = inferred
        tier_fields = _resolve_chosen_tier_fields_for_report(
            e,
            txn,
            item_type=item_type,
            catalog_pid=catalog_pid,
            tier_index=tier_idx,
            programs_by_id=programs_by_id,
            is_done=is_done,
            portal_cohort=portal_cohort,
        )
        tier_fields["portal_cohort"] = portal_cohort
        pcid_emi = cid_key or _norm_cmp_id(e.get("client_id")) or ""
        txn_list = txns_by_eid.get(eid) or []
        if not pcid_emi and txn_list:
            for t in txn_list:
                pcid_emi = _norm_cmp_id(t.get("portal_client_id"))
                if pcid_emi:
                    break
        if not pcid_emi and booker_email_to_client_id:
            for em_key in (booker_email_key, payer_email_key, txn_booker_email_key):
                pcid_emi = _norm_cmp_id((booker_email_to_client_id or {}).get(em_key, ""))
                if pcid_emi:
                    break
        emi_ctx = _compute_hc_emi_overlay_context(
            tier_label_for_eligibility=tier_fields.get("tier_label") or "",
            enrollment=e,
            program_display=program,
            txn_for_amount=txn,
            all_txns=txn_list,
            clients_by_id=portal_clients_by_id,
            portal_client_id=pcid_emi,
        )

        def push_row(p: Optional[dict], index: int, *, booker_only: bool) -> None:
            if booker_only or p is None:
                ph = booker_phone
                wa = booker_phone
                row = {
                    "invoice_number": inv,
                    "enrollment_id": eid,
                    "program": program,
                    "home_coming_year": enc_hc_year,
                    "item_type": item_type,
                    "enrollment_status": _clean_str(display_status),
                    "enrollment_origin": origin,
                    "checkout_channel": channel_fields["checkout_channel"],
                    "checkout_channel_label": channel_fields["checkout_channel_label"],
                    "booker_name": booker_name,
                    "booker_email": booker_email,
                    "booker_phone": booker_phone,
                    "booker_country": booker_country,
                    "participant_index": 1,
                    "participant_total": 1,
                    "participant_name": booker_name,
                    "relationship": "",
                    "age": "",
                    "gender": "",
                    "country": booker_country,
                    "city": "",
                    "state": "",
                    "attendance_mode": "",
                    "notify_enrollment": "",
                    "participant_email": booker_email,
                    "phone": ph,
                    "whatsapp": wa,
                    "is_first_time": "",
                    "referral_source": "",
                    "referred_by_name": "",
                    "referred_by_email": "",
                    "participant_program_id": "",
                    "participant_program_title": "",
                    "participant_uid": "",
                    "payment_amount": amt,
                    "payment_currency": cur,
                    "payment_status": pay_st or _clean_str(display_status),
                    "created_at": created,
                    "paid_at": paid_at,
                    **_payment_tracking_fields_for_report(e, txn),
                }
                row.update(tier_fields)
                rows.append(row)
                return

            p_phone = _clean_str(_scalar_field(p, "phone", "Phone"))
            p_wa = _clean_str(_scalar_field(p, "whatsapp", "WhatsApp"))
            ph = p_phone or booker_phone
            wa = (p_wa or p_phone) or ph
            notify_yes = _notify_yes_from_participant(p)
            first_time_v = _scalar_field(p, "is_first_time", "isFirstTime")
            is_first = bool(first_time_v) if isinstance(first_time_v, bool) else str(first_time_v).strip().lower() in ("1", "true", "yes")
            row = {
                "invoice_number": inv,
                "enrollment_id": eid,
                "program": program,
                "home_coming_year": enc_hc_year if _participant_seat_is_home_coming(p) else "",
                "item_type": item_type,
                "enrollment_status": _clean_str(display_status),
                "enrollment_origin": origin,
                "checkout_channel": channel_fields["checkout_channel"],
                "checkout_channel_label": channel_fields["checkout_channel_label"],
                "booker_name": booker_name,
                "booker_email": booker_email,
                "booker_phone": booker_phone,
                "booker_country": booker_country,
                "participant_index": index,
                "participant_total": total_slots,
                "participant_name": _clean_str(_scalar_field(p, "name", "Name")) or booker_name,
                "relationship": _clean_str(_scalar_field(p, "relationship", "Relationship")),
                "age": _format_age_for_report(_scalar_field(p, "age", "Age")),
                "gender": _clean_str(_scalar_field(p, "gender", "Gender")),
                "country": _clean_str(_scalar_field(p, "country", "Country")) or booker_country,
                "city": _clean_str(_scalar_field(p, "city", "City")),
                "state": _clean_str(_scalar_field(p, "state", "State")),
                "attendance_mode": _attendance_mode_from_participant(p),
                "notify_enrollment": "Yes" if notify_yes else "No",
                "participant_email": _clean_str(_scalar_field(p, "email", "Email")),
                "phone": ph,
                "whatsapp": wa,
                "is_first_time": "Yes" if is_first else "No",
                "referral_source": _clean_str(_scalar_field(p, "referral_source", "referralSource")),
                "referred_by_name": _clean_str(_scalar_field(p, "referred_by_name", "referredByName")),
                "referred_by_email": _clean_str(_scalar_field(p, "referred_by_email", "referredByEmail")),
                "participant_program_id": _clean_str(_scalar_field(p, "program_id", "programId")),
                "participant_program_title": _clean_str(_scalar_field(p, "program_title", "programTitle")),
                "participant_uid": _clean_str(_scalar_field(p, "uid", "UID")),
                "payment_amount": _participant_row_payment_amount(p, amt),
                "payment_currency": cur,
                "payment_status": pay_st or _clean_str(display_status),
                "created_at": created,
                "paid_at": paid_at,
                **_payment_tracking_fields_for_report(e, txn),
            }
            row_tf = dict(tier_fields)
            if emi_ctx and _participant_seat_is_home_coming(p):
                row_tf["tier_label"] = _hc_emi_tier_label_from_context(emi_ctx)
            elif emi_ctx and not _participant_seat_is_home_coming(p):
                row_tf = _tier_fields_for_non_hc_participant_seat(
                    p,
                    e,
                    txn,
                    item_type=item_type,
                    catalog_pid=catalog_pid,
                    enrollment_tier_idx=tier_idx,
                    programs_by_id=programs_by_id,
                    base_tier_fields=tier_fields,
                    is_done=is_done,
                )
            elif (
                not emi_ctx
                and _tier_label_implies_catalog_one_month(_clean_str(tier_fields.get("tier_label")))
                and _enrollment_looks_like_home_coming(e, program)
                and _participant_seat_is_home_coming(p)
            ):
                row_tf["tier_label"] = "HC-EMI-1st"
            row.update(row_tf)
            if not _participant_seat_is_home_coming(p):
                row["program"] = _program_display_label_for_non_hc_seat(
                    p,
                    programs_by_id=programs_by_id,
                    row_tf=row_tf,
                    enrollment=e,
                    txn=txn,
                )
                row["home_coming_year"] = ""
            rows.append(row)

        if not participants:
            push_row(None, 1, booker_only=True)
        else:
            for i, p in enumerate(participants, start=1):
                push_row(p, i, booker_only=False)

    return _dedupe_mixed_cart_shadow_participant_rows(rows)


UPLOAD_DIR = ROOT_DIR / "uploads" / "payment_proofs"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


@router.post("/submit-proof")
async def submit_payment_proof(
    enrollment_id: str = Form(...),
    payer_name: str = Form(...),
    payer_email: str = Form(""),
    payer_phone: str = Form(""),
    payment_date: str = Form(...),
    bank_name: str = Form(""),
    transaction_id: str = Form(...),
    amount: str = Form(...),
    city: str = Form(""),
    state: str = Form(""),
    payment_method: str = Form(""),
    program_type: str = Form(""),
    selected_item: str = Form(""),
    is_emi: str = Form("false"),
    emi_total_months: str = Form(""),
    emi_months_covered: str = Form(""),
    notes: str = Form(""),
    screenshot: Optional[UploadFile] = File(None),
):
    """Submit India alternative payment proof for admin approval."""
    # Validate enrollment exists (skip for standalone 'MANUAL' submissions)
    enrollment = {}
    if enrollment_id != "MANUAL":
        enrollment = await db.enrollments.find_one({"id": enrollment_id}, {"_id": 0}) or {}

    pm = (payment_method or "").strip().lower()
    requires_screenshot = pm in {"cash_deposit", "cheque"}
    if requires_screenshot:
        if screenshot is None or not (getattr(screenshot, "filename", None) or "").strip():
            if pm == "cheque":
                detail = "Payment screenshot is required for cheque (e.g. scan or photo of the cheque / deposit proof)."
            else:
                detail = "Payment screenshot is required for cash deposit (e.g. deposit slip or receipt)."
            raise HTTPException(status_code=400, detail=detail)

    if pm in {"cash_deposit", "cheque"} and not (notes or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Notes are required: who deposited or issued the cheque, which city, and which bank / branch.",
        )

    if pm == "upi" and not (notes or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Notes are required for UPI / GPay: who paid (name as on the app) and when you paid (date/time if possible).",
        )

    screenshot_public_url = ""
    if screenshot is not None and (getattr(screenshot, "filename", None) or "").strip():
        # Save screenshot (S3 when configured, else local disk unless REQUIRE_S3_FOR_UPLOADS)
        ext = screenshot.filename.split(".")[-1] if "." in screenshot.filename else "png"
        filename = f"{uuid.uuid4().hex[:12]}.{ext}"
        proof_bytes = await screenshot.read()
        mime, _ = mimetypes.guess_type(filename)
        mime = mime or "image/png"
        must_s3 = s3_storage.media_must_use_s3()
        if must_s3 and not s3_storage.is_s3_enabled():
            raise HTTPException(
                status_code=503,
                detail=(
                    "Payment proof screenshots must be stored in S3 (REQUIRE_S3_FOR_UPLOADS) but S3 is not configured. "
                    "See GET /api/upload/storage-status."
                ),
            )
        if s3_storage.is_s3_enabled():
            key = s3_storage.payment_proof_key(filename)
            try:
                screenshot_public_url = s3_storage.upload_bytes(key, proof_bytes, mime)
            except Exception as e:
                if must_s3:
                    raise HTTPException(status_code=503, detail=f"S3 upload failed: {e}") from e
                logger.warning("S3 payment proof upload failed; saving locally: %s", e)
                filepath = UPLOAD_DIR / filename
                with open(filepath, "wb") as f:
                    f.write(proof_bytes)
                screenshot_public_url = f"/api/uploads/payment_proofs/{filename}"
        else:
            filepath = UPLOAD_DIR / filename
            with open(filepath, "wb") as f:
                f.write(proof_bytes)
            screenshot_public_url = f"/api/uploads/payment_proofs/{filename}"

    proof = {
        "id": str(uuid.uuid4()),
        "enrollment_id": enrollment_id,
        "booker_name": enrollment.get("booker_name", payer_name),
        "booker_email": enrollment.get("booker_email", payer_email),
        "payer_name": payer_name,
        "payer_email": payer_email,
        "payer_phone": payer_phone,
        "payment_date": payment_date,
        "bank_name": bank_name,
        "transaction_id": transaction_id,
        "program_type": program_type,
        "selected_item": selected_item,
        "item_id": (enrollment.get("item_id") or "").strip() if enrollment else "",
        "item_type": ((enrollment.get("item_type") or "program") if enrollment else "program").strip().lower(),
        "program_title": enrollment.get("item_title", selected_item or program_type),
        "amount": amount,
        "city": city,
        "state": state,
        "payment_method": payment_method,
        "is_emi": is_emi == "true",
        "emi_total_months": int(emi_total_months) if emi_total_months else None,
        "emi_months_covered": int(emi_months_covered) if emi_months_covered else None,
        "notes": notes,
        "screenshot_url": screenshot_public_url,
        "status": "pending",
        "participants": enrollment.get("participants", []),
        "participant_count": enrollment.get("participant_count", 1),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.india_payment_proofs.insert_one(proof)

    # Update enrollment status if linked
    if enrollment_id != "MANUAL" and enrollment:
        await db.enrollments.update_one(
            {"id": enrollment_id},
            {"$set": {
                "status": "india_payment_proof_submitted",
                "india_payment_proof_id": proof["id"],
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }}
        )

    logger.info(f"[INDIA PAYMENT PROOF] enrollment={enrollment_id}, txn={transaction_id}, amount={amount}")
    return {"message": "Payment proof submitted successfully. Awaiting admin approval.", "proof_id": proof["id"]}


@router.get("/admin/list")
async def list_payment_proofs():
    """Admin: list all India payment proofs."""
    proofs = await db.india_payment_proofs.find({}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return proofs


@router.put("/admin/proofs/{proof_id}")
async def update_payment_proof(proof_id: str, data: dict):
    """Admin: edit a submitted payment proof before approving."""
    allowed_fields = ['payer_name', 'booker_email', 'amount', 'transaction_id', 'program_title',
                       'bank_name', 'payment_date', 'payment_method', 'city', 'state', 'admin_notes', 'phone']
    update = {k: v for k, v in data.items() if k in allowed_fields and v is not None}
    if 'amount' in update:
        try: update['amount'] = float(update['amount'])
        except: pass
    update['updated_at'] = datetime.now(timezone.utc).isoformat()
    await db.india_payment_proofs.update_one({"id": proof_id}, {"$set": update})
    return {"message": "Proof updated"}


def _titles_blob_for_home_coming_check(proof: dict, enrollment: dict) -> str:
    parts = [
        proof.get("program_title"),
        proof.get("selected_item"),
        proof.get("program_type"),
        (enrollment or {}).get("item_title"),
    ]
    return " ".join(str(p or "") for p in parts).lower()


def _is_home_coming_context(proof: dict, enrollment: dict) -> bool:
    blob = _titles_blob_for_home_coming_check(proof, enrollment)
    compact = blob.replace(" ", "")
    return "home coming" in blob or "homecoming" in compact


def _enrollment_looks_like_home_coming(enrollment: dict, program_display: str = "") -> bool:
    """True when reporting row is clearly Home Coming (participant titles, item title, resolved program label)."""
    if not enrollment:
        return False
    parts = [
        enrollment.get("item_title"),
        enrollment.get("program_title"),
        enrollment.get("selected_program_title"),
        program_display,
    ]
    for p in enrollment.get("participants") or []:
        if isinstance(p, dict):
            parts.append(_scalar_field(p, "program_title", "programTitle"))
    for line in enrollment.get("portal_cart_lines") or []:
        if isinstance(line, dict):
            parts.append(line.get("title") or line.get("program_title") or line.get("name"))
    blob = " ".join(str(p or "") for p in parts).lower()
    compact = blob.replace(" ", "")
    return "home coming" in blob or "homecoming" in compact


def _tier_label_implies_catalog_one_month(label: str) -> bool:
    """Catalog / chosen tier text that reads like a single-month option (misleading on EMI annual)."""
    s = (label or "").strip().lower()
    if not s:
        return False
    if re.search(r"\b1\s*[-]?\s*months?\b", s):
        return True
    if re.search(r"\bone\s+months?\b", s):
        return True
    if re.search(r"\b30\s*[-]?\s*days?\b", s):
        return True
    return False


def _eligible_for_annual_emi_admin_tier_tag(
    enrollment: dict,
    program_display: str,
    tier_label: str,
    *,
    emi_row_count: int,
) -> bool:
    """Whether we should replace or tag tier text so admins do not read EMI annual as a one-month program."""
    if emi_row_count < 2:
        return False
    if _enrollment_looks_like_home_coming(enrollment or {}, program_display):
        return True
    # Dashboard / cart rows: catalog may still say "1 Month" while CRM has a multi-installment schedule.
    if emi_row_count >= 3 and _tier_label_implies_catalog_one_month(tier_label):
        return True
    return False


def _emi_sort_number(emi: dict) -> int:
    try:
        return int(emi.get("number") or emi.get("emi_number") or 999)
    except (TypeError, ValueError):
        return 999


def _mark_subscription_emi_paid_from_india_proof(emi: dict, proof: dict) -> bool:
    """Update one EMI dict in-place to match an approved India manual proof. Returns True if changed."""
    if not isinstance(emi, dict):
        return False
    if str(emi.get("status", "")).lower() == "paid":
        return False
    pay_raw = str(proof.get("payment_date") or "").strip()
    pay_date = pay_raw[:10] if len(pay_raw) >= 10 else ""
    if not pay_date:
        pay_date = datetime.now(timezone.utc).date().isoformat()
    pm = (proof.get("payment_method") or "").strip().lower() or "manual_proof"
    emi["status"] = "paid"
    emi["date"] = pay_date
    emi["paid_date"] = pay_date
    emi["payment_method"] = pm
    emi["transaction_id"] = str(proof.get("transaction_id") or "").strip()
    emi["paid_by"] = str(
        proof.get("payer_name") or proof.get("booker_name") or ""
    ).strip()
    su = str(proof.get("screenshot_url") or "").strip()
    rec = str(proof.get("receipt_url") or "").strip()
    if su:
        emi["receipt_url"] = su
    elif rec:
        emi["receipt_url"] = rec
    emi["remaining"] = 0.0
    pid = proof.get("id")
    if pid:
        emi["india_payment_proof_id"] = pid
    return True


async def _apply_home_coming_emi_payment_sync(
    *,
    client_id: str,
    proof: dict,
    enrollment: dict,
    log_prefix: str = "Home Coming EMIs synced",
    log_extra_id: Any = None,
) -> None:
    """
    Student Home Coming schedule reads ``clients.subscription.emis`` from GET /student/home.
    Used for India proof approval and for Razorpay/Stripe enrollment payments.
    """
    cid = (client_id or "").strip()
    if not cid or not _is_home_coming_context(proof, enrollment or {}):
        return
    cl = await db.clients.find_one({"id": cid})
    if not cl:
        return
    sub = dict(cl.get("subscription") or {})
    emis = sub.get("emis")
    if not isinstance(emis, list) or len(emis) == 0:
        return
    emis = [dict(e) if isinstance(e, dict) else e for e in emis]

    try:
        amt = float(proof.get("amount") or 0)
    except (TypeError, ValueError):
        amt = 0.0

    changed = False
    if proof.get("is_emi"):
        try:
            n = int(proof.get("emi_months_covered") or 0)
        except (TypeError, ValueError):
            n = 0
        if n >= 1:
            for emi in emis:
                if not isinstance(emi, dict):
                    continue
                try:
                    en = int(emi.get("number") or emi.get("emi_number") or 0)
                except (TypeError, ValueError):
                    en = 0
                if en == n:
                    changed = _mark_subscription_emi_paid_from_india_proof(emi, proof) or changed
                    break
    else:
        unpaid = [
            e for e in emis if isinstance(e, dict) and str(e.get("status", "")).lower() != "paid"
        ]
        if unpaid:
            total_unpaid = 0.0
            for e in unpaid:
                try:
                    total_unpaid += float(e.get("amount") or 0)
                except (TypeError, ValueError):
                    pass
            tol = max(2.0, total_unpaid * 0.02) if total_unpaid > 0 else 2.0
            if total_unpaid > 0 and amt + 1e-6 >= total_unpaid - tol:
                for emi in unpaid:
                    changed = _mark_subscription_emi_paid_from_india_proof(emi, proof) or changed
            # One installment via Razorpay/Stripe (no emi_months_covered) — match amount to a row.
            if not changed and amt > 0:
                tol_emi = max(2.0, amt * 0.02)
                matches: List[dict] = []
                for e in unpaid:
                    if not isinstance(e, dict) or str(e.get("status", "")).lower() == "paid":
                        continue
                    try:
                        ea = float(e.get("amount") or 0)
                    except (TypeError, ValueError):
                        continue
                    if ea > 0 and abs(ea - amt) <= tol_emi:
                        matches.append(e)
                if matches:
                    pick = sorted(matches, key=_emi_sort_number)[0]
                    changed = _mark_subscription_emi_paid_from_india_proof(pick, proof) or changed

    if not changed:
        return
    sub["emis"] = emis
    await db.clients.update_one(
        {"id": cid},
        {
            "$set": {
                "subscription": sub,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
        },
    )
    logger.info("%s client=%s ref=%s", log_prefix, cid, log_extra_id or proof.get("id"))


def _proof_like_from_enrollment_transaction(enrollment: dict, transaction: dict) -> dict:
    pay_raw = ""
    pa = transaction.get("paid_at")
    if isinstance(pa, str) and pa.strip():
        pay_raw = pa.strip()
    elif hasattr(pa, "isoformat"):
        try:
            pay_raw = pa.isoformat()
        except Exception:
            pay_raw = ""
    if not pay_raw:
        ua = transaction.get("updated_at")
        if isinstance(ua, str) and ua.strip():
            pay_raw = ua.strip()
        elif hasattr(ua, "isoformat"):
            try:
                pay_raw = ua.isoformat()
            except Exception:
                pay_raw = ""
    try:
        amt = float(transaction.get("amount") or 0)
    except (TypeError, ValueError):
        amt = 0.0
    pm_from_tx = str(transaction.get("payment_method") or "").strip().lower()
    prov = str(transaction.get("payment_provider") or "").strip().lower()
    if prov == "razorpay":
        pm = "razorpay"
    elif pm_from_tx == "manual_proof":
        pm = "manual_proof"
    elif prov == "stripe":
        pm = "stripe"
    elif prov:
        pm = prov
    elif pm_from_tx:
        pm = pm_from_tx
    else:
        pm = str(enrollment.get("payment_method") or "stripe").lower()
    tid = str(transaction.get("razorpay_payment_id") or "").strip()
    if not tid:
        tid = str(transaction.get("stripe_session_id") or "").strip()
    sid = str(transaction.get("stripe_session_id") or "").strip()
    receipt_url = f"/payment/success?session_id={sid}" if sid else ""
    return {
        "program_title": transaction.get("item_title") or enrollment.get("item_title"),
        "selected_item": enrollment.get("item_id") or transaction.get("item_id"),
        "program_type": str(
            enrollment.get("program_type") or enrollment.get("item_type") or transaction.get("item_type") or ""
        ),
        "amount": amt,
        "payment_method": pm,
        "transaction_id": tid,
        "payment_date": pay_raw,
        "is_emi": bool(enrollment.get("checkout_is_emi")),
        "emi_months_covered": enrollment.get("checkout_emi_months_covered"),
        "payer_name": transaction.get("booker_name"),
        "booker_name": transaction.get("booker_name"),
        "screenshot_url": "",
        "receipt_url": receipt_url,
        "id": None,
    }


def _merge_india_proof_into_proof_like(proof_like: dict, proof_doc: dict, tx: dict) -> dict:
    """Enrich synthetic proof_like with fields stored only on india_payment_proofs (EMI month, UPI proof, etc.)."""
    out = dict(proof_like)
    if (proof_doc.get("status") or "").strip().lower() != "approved":
        return out
    if proof_doc.get("is_emi") is not None:
        out["is_emi"] = bool(proof_doc.get("is_emi"))
    if proof_doc.get("emi_months_covered") is not None:
        out["emi_months_covered"] = proof_doc.get("emi_months_covered")
    for k in ("program_title", "selected_item", "program_type"):
        v = proof_doc.get(k)
        if isinstance(v, str) and v.strip():
            out[k] = v.strip()
    pd = proof_doc.get("payment_date")
    if isinstance(pd, str) and len(pd.strip()) >= 8:
        out["payment_date"] = pd.strip()
    ptid = str(proof_doc.get("transaction_id") or "").strip()
    if ptid:
        out["transaction_id"] = ptid
    su = str(proof_doc.get("screenshot_url") or "").strip()
    if su:
        out["screenshot_url"] = su
    out["payer_name"] = proof_doc.get("payer_name") or out.get("payer_name")
    out["booker_name"] = proof_doc.get("booker_name") or out.get("booker_name")
    out["id"] = proof_doc.get("id")
    try:
        out["amount"] = float(tx.get("amount") if tx.get("amount") is not None else proof_doc.get("amount") or 0)
    except (TypeError, ValueError):
        pass
    pm = (proof_doc.get("payment_method") or "").strip().lower()
    if pm:
        out["payment_method"] = pm
    return out


async def _resolve_portal_client_id_for_home_coming_emi(tx: dict, enrollment: dict) -> str:
    pcid = (tx.get("portal_client_id") or "").strip()
    if pcid:
        return pcid
    ce = str(enrollment.get("client_id") or "").strip()
    if ce:
        return ce
    be = (enrollment.get("booker_email") or tx.get("booker_email") or "").strip().lower()
    if be:
        crow = await db.clients.find_one({"email": be}, {"id": 1})
        if crow:
            return str(crow.get("id") or "").strip()
    return ""


def _add_calendar_months_to_date(d: date, months: int) -> date:
    """Add whole calendar months (same idea as Sacred Home ``addCalendarMonthsYmd``)."""
    total = d.month - 1 + int(months)
    y = d.year + total // 12
    m = total % 12 + 1
    dim = calendar.monthrange(y, m)[1]
    return date(y, m, min(d.day, dim))


def _calendar_date_from_tx_or_proof(tx: dict, proof_like: dict) -> Optional[date]:
    """Best-effort payment calendar day for renewal alignment."""
    from routes.student import _parse_ymd_loose

    pd = (proof_like or {}).get("payment_date")
    if isinstance(pd, str) and len(pd) >= 10:
        d = _parse_ymd_loose(pd[:10])
        if d:
            return d
    for key in ("paid_at", "updated_at", "created_at"):
        v = (tx or {}).get(key)
        if isinstance(v, str) and len(v) >= 10:
            d = _parse_ymd_loose(v[:10])
            if d:
                return d
    return None


HOME_COMING_BUNDLE_DOM = 3


def _anchor_home_coming_bundle_start(d: date) -> date:
    """Sacred Home annual bundles always start on the 3rd (matches dashboard ``anchorHomeComingBundleStartYmd``)."""
    dim = calendar.monthrange(d.year, d.month)[1]
    return date(d.year, d.month, min(HOME_COMING_BUNDLE_DOM, dim))


def _iso_updated_on_or_before_payment(iso_ts: Optional[str], pay_d: date) -> bool:
    """True when a prefs timestamp was saved on or before the payment calendar day."""
    if not isinstance(iso_ts, str) or len(iso_ts.strip()) < 10:
        return True
    try:
        pud = datetime.fromisoformat(iso_ts.replace("Z", "+00:00")).date()
    except ValueError:
        return True
    return pud <= pay_d


def _resolve_home_coming_checkout_start_date(
    cl: dict,
    enrollment: dict,
    pay_d: Optional[date],
) -> Optional[date]:
    """
    Bundle start chosen at Sacred Home checkout: saved prefs (when set before/at payment),
    enrollment tier dates, then 3rd of the month after payment.
    """
    from routes.student import _parse_ymd_loose

    prefs = cl.get("annual_package_offer_prefs") if isinstance(cl.get("annual_package_offer_prefs"), dict) else {}
    pref_sources: List[str] = []
    if pay_d is None or _iso_updated_on_or_before_payment(prefs.get("updated_at"), pay_d):
        pref_sources.append(str(prefs.get("desired_start_date") or "").strip()[:10])
    pref_sources.append(str(enrollment.get("chosen_start_date") or "").strip()[:10])
    for raw in pref_sources:
        if len(raw) == 10:
            d = _parse_ymd_loose(raw)
            if d:
                return _anchor_home_coming_bundle_start(d)
    if pay_d:
        m = pay_d.month + 1
        y = pay_d.year
        if m > 12:
            m = 1
            y += 1
        dim = calendar.monthrange(y, m)[1]
        return date(y, m, min(HOME_COMING_BUNDLE_DOM, dim))
    return None


def _subscription_has_paid_emi(sub: dict) -> bool:
    emis = sub.get("emis") or []
    return any(isinstance(e, dict) and str(e.get("status", "")).lower() == "paid" for e in emis)


def _is_dashboard_home_coming_catalog_checkout(enrollment: dict) -> bool:
    if enrollment.get("home_coming_catalog_checkout") in (True, "true", 1):
        return True
    from utils.home_coming_discount_scope import home_coming_catalog_checkout_from_context

    return home_coming_catalog_checkout_from_context(enrollment)


def _home_coming_bundle_duration_months(sub0: dict) -> int:
    pkg_id = (sub0.get("package_id") or "").strip()
    duration = 12
    if not pkg_id:
        return duration
    # Duration lookup is async in callers; this sync helper only reads inline overrides.
    try:
        inline = sub0.get("duration_months")
        if inline is not None:
            return max(1, min(120, int(inline)))
    except (TypeError, ValueError):
        pass
    return duration


async def _home_coming_duration_from_subscription(sub0: dict) -> int:
    pkg_id = (sub0.get("package_id") or "").strip()
    duration = _home_coming_bundle_duration_months(sub0)
    if pkg_id:
        pkg_row = await db.annual_packages.find_one({"package_id": pkg_id}, {"_id": 0, "duration_months": 1})
        if pkg_row and pkg_row.get("duration_months") is not None:
            try:
                duration = max(1, min(120, int(pkg_row["duration_months"])))
            except (TypeError, ValueError):
                pass
    return duration


def _anchored_starts_match(a: Optional[date], b: Optional[date]) -> bool:
    if not a or not b:
        return False
    return _anchor_home_coming_bundle_start(a) == _anchor_home_coming_bundle_start(b)


def _subscription_start_looks_unsynced(sub: dict, pay_d: Optional[date], checkout_start: date) -> bool:
    """True when CRM dates likely predate the member's Sacred Home checkout pick."""
    from routes.student import _parse_ymd_loose

    raw = str(sub.get("start_date") or "").strip()[:10]
    sd = _parse_ymd_loose(raw)
    if not sd:
        return True
    if _anchored_starts_match(sd, checkout_start):
        return False
    if pay_d and abs((sd - pay_d).days) <= 14:
        return True
    return False


async def _persist_home_coming_calendar_window(
    *,
    pcid: str,
    cl: dict,
    start_d: date,
    duration: int,
    bump_iris_year: bool,
    ledger_source: str,
    log_label: str,
    pay_d: Optional[date] = None,
    prev_end: Optional[date] = None,
) -> None:
    from routes.student import _add_months_subscription_end
    from routes.clients import (
        HOME_COMING_SKU,
        _program_detail_row_looks_annual_bundle,
        _append_annual_period_ledger,
    )
    from routes.subscribers import _regenerate_emi_schedule_inplace

    start_d = _anchor_home_coming_bundle_start(start_d)
    end_s = _add_months_subscription_end(start_d.isoformat(), duration)
    if not end_s or len(end_s) < 10:
        return

    sub0 = cl.get("subscription") or {}
    sub = dict(sub0) if sub0 else {}
    prev_sub_snapshot = dict(sub0) if sub0 else {}
    start_iso = start_d.isoformat()

    sub["start_date"] = start_iso
    sub["end_date"] = end_s[:10]
    pd = sub.get("programs_detail")
    if isinstance(pd, list):
        for p in pd:
            if isinstance(p, dict) and _program_detail_row_looks_annual_bundle(p):
                p["start_date"] = start_iso
                p["end_date"] = end_s[:10]

    asy = dict(cl.get("annual_subscription") or {})
    old_iris_year = None
    try:
        old_iris_year = int(sub0.get("iris_year") or asy.get("iris_year") or 1)
    except (TypeError, ValueError):
        old_iris_year = 1

    if bump_iris_year and old_iris_year is not None:
        sub["iris_year"] = max(1, min(12, old_iris_year + 1))
        asy["iris_year"] = sub["iris_year"]
    else:
        if not sub.get("iris_year"):
            sub["iris_year"] = old_iris_year or 1
        if not asy.get("iris_year"):
            asy["iris_year"] = sub.get("iris_year") or old_iris_year or 1

    asy["start_date"] = start_iso
    asy["end_date"] = end_s[:10]
    if not asy.get("package_sku"):
        asy["package_sku"] = HOME_COMING_SKU

    _regenerate_emi_schedule_inplace(sub)

    ledger = None
    if bump_iris_year and prev_sub_snapshot.get("start_date") and prev_sub_snapshot.get("end_date"):
        ledger = _append_annual_period_ledger(
            cl,
            prev_sub_snapshot,
            sub,
            source=ledger_source,
            iris_year=old_iris_year,
            fee_snapshot=prev_sub_snapshot,
        )

    now = datetime.now(timezone.utc).isoformat()
    set_doc: Dict[str, Any] = {"subscription": sub, "annual_subscription": asy, "updated_at": now}
    if ledger is not None:
        set_doc["annual_period_ledger"] = ledger
    if not cl.get("annual_member_dashboard"):
        set_doc["annual_member_dashboard"] = True

    await db.clients.update_one({"id": pcid}, {"$set": set_doc})
    logger.info(
        "Home Coming %s client=%s start=%s end=%s (paid=%s prev_end=%s)",
        log_label,
        pcid,
        start_iso,
        end_s[:10],
        pay_d.isoformat() if pay_d else "—",
        prev_end.isoformat() if prev_end else "—",
    )


async def sync_home_coming_renewal_calendar_after_paid_enrollment_tx(
    tx: dict,
    enrollment: dict,
    proof_like: dict,
) -> None:
    """
    After a **paid** Dashboard Home Coming checkout, persist the membership window on the client.

    Handles first-time Sacred Home enrollments (no prior annual window), realigning stale CRM dates
    to the member's chosen start before payment, and renewals when payment falls after the prior end.

    Writes ``subscription.start_date`` / ``end_date``, matching ``programs_detail`` annual-like rows,
    ``annual_subscription`` start/end, and regenerates EMI due dates when applicable.
    """
    from routes.student import _add_months_subscription_end, _parse_ymd_loose
    from routes.clients import effective_annual_portal_dates

    if not tx or str(tx.get("payment_status") or "").lower() != "paid":
        return
    if not _is_home_coming_context(proof_like or {}, enrollment or {}):
        return
    pcid = await _resolve_portal_client_id_for_home_coming_emi(tx, enrollment or {})
    if not pcid:
        return
    pay_d = _calendar_date_from_tx_or_proof(tx, proof_like or {})
    if not pay_d:
        return
    cl = await db.clients.find_one(
        {"id": pcid},
        {
            "_id": 0,
            "subscription": 1,
            "annual_subscription": 1,
            "annual_package_offer_prefs": 1,
            "annual_member_dashboard": 1,
            "annual_period_ledger": 1,
        },
    )
    if not cl:
        return

    sub0 = cl.get("subscription") or {}
    duration = await _home_coming_duration_from_subscription(sub0)
    checkout_start = _resolve_home_coming_checkout_start_date(cl, enrollment or {}, pay_d)
    prev_start, prev_end, _src = effective_annual_portal_dates(cl)
    is_catalog = _is_dashboard_home_coming_catalog_checkout(enrollment or {})
    has_paid_emi = _subscription_has_paid_emi(sub0)

    # First Sacred Home enrollment — no annual window on file yet.
    if not prev_end:
        if not checkout_start:
            return
        await _persist_home_coming_calendar_window(
            pcid=pcid,
            cl=cl,
            start_d=checkout_start,
            duration=duration,
            bump_iris_year=False,
            ledger_source="home_coming_paid_initial",
            log_label="initial calendar synced",
            pay_d=pay_d,
        )
        return

    # Dashboard checkout with dates that never matched the member's chosen start (e.g. payment-day placeholder).
    if (
        is_catalog
        and checkout_start
        and not has_paid_emi
        and _subscription_start_looks_unsynced(sub0, pay_d, checkout_start)
    ):
        await _persist_home_coming_calendar_window(
            pcid=pcid,
            cl=cl,
            start_d=checkout_start,
            duration=duration,
            bump_iris_year=False,
            ledger_source="home_coming_paid_initial_align",
            log_label="checkout calendar aligned",
            pay_d=pay_d,
            prev_end=prev_end,
        )
        return

    prefs = cl.get("annual_package_offer_prefs") if isinstance(cl.get("annual_package_offer_prefs"), dict) else {}
    desired_raw = str(prefs.get("desired_start_date") or "").strip()[:10]
    desired_d = _parse_ymd_loose(desired_raw) if len(desired_raw) == 10 else None
    if desired_d:
        desired_d = _anchor_home_coming_bundle_start(desired_d)
    # Allow valid early renewals: if member already picked a next-cycle start date after current end,
    # do not block rollover just because payment arrived before previous window end date.
    if pay_d <= prev_end and not (desired_d and desired_d > prev_end):
        return

    rs = prev_start or _parse_ymd_loose(str((sub0.get("start_date") or "")).strip()[:10])

    start_d: Optional[date] = None
    if desired_d and prev_end and desired_d > prev_end:
        start_d = desired_d
    elif rs:
        s = rs
        for _guard in range(24):
            win_end_s = _add_months_subscription_end(s.isoformat(), duration)
            win_end = _parse_ymd_loose(win_end_s)
            if not win_end:
                break
            if pay_d <= win_end:
                start_d = s
                break
            ns = _add_calendar_months_to_date(s, duration)
            if ns <= s:
                break
            s = ns
        if start_d is None:
            start_d = s
    else:
        logger.warning(
            "Home Coming renewal calendar: skip client=%s (no anchor start; set desired_start_date or subscription.start_date)",
            pcid,
        )
        return

    if not start_d:
        return

    await _persist_home_coming_calendar_window(
        pcid=pcid,
        cl=cl,
        start_d=start_d,
        duration=duration,
        bump_iris_year=True,
        ledger_source="home_coming_paid_upgrade",
        log_label="renewal calendar synced",
        pay_d=pay_d,
        prev_end=prev_end,
    )


async def sync_home_coming_emis_for_paid_enrollment_tx(tx: dict) -> None:
    """
    Update Home Coming ``clients.subscription.emis`` from a paid enrollment transaction.
    Called from the receipt pipeline so manual India approvals stay in sync as soon as receipts go out,
    and from Razorpay/Stripe hooks when no receipt is sent.
    """
    if not tx or str(tx.get("payment_status") or "").lower() != "paid":
        return
    enrollment_id = (tx.get("enrollment_id") or "").strip()
    if not enrollment_id:
        return
    enrollment = await db.enrollments.find_one({"id": enrollment_id}, {"_id": 0})
    if not enrollment:
        return
    pcid = await _resolve_portal_client_id_for_home_coming_emi(tx, enrollment)
    if not pcid:
        return
    proof_like = _proof_like_from_enrollment_transaction(enrollment, tx)
    iid = (tx.get("india_proof_id") or tx.get("india_payment_proof_id") or "").strip()
    if iid:
        proof_doc = await db.india_payment_proofs.find_one({"id": iid}, {"_id": 0})
        if proof_doc and (proof_doc.get("status") or "").strip().lower() == "approved":
            proof_like = _merge_india_proof_into_proof_like(proof_like, proof_doc, tx)
    try:
        await sync_home_coming_renewal_calendar_after_paid_enrollment_tx(tx, enrollment, proof_like)
    except Exception as ex:
        logger.warning("Home Coming renewal calendar sync: %s", ex)
    await _apply_home_coming_emi_payment_sync(
        client_id=pcid,
        proof=proof_like,
        enrollment=enrollment,
        log_prefix="Home Coming EMIs synced (paid enrollment / receipt flow)",
        log_extra_id=tx.get("stripe_session_id") or tx.get("id"),
    )


async def sync_home_coming_emis_after_online_enrollment_payment(session_id: str) -> None:
    """
    After Razorpay verify or Stripe enrollment completion, update ``clients.subscription.emis`` when
    the checkout was Home Coming so the portal schedule matches receipts (GET /student/home).
    """
    sid = (session_id or "").strip()
    if not sid:
        return
    tx = await db.payment_transactions.find_one({"stripe_session_id": sid}, {"_id": 0})
    if not tx:
        return
    txn_clean = {k: v for k, v in tx.items() if k != "_id"}
    await sync_home_coming_emis_for_paid_enrollment_tx(txn_clean)


@router.post("/admin/{proof_id}/approve")
async def approve_payment_proof(proof_id: str):
    """Admin: approve India payment proof and complete enrollment."""
    proof = await db.india_payment_proofs.find_one({"id": proof_id}, {"_id": 0})
    if not proof:
        raise HTTPException(status_code=404, detail="Payment proof not found")

    # Mark proof as approved
    now_approve = datetime.now(timezone.utc).isoformat()
    await db.india_payment_proofs.update_one(
        {"id": proof_id},
        {"$set": {"status": "approved", "approved_at": now_approve, "updated_at": now_approve}},
    )

    enrollment_id = proof.get("enrollment_id")

    program_title_for_match = (proof.get("program_title") or "").strip()
    matched_program = None
    if program_title_for_match:
        matched_program = await db.programs.find_one(
            {"title": {"$regex": program_title_for_match, "$options": "i"}}, {"_id": 0}
        )
        if not matched_program:
            matched_program = await db.programs.find_one(
                {"title": {"$regex": program_title_for_match.split("(")[0].strip(), "$options": "i"}}, {"_id": 0}
            )
    if not matched_program and program_title_for_match:
        matched_program = await db.sessions.find_one(
            {"title": {"$regex": program_title_for_match, "$options": "i"}}, {"_id": 0}
        )

    fallback_item_id = (proof.get("item_id") or "").strip() or (matched_program.get("id") if matched_program else "")
    fallback_item_type = (
        "session"
        if (matched_program and "session_mode" in matched_program and "category" not in matched_program)
        else "program"
    )
    title_for_synthetic = (
        program_title_for_match
        or (proof.get("selected_item") or "").strip()
        or (proof.get("program_type") or "").strip()
    )

    # If no real enrollment exists (manual submissions), create one
    if not enrollment_id or enrollment_id == "MANUAL":
        enrollment_id = f"DIH-{int(datetime.now(timezone.utc).timestamp()) % 100000}-{uuid.uuid4().hex[:3]}"
        new_enrollment = {
            "id": enrollment_id,
            "booker_name": proof.get("payer_name", ""),
            "booker_email": proof.get("booker_email", ""),
            "booker_country": "IN",
            "phone": proof.get("phone", ""),
            "item_type": fallback_item_type,
            "item_id": fallback_item_id,
            "item_title": title_for_synthetic,
            "participant_count": proof.get("participant_count", 1),
            "participants": proof.get("participants", [{"name": proof.get("payer_name", ""), "email": proof.get("booker_email", "")}]),
            "status": "completed",
            "step": 5,
            "payment_method": "manual_proof",
            "bank_name": proof.get("bank_name", ""),
            "is_india_alt": True,
            "paid_at": datetime.now(timezone.utc).isoformat(),
            "created_at": proof.get("created_at", datetime.now(timezone.utc).isoformat()),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        await db.enrollments.insert_one(new_enrollment)
        try:
            await ensure_client_from_enrollment_lead(new_enrollment)
        except Exception as ex:
            logger.warning("ensure_client_from_enrollment_lead after synthetic india enrollment: %s", ex)
        await db.india_payment_proofs.update_one({"id": proof_id}, {"$set": {"enrollment_id": enrollment_id}})

    if enrollment_id:
        full_enrollment = await db.enrollments.find_one({"id": enrollment_id}, {"_id": 0}) or {}

        resolved_item_id = (
            (full_enrollment.get("item_id") or "").strip()
            or (proof.get("item_id") or "").strip()
            or fallback_item_id
        )
        resolved_item_type = (full_enrollment.get("item_type") or "").strip().lower()
        if resolved_item_type not in ("program", "session"):
            resolved_item_type = fallback_item_type
        resolved_item_title = (
            (full_enrollment.get("item_title") or "").strip()
            or (proof.get("program_title") or "").strip()
            or (proof.get("selected_item") or "").strip()
            or title_for_synthetic
        )
        try:
            resolved_participant_count = int(full_enrollment.get("participant_count") or proof.get("participant_count") or 1)
        except (TypeError, ValueError):
            resolved_participant_count = int(proof.get("participant_count") or 1)
        resolved_participants = full_enrollment.get("participants") or proof.get("participants") or []

        booker_email_resolved = (
            (full_enrollment.get("booker_email") or "").strip()
            or (proof.get("booker_email") or "").strip()
            or (proof.get("payer_email") or "").strip()
        )
        payer_email_resolved = (
            (proof.get("payer_email") or "").strip()
            or (proof.get("booker_email") or "").strip()
            or booker_email_resolved
        )
        booker_name_resolved = (
            (full_enrollment.get("booker_name") or "").strip()
            or (proof.get("booker_name") or "").strip()
            or (proof.get("payer_name") or "").strip()
        )
        phone_resolved = (full_enrollment.get("phone") or "").strip() or (proof.get("payer_phone") or "").strip()

        be_norm = (booker_email_resolved or "").strip().lower()
        pe_norm = (payer_email_resolved or "").strip().lower()
        portal_user_doc = None
        if be_norm:
            portal_user_doc = await db.users.find_one({"email": be_norm}, {"id": 1, "client_id": 1})
        if not portal_user_doc and pe_norm and pe_norm != be_norm:
            portal_user_doc = await db.users.find_one({"email": pe_norm}, {"id": 1, "client_id": 1})

        # Same fields drive receipt email (_send_receipt_and_notifications) and student order history.
        fake_session_id = f"india_{uuid.uuid4().hex[:12]}"
        transaction = {
            "id": str(uuid.uuid4()),
            "enrollment_id": enrollment_id,
            "stripe_session_id": fake_session_id,
            "item_type": resolved_item_type,
            "item_id": resolved_item_id,
            "item_title": resolved_item_title,
            "amount": float(proof.get("amount", 0)),
            "currency": "inr",
            "payment_status": "paid",
            "payment_method": "manual_proof",
            "bank_name": proof.get("bank_name", ""),
            "booker_name": booker_name_resolved,
            "booker_email": be_norm or booker_email_resolved,
            "payer_email": pe_norm or be_norm or payer_email_resolved,
            "phone": phone_resolved,
            "participants": resolved_participants,
            "participant_count": resolved_participant_count,
            "is_india_alt": True,
            "india_proof_id": proof_id,
            "india_payment_method": (proof.get("payment_method") or "").strip().lower(),
            "invoice_number": "",
            "created_at": datetime.now(timezone.utc),
            "updated_at": datetime.now(timezone.utc),
        }
        if full_enrollment.get("tier_index") is not None:
            try:
                transaction["tier_index"] = int(full_enrollment["tier_index"])
            except (TypeError, ValueError):
                pass
        if portal_user_doc:
            transaction["portal_user_id"] = portal_user_doc.get("id")
            pcid = (portal_user_doc.get("client_id") or "").strip()
            if pcid:
                transaction["portal_client_id"] = pcid
        # Generate invoice number
        month_prefix = datetime.now(timezone.utc).strftime("%Y-%m")
        count = await db.payment_transactions.count_documents({"invoice_number": {"$regex": f"^{month_prefix}"}})
        transaction["invoice_number"] = f"{month_prefix}-{str(count + 1).zfill(3)}"
        await db.payment_transactions.insert_one(transaction)

        try:
            from routes.points_logic import run_post_payment_loyalty

            txn_clean = {k: v for k, v in transaction.items() if k != "_id"}
            await run_post_payment_loyalty(db, txn_clean)
        except Exception as e:
            logger.warning(f"India proof loyalty points: {e}")

        # Complete enrollment — keep booker contact in sync so receipt email + portal order history match the payer
        enrollment_complete = {
            "step": 5,
            "status": "completed",
            "payment_method": "manual_proof",
            "bank_name": proof.get("bank_name", ""),
            "stripe_session_id": fake_session_id,
            "is_india_alt": True,
            "paid_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        from routes.enrollment_checkout_prepare import snapshot_chosen_tier_from_program

        prog_for_snap = None
        if resolved_item_type == "program" and (resolved_item_id or "").strip():
            pid = (resolved_item_id or "").strip()
            prog_for_snap = await db.programs.find_one({"id": pid}, {"_id": 0, "duration_tiers": 1})
            if not prog_for_snap and pid.isdigit():
                prog_for_snap = await db.programs.find_one({"id": int(pid)}, {"_id": 0, "duration_tiers": 1})
        tix_snap = full_enrollment.get("tier_index")
        if tix_snap is None and proof.get("tier_index") is not None:
            try:
                tix_snap = int(proof["tier_index"])
            except (TypeError, ValueError):
                tix_snap = None
        snap = snapshot_chosen_tier_from_program(prog_for_snap, tix_snap)
        for snap_key, snap_val in snap.items():
            if snap_key in ("chosen_start_date", "chosen_end_date", "chosen_tier_label"):
                if _clean_str(full_enrollment.get(snap_key)):
                    continue
            enrollment_complete[snap_key] = snap_val
        if (booker_email_resolved or "").strip():
            enrollment_complete["booker_email"] = be_norm or (booker_email_resolved or "").strip().lower()
        if (booker_name_resolved or "").strip():
            enrollment_complete["booker_name"] = (booker_name_resolved or "").strip()
        await db.enrollments.update_one(
            {"id": enrollment_id},
            {"$set": enrollment_complete},
        )

        # Generate UIDs and send receipt email
        try:
            from routes.payments import generate_participant_uids, send_enrollment_receipt
            await generate_participant_uids(fake_session_id)
            # Send receipt directly (not via create_task to avoid silent failures)
            txn_clean = {k: v for k, v in transaction.items() if k != '_id'}
            await send_enrollment_receipt(txn_clean)
            logger.info(
                "Receipt sent for manual proof %s to %s",
                proof_id,
                (booker_email_resolved or proof.get("payer_email") or proof.get("booker_email") or ""),
            )
        except Exception as e:
            logger.warning(f"Error generating UIDs/emails for India payment: {e}")
            import traceback
            traceback.print_exc()

    return {"message": "Payment proof approved. Enrollment completed.", "status": "approved"}


@router.post("/admin/{proof_id}/reject")
async def reject_payment_proof(proof_id: str, reason: str = ""):
    """Admin: reject India payment proof."""
    proof = await db.india_payment_proofs.find_one({"id": proof_id})
    if not proof:
        raise HTTPException(status_code=404, detail="Payment proof not found")

    await db.india_payment_proofs.update_one(
        {"id": proof_id},
        {"$set": {"status": "rejected", "reject_reason": reason, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )

    enrollment_id = proof.get("enrollment_id")


async def _enrich_enrollment_row_with_payment(e: dict, by_e: Dict[str, List[dict]], stripe_key: str, *, poll_stripe: bool) -> None:
    """Attach payment txn and reconcile checkout status (DB + optional Stripe poll)."""
    eid = e.get("id")
    txns = list(by_e.get(eid) or [])
    e, txns, _meta = await reconcile_enrollment_checkout_from_db(
        db, e, txns, stripe_key=stripe_key, poll_stripe=poll_stripe,
    )
    if txns is not by_e.get(eid):
        by_e[eid] = txns
    txn = _pick_best_transaction_for_enrollment(e, txns)
    e["payment"] = txn
    e["status"] = effective_enrollment_status(e, txn)


@router.get("/admin/enrollments")
async def list_enrollments():
    """Admin: list all enrollments with payment details (all checkout paths use `enrollments`)."""
    from utils.payment_request_enrollment import backfill_payment_link_enrollments
    from utils.india_program_razorpay_plink import backfill_india_plink_checkout_orphans
    from utils.razorpay_india_reconcile import reconcile_india_landing_razorpay_checkouts
    from utils.enrollment_email_backfill import backfill_paid_enrollment_emails
    from utils.enrollment_cart_programs import (
        cart_pricing_lines_for_enrollment,
        collect_program_titles_from_enrollment,
        program_ids_for_title_lookup,
    )

    await backfill_payment_link_enrollments(db, limit=200)
    await reconcile_india_landing_razorpay_checkouts(db, limit=200)
    await backfill_india_plink_checkout_orphans(db, limit=200)
    await backfill_paid_enrollment_emails(db, limit=40)
    enrollments = await db.enrollments.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    prog_ids: List[str] = []
    for e in enrollments:
        for pid in program_ids_for_title_lookup(e):
            if pid not in prog_ids:
                prog_ids.append(pid)
    programs_by_id: Dict[str, dict] = {}
    if prog_ids:
        for p in await db.programs.find(
            {"id": {"$in": prog_ids[:800]}},
            {"_id": 0, "id": 1, "title": 1},
        ).to_list(len(prog_ids)):
            programs_by_id[p["id"]] = p
    eids = [e.get("id") for e in enrollments if e.get("id")]
    by_e = await _transactions_grouped_by_enrollment(eids)
    stripe_key = await get_stripe_api_key()
    stripe_polls = 0
    stripe_poll_cap = 100
    for e in enrollments:
        eid = e.get("id")
        st = _clean_str(e.get("status")).lower()
        needs_poll = (
            stripe_key
            and stripe_polls < stripe_poll_cap
            and st in INCOMPLETE_CHECKOUT_STATUSES
            and not any(transaction_is_paid(t) for t in (by_e.get(eid) or []))
        )
        if needs_poll:
            stripe_polls += 1
        await _enrich_enrollment_row_with_payment(e, by_e, stripe_key, poll_stripe=needs_poll)
        txn = e.get("payment")
        from utils.checkout_channel import checkout_channel_fields

        ch = checkout_channel_fields(e, txn)
        e["checkout_channel"] = ch["checkout_channel"]
        e["checkout_channel_label"] = ch["checkout_channel_label"]
        e["enrollment_origin"] = ch["enrollment_origin"]
        if txn and txn.get("invoice_number"):
            e["invoice_number"] = txn["invoice_number"]
        merged_pp = _merge_participants_for_report(e, txn)
        if merged_pp:
            e["participants"] = merged_pp
        cart_titles = collect_program_titles_from_enrollment(e, programs_by_id=programs_by_id)
        if cart_titles:
            e["cart_program_titles"] = cart_titles
        pricing_lines = await cart_pricing_lines_for_enrollment(
            db, e, txn, programs_by_id=programs_by_id, persist_recomputed=True
        )
        if pricing_lines:
            e["cart_pricing_lines"] = pricing_lines
        resolved_title = display_program_title_for_enrollment(
            e, merged_pp, None, programs_by_id=programs_by_id
        )
        if resolved_title:
            e["item_title"] = resolved_title
    return enrollments


@router.post("/admin/enrollments/reconcile-payment")
async def reconcile_enrollment_payment(request: Request):
    """
    Admin: force-sync one enrollment with Stripe / paid transaction.
    Body: { "enrollment_id": "..." } and/or { "invoice_number": "2026-06-089" }.
    """
    body = await request.json()
    enrollment_id = _clean_str(body.get("enrollment_id"))
    invoice_number = _clean_str(body.get("invoice_number"))
    razorpay_payment_id = _clean_str(body.get("razorpay_payment_id"))
    program_id = _clean_str(body.get("program_id"))

    if razorpay_payment_id:
        from key_manager import get_key
        from utils.india_program_razorpay_plink import fulfill_india_program_payment_link_payment

        key_id = (await get_key("razorpay_key_id") or "").strip()
        key_secret = (await get_key("razorpay_key_secret") or "").strip()
        if not key_id or not key_secret:
            raise HTTPException(status_code=503, detail="Razorpay is not configured.")
        await fulfill_india_program_payment_link_payment(
            db,
            key_id=key_id,
            key_secret=key_secret,
            payment_id=razorpay_payment_id,
            expected_program_id=program_id or None,
        )

    enrollment = None
    if enrollment_id:
        enrollment = await db.enrollments.find_one({"id": enrollment_id}, {"_id": 0})
    if not enrollment and invoice_number:
        txn = await db.payment_transactions.find_one({"invoice_number": invoice_number}, {"_id": 0})
        if txn and txn.get("enrollment_id"):
            enrollment = await db.enrollments.find_one({"id": txn["enrollment_id"]}, {"_id": 0})
    if not enrollment:
        raise HTTPException(status_code=404, detail="Enrollment not found")

    eid = enrollment.get("id")
    txns = await db.payment_transactions.find({"enrollment_id": eid}, {"_id": 0}).to_list(50)
    inv = invoice_number or _clean_str((txns[0] or {}).get("invoice_number") if txns else "")
    stripe_key = await get_stripe_api_key()
    from utils.razorpay_india_reconcile import reconcile_india_landing_razorpay_checkouts

    await reconcile_india_landing_razorpay_checkouts(db, limit=20)
    txns = await db.payment_transactions.find({"enrollment_id": eid}, {"_id": 0}).to_list(50)
    enrollment = await db.enrollments.find_one({"id": eid}, {"_id": 0}) or enrollment
    enrollment, txns, meta = await reconcile_enrollment_checkout_from_db(
        db,
        enrollment,
        txns,
        stripe_key=stripe_key,
        poll_stripe=bool(stripe_key),
        invoice_number=inv,
        thorough=True,
    )
    txn = _pick_best_transaction_for_enrollment(enrollment, txns)
    status = effective_enrollment_status(enrollment, txn)
    return {
        "ok": True,
        "enrollment_id": eid,
        "status": status,
        "payment_status": (txn or {}).get("payment_status"),
        "invoice_number": (txn or {}).get("invoice_number") or invoice_number,
        **meta,
    }


@router.get("/admin/enrollments/participant-rows")
async def participant_enrollment_rows(paid_completed_only: bool = False):
    """
    Flat report: one row per participant (never merged into one cell) with enrollment form fields
    including notify, relationship, city/state, attendance, referral, participant email, etc.
    Payment amount/currency is the checkout total (repeated on each row for multi-seat enrollments).
    """
    from utils.payment_request_enrollment import backfill_payment_link_enrollments
    from utils.india_program_razorpay_plink import backfill_india_plink_checkout_orphans
    from utils.razorpay_india_reconcile import reconcile_india_landing_razorpay_checkouts
    from utils.enrollment_email_backfill import backfill_paid_enrollment_emails

    await backfill_payment_link_enrollments(db, limit=200)
    await reconcile_india_landing_razorpay_checkouts(db, limit=200)
    await backfill_india_plink_checkout_orphans(db, limit=200)
    await backfill_paid_enrollment_emails(db, limit=40)
    enrollments = await db.enrollments.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    eids = [e.get("id") for e in enrollments if e.get("id")]
    by_e = await _transactions_grouped_by_enrollment(eids)
    stripe_key = await get_stripe_api_key()
    stripe_polls = 0
    stripe_poll_cap = 100
    for e in enrollments:
        eid = e.get("id")
        st = _clean_str(e.get("status")).lower()
        needs_poll = (
            stripe_key
            and stripe_polls < stripe_poll_cap
            and st in INCOMPLETE_CHECKOUT_STATUSES
            and not any(transaction_is_paid(t) for t in (by_e.get(eid) or []))
        )
        if needs_poll:
            stripe_polls += 1
        await _enrich_enrollment_row_with_payment(e, by_e, stripe_key, poll_stripe=needs_poll)
    extra_emi_ids, booker_email_client_map = await _booker_email_client_ids_for_emi_overlay(enrollments, by_e)
    base_portal_ids = _client_ids_for_emi_context(enrollments, by_e)
    portal_client_ids = list(dict.fromkeys(list(base_portal_ids) + list(extra_emi_ids)))
    prog_map, cohort_map, cohort_client_map, portal_clients_emi = await asyncio.gather(
        _programs_duration_tiers_by_item_id(enrollments, by_e),
        _portal_cohort_by_contact_emails(enrollments, by_e),
        _portal_cohort_by_client_ids(portal_client_ids),
        _load_portal_clients_emi_context_map(portal_client_ids),
    )
    from utils.enrollment_cart_programs import cart_pricing_lines_for_enrollment

    for e in enrollments:
        merged_pp = _merge_participants_for_report(e, e.get("payment"))
        if merged_pp:
            e["participants"] = merged_pp
        await cart_pricing_lines_for_enrollment(
            db, e, e.get("payment"), programs_by_id=prog_map, persist_recomputed=True
        )
    return build_participant_report_rows(
        enrollments,
        by_e,
        paid_completed_only=paid_completed_only,
        programs_by_id=prog_map,
        portal_cohort_by_email=cohort_map,
        portal_cohort_by_client_id=cohort_client_map,
        portal_clients_by_id=portal_clients_emi,
        booker_email_to_client_id=booker_email_client_map or None,
    )


def _participant_report_rows_to_xlsx_bytes(rows: List[dict], *, sheet_title: str = "Participants") -> bytes:
    """Serialize participant report dict rows to an .xlsx workbook (one sheet)."""
    import io

    try:
        import openpyxl
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    except ImportError:
        raise RuntimeError("openpyxl not installed")

    headers = [
        "Invoice #",
        "Enrollment ID",
        "Program",
        "Home Coming year",
        "Type",
        "Portal cohort (client)",
        "Program catalog id",
        "Catalog program title",
        "Tier index",
        "Tier label",
        "Chosen start",
        "Chosen end",
        "3-month tier",
        "Enrollment status",
        "Checkout channel",
        "Booker name",
        "Booker email",
        "Booker phone",
        "Booker country",
        "Participant #",
        "Of total",
        "Participant name",
        "Relationship",
        "Age",
        "Gender",
        "Country",
        "City",
        "State",
        "Attendance mode",
        "Notify enrollment",
        "Participant email",
        "Phone",
        "WhatsApp",
        "First time",
        "Referral source",
        "Referred by name",
        "Referred by email",
        "Participant program ID",
        "Participant program title",
        "Participant UID",
        "Payment amount",
        "Currency",
        "Payment status",
        "Paid when",
        "Created",
    ]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = (sheet_title or "Participants")[:31]

    header_font = Font(bold=True, color="FFFFFF", size=11)
    header_fill = PatternFill(start_color="4A148C", end_color="4A148C", fill_type="solid")
    thin_border = Border(
        left=Side(style="thin"),
        right=Side(style="thin"),
        top=Side(style="thin"),
        bottom=Side(style="thin"),
    )

    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", wrap_text=True)
        cell.border = thin_border

    last_col = openpyxl.utils.get_column_letter(len(headers))
    ws.auto_filter.ref = f"A1:{last_col}1"
    ws.freeze_panes = "A2"

    for r in rows:
        created = _clean_str(r.get("created_at"))
        paid_when = _clean_str(r.get("paid_at"))
        for ts_key in ("created", "paid_when"):
            val = created if ts_key == "created" else paid_when
            if val:
                try:
                    from datetime import datetime as dt

                    d = dt.fromisoformat(val.replace("Z", "+00:00"))
                    formatted = d.strftime("%Y-%m-%d %H:%M")
                    if ts_key == "created":
                        created = formatted
                    else:
                        paid_when = formatted
                except Exception:
                    pass
        ws.append(
            [
                _clean_str(r.get("invoice_number")),
                _clean_str(r.get("enrollment_id")),
                _clean_str(r.get("program")),
                _clean_str(r.get("home_coming_year")),
                _clean_str(r.get("item_type")),
                _clean_str(r.get("portal_cohort")),
                _clean_str(r.get("program_catalog_id")),
                _clean_str(r.get("catalog_program_title")),
                r.get("tier_index") if r.get("tier_index") is not None else "",
                _clean_str(r.get("tier_label")),
                _clean_str(r.get("chosen_start_date")),
                _clean_str(r.get("chosen_end_date")),
                "yes" if r.get("is_three_month_tier") else "no",
                _clean_str(r.get("enrollment_status")),
                _clean_str(r.get("checkout_channel_label") or r.get("enrollment_origin")),
                _clean_str(r.get("booker_name")),
                _clean_str(r.get("booker_email")),
                _clean_str(r.get("booker_phone")),
                _clean_str(r.get("booker_country")),
                r.get("participant_index", "") or "",
                r.get("participant_total", "") or "",
                _clean_str(r.get("participant_name")),
                _clean_str(r.get("relationship")),
                _clean_str(r.get("age")),
                _clean_str(r.get("gender")),
                _clean_str(r.get("country")),
                _clean_str(r.get("city")),
                _clean_str(r.get("state")),
                _clean_str(r.get("attendance_mode")),
                _clean_str(r.get("notify_enrollment")),
                _clean_str(r.get("participant_email")),
                _clean_str(r.get("phone")),
                _clean_str(r.get("whatsapp")),
                _clean_str(r.get("is_first_time")),
                _clean_str(r.get("referral_source")),
                _clean_str(r.get("referred_by_name")),
                _clean_str(r.get("referred_by_email")),
                _clean_str(r.get("participant_program_id")),
                _clean_str(r.get("participant_program_title")),
                _clean_str(r.get("participant_uid")),
                r.get("payment_amount", 0) or 0,
                _clean_str(r.get("payment_currency")),
                _clean_str(r.get("payment_status")),
                paid_when,
                created,
            ]
        )

    for col in ws.columns:
        max_len = min(max(len(str(cell.value or "")) for cell in col) + 2, 45)
        ws.column_dimensions[col[0].column_letter].width = max_len

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)
    return output.getvalue()


async def build_participant_report_xlsx_bytes(paid_completed_only: bool = False) -> bytes:
    """Build participant-level enrollment Excel as raw bytes (HTTP download or email attachment)."""
    enrollments = await db.enrollments.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    eids = [e.get("id") for e in enrollments if e.get("id")]
    by_e = await _transactions_grouped_by_enrollment(eids)
    extra_emi_ids, booker_email_client_map = await _booker_email_client_ids_for_emi_overlay(enrollments, by_e)
    base_portal_ids = _client_ids_for_emi_context(enrollments, by_e)
    portal_client_ids = list(dict.fromkeys(list(base_portal_ids) + list(extra_emi_ids)))
    prog_map, cohort_map, cohort_client_map, portal_clients_emi = await asyncio.gather(
        _programs_duration_tiers_by_item_id(enrollments, by_e),
        _portal_cohort_by_contact_emails(enrollments, by_e),
        _portal_cohort_by_client_ids(portal_client_ids),
        _load_portal_clients_emi_context_map(portal_client_ids),
    )
    rows = build_participant_report_rows(
        enrollments,
        by_e,
        paid_completed_only=paid_completed_only,
        programs_by_id=prog_map,
        portal_cohort_by_email=cohort_map,
        portal_cohort_by_client_id=cohort_client_map,
        portal_clients_by_id=portal_clients_emi,
        booker_email_to_client_id=booker_email_client_map or None,
    )
    return _participant_report_rows_to_xlsx_bytes(rows, sheet_title="Participants")


async def build_program_batch_xlsx_bytes(
    paid_completed_only: bool = False,
    program_titles: Optional[List[str]] = None,
    origin_key: Optional[str] = None,
    search: Optional[str] = None,
) -> bytes:
    """Same rows as the participant report, filtered like the Program batch admin view when params are set."""
    enrollments = await db.enrollments.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    eids = [e.get("id") for e in enrollments if e.get("id")]
    by_e = await _transactions_grouped_by_enrollment(eids)
    extra_emi_ids, booker_email_client_map = await _booker_email_client_ids_for_emi_overlay(enrollments, by_e)
    base_portal_ids = _client_ids_for_emi_context(enrollments, by_e)
    portal_client_ids = list(dict.fromkeys(list(base_portal_ids) + list(extra_emi_ids)))
    prog_map, cohort_map, cohort_client_map, portal_clients_emi = await asyncio.gather(
        _programs_duration_tiers_by_item_id(enrollments, by_e),
        _portal_cohort_by_contact_emails(enrollments, by_e),
        _portal_cohort_by_client_ids(portal_client_ids),
        _load_portal_clients_emi_context_map(portal_client_ids),
    )
    rows = build_participant_report_rows(
        enrollments,
        by_e,
        paid_completed_only=paid_completed_only,
        programs_by_id=prog_map,
        portal_cohort_by_email=cohort_map,
        portal_cohort_by_client_id=cohort_client_map,
        portal_clients_by_id=portal_clients_emi,
        booker_email_to_client_id=booker_email_client_map or None,
    )
    if program_titles:
        want = {_clean_str(t) for t in program_titles if _clean_str(t)}
        if want:
            rows = [
                r
                for r in rows
                if _clean_str(r.get("program")) in want
                or _program_title_without_batch_suffix(r.get("program")) in want
            ]
    ok_origin = (_clean_str(origin_key) or "").lower()
    if ok_origin and ok_origin != "all":
        if ok_origin == "website":
            rows = [r for r in rows if (_clean_str(r.get("checkout_channel")).lower() or "stripe") == "stripe"]
        elif ok_origin in ("stripe", "india_page", "india_qr", "dashboard", "payment_link"):
            rows = [r for r in rows if (_clean_str(r.get("checkout_channel")).lower() or "") == ok_origin]
        else:
            rows = [r for r in rows if (_clean_str(r.get("enrollment_origin")).lower() or "website") == ok_origin]
    q = (_clean_str(search) or "").strip().lower()
    if q:

        def _row_matches_search(r: dict) -> bool:
            pool = [
                r.get("participant_name"),
                r.get("participant_email"),
                r.get("invoice_number"),
                r.get("enrollment_id"),
                r.get("portal_cohort"),
                r.get("chosen_start_date"),
                r.get("chosen_end_date"),
                r.get("tier_label"),
                r.get("home_coming_year"),
            ]
            return any((str(f).lower().find(q) >= 0 for f in pool if f is not None and str(f).strip() != ""))

        rows = [r for r in rows if _row_matches_search(r)]
    return _participant_report_rows_to_xlsx_bytes(rows, sheet_title="Program batch")


@router.get("/admin/enrollments/clean-export")
async def export_participant_enrollments_excel(paid_completed_only: bool = False):
    """Excel: one row per participant — clean columns for ops."""
    import io

    try:
        data = await build_participant_report_xlsx_bytes(paid_completed_only=paid_completed_only)
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))

    from fastapi.responses import StreamingResponse

    suffix = "paid_only" if paid_completed_only else "all"
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename=enrollments_by_participant_{suffix}.xlsx"
        },
    )


@router.get("/admin/enrollments/program-batch-export")
async def export_program_batch_enrollments_excel(
    paid_completed_only: bool = False,
    programs: str = Query("", description="Program display titles, |||-separated; empty = all programs"),
    origin: str = Query("", description="dashboard | website | empty for all"),
    search: str = Query("", description="Substring filter across participant / invoice / tier fields"),
):
    """Excel export for the Program batch view (same columns as participant clean export, with UI filters)."""
    import io

    titles = [t.strip() for t in (programs or "").split("|||") if t.strip()]
    try:
        data = await build_program_batch_xlsx_bytes(
            paid_completed_only=paid_completed_only,
            program_titles=titles or None,
            origin_key=origin or None,
            search=search or None,
        )
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e))

    from fastapi.responses import StreamingResponse

    suffix = "paid_only" if paid_completed_only else "all"
    return StreamingResponse(
        io.BytesIO(data),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f"attachment; filename=program_batch_{suffix}.xlsx"
        },
    )


@router.get("/admin/enrollments/export")
async def export_enrollments_excel():
    """Admin: export all enrollments as Excel — wide format, one row per enrollment, database-ready."""
    import io
    try:
        import openpyxl
        from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    except ImportError:
        raise HTTPException(status_code=500, detail="openpyxl not installed")

    def clean(val):
        """Convert any value to a clean string. None/null → empty string."""
        if val is None:
            return ""
        s = str(val)
        if s in ("None", "null"):
            return ""
        return s

    enrollments = await db.enrollments.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    eids = [e.get("id") for e in enrollments if e.get("id")]
    by_e = await _transactions_grouped_by_enrollment(eids)

    # Determine max participant count across all enrollments
    max_participants = 0
    for e in enrollments:
        count = len(e.get("participants") or [])
        if count > max_participants:
            max_participants = count
    max_participants = max(max_participants, 1)

    # Payment data (prefer paid txn when multiple exist)
    for e in enrollments:
        txn = _pick_best_transaction_for_enrollment(e, by_e.get(e.get("id")) or [])
        if txn:
            e["invoice_number"] = txn.get("invoice_number", "")
            e["payment_amount"] = txn.get("amount", 0)
            e["payment_currency"] = txn.get("currency", "")
            e["payment_status_txn"] = txn.get("payment_status", "")
            e["payment_method"] = txn.get("payment_method", "") or e.get("payment_method", "")
            e["bank_name"] = txn.get("bank_name", "") or e.get("bank_name", "")
            e["stripe_session_id"] = txn.get("stripe_session_id", "")

    # Build headers: base columns + per-participant columns
    base_headers = [
        "Invoice #", "Receipt ID", "Status", "Program", "Program Type", "Origin",
        "Booker Name", "Booker Email", "Booker Country", "Booker Phone",
        "Participant Count", "Payment Amount", "Payment Currency", "Payment Method",
        "Bank Account", "Payment Status", "Admin Notes", "Promo Code",
        "VPN Detected", "Enrollment Date",
    ]

    participant_fields = [
        "Name", "Relationship", "Age", "Gender", "Country", "City", "State",
        "Attendance Mode", "Notify", "Is First Time", "Referral Source", "Referred By",
        "Referred By Email", "Email", "Phone", "WhatsApp", "UID",
    ]

    headers = list(base_headers)
    for i in range(1, max_participants + 1):
        for field in participant_fields:
            headers.append(f"Participant {i} {field}")

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Enrollments"

    # Style header
    header_font = Font(bold=True, color="FFFFFF", size=11)
    header_fill = PatternFill(start_color="4A148C", end_color="4A148C", fill_type="solid")
    thin_border = Border(
        left=Side(style='thin'), right=Side(style='thin'),
        top=Side(style='thin'), bottom=Side(style='thin')
    )

    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.font = header_font
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal='center', wrap_text=True)
        cell.border = thin_border

    # Build column letter ref for auto_filter
    last_col = openpyxl.utils.get_column_letter(len(headers))
    ws.auto_filter.ref = f"A1:{last_col}1"
    ws.freeze_panes = "A2"

    for e in enrollments:
        # Format created_at
        created_at = clean(e.get("created_at"))
        if created_at:
            try:
                from datetime import datetime as dt
                d = dt.fromisoformat(created_at.replace("Z", "+00:00")) if isinstance(created_at, str) else created_at
                created_at = d.strftime("%Y-%m-%d %H:%M")
            except Exception:
                pass

        # Base row data
        row = [
            clean(e.get("invoice_number")),
            clean(e.get("id")),
            clean(e.get("status")),
            clean(e.get("item_title")),
            clean(e.get("item_type")),
            _enrollment_origin(e),
            clean(e.get("booker_name")),
            clean(e.get("booker_email")),
            clean(e.get("booker_country")),
            clean(e.get("phone")),
            str(e.get("participant_count", 0) or 0),
            str(e.get("payment_amount", 0) or 0),
            clean(e.get("payment_currency")),
            clean(e.get("payment_method")),
            clean(e.get("bank_name")),
            clean(e.get("payment_status_txn") or e.get("status")),
            clean(e.get("admin_notes")),
            clean(e.get("promo_code")),
            "Yes" if e.get("vpn_detected") else "No",
            created_at,
        ]

        # Append participant columns (wide format)
        participants = e.get("participants") or []
        for i in range(max_participants):
            if i < len(participants):
                p = participants[i]
                p_phone = clean(p.get("phone"))
                p_wa = clean(p.get("whatsapp"))
                notify_yes = _notify_yes_from_participant(p)
                row.extend([
                    clean(p.get("name")),
                    clean(p.get("relationship")),
                    clean(p.get("age")),
                    clean(p.get("gender")),
                    clean(p.get("country")),
                    clean(p.get("city")),
                    clean(p.get("state")),
                    clean(p.get("attendance_mode")),
                    "Yes" if notify_yes else "No",
                    "Yes" if p.get("is_first_time") else "No",
                    clean(p.get("referral_source")),
                    clean(p.get("referred_by_name")),
                    clean(p.get("referred_by_email")),
                    clean(p.get("email")),
                    p_phone,
                    p_wa,
                    clean(p.get("uid")),
                ])
            else:
                # Empty columns for missing participants
                row.extend([""] * len(participant_fields))

        ws.append(row)

    # Auto-size columns
    for col in ws.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max_len + 3, 40)

    output = io.BytesIO()
    wb.save(output)
    output.seek(0)

    from fastapi.responses import StreamingResponse
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=enrollments.xlsx"}
    )


@router.get("/client-tax/{enrollment_id}")
async def get_client_tax_for_enrollment(enrollment_id: str):
    """Return per-client India tax settings for a given enrollment.

    Used by IndiaPaymentPage to apply the correct tax at checkout.
    Falls back to nulls when no tax is configured for the client.
    """
    enrollment = await db.enrollments.find_one(
        {"id": enrollment_id},
        {"_id": 0, "booker_email": 1, "client_id": 1, "participants": 1, "item_type": 1, "item_id": 1},
    )
    if not enrollment:
        return {"india_tax_enabled": False}

    # Look up client by email or client_id
    client_doc = None
    booker_email = (enrollment.get("booker_email") or "").strip().lower()
    client_id = (enrollment.get("client_id") or "").strip()

    _proj = {
        "_id": 0,
        "india_payment_method": 1,
        "india_discount_percent": 1,
        "india_discount_member_bands": 1,
        "home_coming_india_discount_percent": 1,
        "home_coming_india_discount_member_bands": 1,
        "sacred_home_extra_discount_kind": 1,
        "sacred_home_extra_discount_value": 1,
        "sacred_home_extra_discount_per": 1,
        "india_tax_enabled": 1,
        "india_tax_percent": 1,
        "india_tax_label": 1,
        "india_tax_visible_on_dashboard": 1,
    }
    if client_id:
        client_doc = await db.clients.find_one({"id": client_id}, _proj)
    if not client_doc and booker_email:
        client_doc = await db.clients.find_one({"email": booker_email}, _proj)

    if not client_doc:
        return {"india_tax_enabled": False}

    participants = enrollment.get("participants") or []
    participant_count = len(participants) if isinstance(participants, list) else 0
    if participant_count < 1:
        participant_count = 1

    settings_pin = await db.site_settings.find_one(
        {"id": "site_settings"},
        {"_id": 0, "dashboard_sacred_home_annual_program_id": 1},
    )
    pin_hc = str((settings_pin or {}).get("dashboard_sacred_home_annual_program_id") or "").strip()
    chk_ids: List[str] = []
    if enrollment.get("item_type") == "program" and enrollment.get("item_id"):
        chk_ids = [str(enrollment.get("item_id")).strip()]

    from utils.home_coming_discount_scope import filter_client_pricing_for_home_coming_checkout
    from utils.home_coming_discount_scope import home_coming_catalog_checkout_from_context
    from utils.home_coming_crm_fields import client_pricing_row_for_india_checkout

    cp_row = client_pricing_row_for_india_checkout(client_doc) or {}
    cp_filtered = filter_client_pricing_for_home_coming_checkout(
        cp_row,
        pin_program_id=pin_hc,
        checkout_program_ids=chk_ids,
        home_coming_catalog_checkout=home_coming_catalog_checkout_from_context(enrollment),
    )

    return {
        "india_payment_method": client_doc.get("india_payment_method") or None,
        "india_discount_percent": (cp_filtered or {}).get("india_discount_percent"),
        "india_discount_member_bands": (cp_filtered or {}).get("india_discount_member_bands"),
        "participant_count": participant_count,
        "india_tax_enabled": bool(client_doc.get("india_tax_enabled")),
        "india_tax_percent": client_doc.get("india_tax_percent", 18.0),
        "india_tax_label": client_doc.get("india_tax_label", "GST"),
        "india_tax_visible_on_dashboard": client_doc.get("india_tax_visible_on_dashboard", True),
    }
