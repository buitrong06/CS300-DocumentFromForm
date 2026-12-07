from __future__ import annotations

import json
import sys
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateSchema, DropSchema

import app.core.model_registry  # noqa: F401
from app.core.config import get_settings
from app.core.db import Base
from app.core.models import User

E2E_SCHEMA = "auth_e2e"


def build_schema_database_url(base_url: str, schema: str = E2E_SCHEMA) -> str:
    parts = urlsplit(base_url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["options"] = f"-csearch_path={schema}"
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(
            "Usage: python tests/e2e_db_ctl.py "
            "<init|drop|url|seed-conflict|deactivate|get-user> [email]"
        )
        return 1

    cmd = argv[1]
    base_url = get_settings().database_url
    scoped_url = build_schema_database_url(base_url)

    if cmd == "url":
        print(scoped_url)
        return 0

    if cmd == "init":
        admin_engine = create_engine(base_url)
        try:
            with admin_engine.begin() as conn:
                conn.execute(DropSchema(E2E_SCHEMA, cascade=True, if_exists=True))
                conn.execute(CreateSchema(E2E_SCHEMA))
        finally:
            admin_engine.dispose()

        scoped_engine = create_engine(scoped_url)
        try:
            with scoped_engine.begin() as conn:
                Base.metadata.create_all(conn)
        finally:
            scoped_engine.dispose()
        return 0

    if cmd == "drop":
        admin_engine = create_engine(base_url)
        try:
            with admin_engine.begin() as conn:
                conn.execute(DropSchema(E2E_SCHEMA, cascade=True, if_exists=True))
        finally:
            admin_engine.dispose()
        return 0

    if len(argv) < 3:
        print(f"Command '{cmd}' requires an email argument.")
        return 1

    email = argv[2].strip()
    scoped_engine = create_engine(scoped_url)
    try:
        with Session(scoped_engine) as db, db.begin():
            if cmd == "seed-conflict":
                existing = db.scalar(select(User).where(User.email == email))
                if existing is None:
                    db.add(
                        User(
                            firebase_uid="legacy-seeded-uid-999",
                            email=email,
                            display_name="Legacy Conflict Owner",
                            is_active=True,
                        )
                    )
                return 0

            if cmd == "deactivate":
                user = db.scalar(select(User).where(User.email == email))
                if user is None:
                    print(f"User not found: {email}", file=sys.stderr)
                    return 2
                user.is_active = False
                return 0

            if cmd == "get-user":
                user = db.scalar(select(User).where(User.email == email))
                if user is None:
                    print("null")
                else:
                    print(
                        json.dumps(
                            {
                                "id": user.id,
                                "firebase_uid": user.firebase_uid,
                                "email": user.email,
                                "display_name": user.display_name,
                                "is_active": user.is_active,
                            }
                        )
                    )
                return 0
    finally:
        scoped_engine.dispose()

    print(f"Unknown command: {cmd}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
