#!/usr/bin/env python3
"""Create or update the Diabetes & Blood Pressure Wellness program in MongoDB.

Usage (from repo root, with .env configured):

    python backend/scripts/seed_diabetes_bp_wellness_program.py
"""
from __future__ import annotations

import asyncio
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(SCRIPTS_DIR))

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient

from data.diabetes_bp_wellness_program import (  # noqa: E402
    DIABETES_BP_WELLNESS_PROGRAM,
    DIABETES_BP_WELLNESS_PROGRAM_ID,
)

load_dotenv(ROOT / "backend" / ".env")
load_dotenv(ROOT / ".env")


async def main() -> None:
    mongo_url = os.environ["MONGO_URL"]
    db_name = os.environ["DB_NAME"]
    client = AsyncIOMotorClient(mongo_url)
    db = client[db_name]

    payload = dict(DIABETES_BP_WELLNESS_PROGRAM)
    now = datetime.now(timezone.utc).isoformat()
    existing = await db.programs.find_one({"id": DIABETES_BP_WELLNESS_PROGRAM_ID}, {"_id": 0, "id": 1, "title": 1})

    pricing_keys = (
        "price_inr",
        "price_usd",
        "price_aed",
        "price_eur",
        "price_gbp",
        "offer_price_inr",
        "offer_price_usd",
        "offer_price_aed",
        "duration",
        "start_date",
        "end_date",
        "timing",
        "time_zone",
        "duration_tiers",
        "order",
    )
    if existing:
        patch = {k: payload[k] for k in payload if k not in ("id",) and k not in pricing_keys}
        patch["updated_at"] = now
        await db.programs.update_one({"id": DIABETES_BP_WELLNESS_PROGRAM_ID}, {"$set": patch})
        print(f"Updated program {DIABETES_BP_WELLNESS_PROGRAM_ID!r} ({payload['title']})")
    else:
        doc = {
            **payload,
            "price_inr": 0.0,
            "price_usd": 0.0,
            "price_aed": 0.0,
            "price_eur": 0.0,
            "price_gbp": 0.0,
            "duration": "",
            "duration_tiers": [],
            "order": 0,
            "created_at": now,
        }
        await db.programs.insert_one(doc)
        print(f"Created program {DIABETES_BP_WELLNESS_PROGRAM_ID!r} ({payload['title']})")

    print("Set pricing, dates, and tiers in Admin → Programs before publishing enrollment.")


if __name__ == "__main__":
    asyncio.run(main())