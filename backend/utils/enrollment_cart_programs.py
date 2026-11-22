"""Resolve all program titles for multi-program cart / portal checkouts."""
from __future__ import annotations

from typing import Dict, List, Optional, Sequence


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


async def hydrate_cart_items_titles(db, cart_items: list) -> list:
    """Attach program_title on each cart line for reporting (mutates copies)."""
    out: list = []
    for ci in cart_items or []:
        if not isinstance(ci, dict):
            continue
        row = dict(ci)
        pid = str(row.get("program_id") or row.get("item_id") or "").strip()
        if pid and not (row.get("program_title") or row.get("item_title")):
            prog = await db.programs.find_one({"id": pid}, {"_id": 0, "title": 1})
            if prog:
                row["program_title"] = (prog.get("title") or "").strip()
        out.append(row)
    return out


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