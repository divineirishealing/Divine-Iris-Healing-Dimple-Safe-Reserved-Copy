"""Site admin console password (Mongo site_settings.admin_password)."""
from __future__ import annotations

import os
from typing import Optional

DEFAULT_ADMIN_PASSWORD = "divineadmin2024"


def resolve_stored_admin_password(settings: Optional[dict]) -> str:
    """Password used for POST /admin/clients/login (plaintext in Mongo)."""
    override = (os.environ.get("ADMIN_PASSWORD_OVERRIDE") or "").strip()
    if override:
        return override
    raw = (settings or {}).get("admin_password")
    if raw is None:
        return DEFAULT_ADMIN_PASSWORD
    text = str(raw).strip()
    if not text:
        return DEFAULT_ADMIN_PASSWORD
    return text