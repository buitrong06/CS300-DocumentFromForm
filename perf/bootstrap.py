"""Prepare a throwaway schema + API instance for the PA05 concurrency load tests.

The PA05 workbook has four concurrency test cases (UC-A06 TC06, UC-A09 TC06,
UC-B04 TC06, UC-B07 TC06).  Each needs many independent users with their own
Draft / Assignment / Task so requests never contend on shared rows except
where the product itself serializes them.  This script:

1. Creates a schema-scoped copy of the dev database (``perf_<label>``), runs the
   baseline seed (built-in ND30 preset + the four dev users), then creates
   ``N`` synthetic users (``perf-user-001`` ... ``perf-user-N``) and their
   workspaces/template/tasks so each one owns an independent Draft/Assignment.
2. Starts a dedicated uvicorn instance bound to that schema on ``--port`` so the
   running load test never touches the normal development database.
3. Writes a manifest (``perf/perf_manifest.json``) with the user UIDs, draft IDs,
   assignment IDs and task IDs the Locust users will use.

Usage (from the repo root)::

    apps/api/.venv/bin/python perf/bootstrap.py --users 50 --port 8099 --label high

Stop and clean up::

    apps/api/.venv/bin/python perf/bootstrap.py --cleanup --label high
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

REPO_ROOT = Path(__file__).resolve().parents[1]
API_DIR = REPO_ROOT / "apps" / "api"
DEFAULT_MANIFEST = REPO_ROOT / "perf" / "perf_manifest.json"
DEFAULT_PID_FILE = REPO_ROOT / "perf" / ".api.pid"
DEFAULT_STORAGE = REPO_ROOT / ".perf-storage"

# Make the API package importable even when the script runs from the repo root.
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))


def scoped_url(base_url: str, schema: str) -> str:
    """Return ``base_url`` with ``search_path`` pinned to ``schema``."""

    parts = urlsplit(base_url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query["options"] = f"-csearch_path={schema}"
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _wait_for_health(base: str, timeout: float = 30.0) -> None:
    deadline = time.monotonic() + timeout
    last: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base}/api/health", timeout=2) as response:
                if response.status == 200:
                    return
        except Exception as exc:  # noqa: BLE001 - retry until deadline
            last = exc
        time.sleep(0.4)
    raise RuntimeError(f"API at {base} did not become healthy: {last!r}")


def _create_schema(schema: str, base_url: str) -> None:
    from sqlalchemy import create_engine, text

    engine = create_engine(base_url)
    with engine.begin() as connection:
        connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine.dispose()


def _create_tables(url: str) -> None:
    from sqlalchemy import create_engine

    from app.core import models as _models  # noqa: F401 - registers every table
    from app.core.db import Base

    engine = create_engine(url)
    with engine.begin() as connection:
        Base.metadata.create_all(connection)
    engine.dispose()


def _seed_baseline(url: str) -> None:
    """Run the baseline seed against the perf schema (``python -m app.core.seed``)."""

    env = dict(os.environ, DATABASE_URL=url, APP_ENV="test", AUTH_DEV_BYPASS="true")
    subprocess.run([sys.executable, "-m", "app.core.seed"], cwd=API_DIR, env=env, check=True)


def default_render_service_url() -> str:
    """Use the deployed Gotenberg renderer when reachable, like the real setup (DEC-022).

    The PA05 export SLA is measured against the service deployment; the local
    LibreOffice fallback is ~8-15 s per conversion and would fail the 5 s
    1-page budget purely on the test rig.  Set ``PERF_RENDER_SERVICE_URL`` to
    override (use ``none`` to force local LibreOffice).
    """

    override = os.environ.get("PERF_RENDER_SERVICE_URL")
    if override is not None:
        return "" if override.lower() == "none" else override
    for candidate in ("http://127.0.0.1:3100",):
        try:
            with urllib.request.urlopen(f"{candidate}/health", timeout=1) as response:
                if response.status == 200:
                    return candidate
        except Exception:  # noqa: BLE001 - fall back to local LibreOffice
            continue
    return ""


def _start_api(url: str, port: int, storage_dir: Path) -> subprocess.Popen[bytes]:
    env = dict(
        os.environ,
        DATABASE_URL=url,
        APP_ENV="test",
        AUTH_DEV_BYPASS="true",
        STORAGE_LOCAL_DIR=str(storage_dir),
        RENDER_SERVICE_URL=default_render_service_url(),
        RENDER_TIMEOUT_SECONDS=os.environ.get("PERF_RENDER_TIMEOUT_SECONDS", "60"),
        RENDER_WORK_DIR=str(REPO_ROOT / ".perf-storage" / "render"),
    )
    log_path = REPO_ROOT / "perf" / ".api.log"
    log_file = log_path.open("ab")
    return subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=API_DIR,
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
        start_new_session=True,  # detach so the API survives the bootstrap shell
    )


def _http(
    method: str,
    url: str,
    auth: dict[str, str],
    payload: dict[str, object] | None = None,
) -> tuple[int, object]:
    """Small stdlib HTTP helper so bootstrap needs no third-party client."""

    data = None
    headers = dict(auth)
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            body = response.read()
            return response.status, (json.loads(body) if body else None)
    except urllib.error.HTTPError as exc:
        body = exc.read()
        try:
            return exc.code, json.loads(body)
        except ValueError:
            return exc.code, body.decode("utf-8", "replace")


def _headers(uid: str) -> dict[str, str]:
    return {"Authorization": f"Bearer dev:{uid}"}


def seed_perf_users(url: str, count: int, workspace_name: str) -> dict[str, object]:
    """Create ``count`` synthetic users and one shared workspace, all with membership."""

    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import Session, sessionmaker

    from app.core.models import User, Workspace, WorkspaceMember

    engine = create_engine(url)
    session_factory = sessionmaker(engine, autoflush=False, expire_on_commit=False)
    uids = [f"perf-user-{index:03d}" for index in range(1, count + 1)]

    with session_factory.begin() as db:
        existing = set(
            db.scalars(select(User.firebase_uid).where(User.firebase_uid.in_(uids)))
        )
        for index, uid in enumerate(uids, start=1):
            if uid in existing:
                continue
            db.add(
                User(
                    firebase_uid=uid,
                    email=f"{uid}@example.com",
                    display_name=f"Perf User {index}",
                    is_active=True,
                )
            )
        db.flush()
        user_ids = {
            uid: user_id
            for uid, user_id in db.execute(
                select(User.firebase_uid, User.id).where(User.firebase_uid.in_(uids))
            )
        }
        admin = db.scalar(select(User).where(User.firebase_uid == "dev-user-001"))
        assert admin is not None
        workspace = db.scalar(select(Workspace).where(Workspace.name == workspace_name))
        if workspace is None:
            workspace = Workspace(
                slug=f"perf-workspace-{uuid.uuid4().hex[:8]}",
                name=workspace_name,
                created_by=admin.id,
            )
            db.add(workspace)
            db.flush()
        existing_members = set(
            db.scalars(
                select(WorkspaceMember.user_id).where(
                    WorkspaceMember.workspace_id == workspace.id
                )
            )
        )
        # dev-user-001 is the Assigner: it must hold can_assign in the perf workspace.
        if admin.id not in existing_members:
            db.add(
                WorkspaceMember(
                    workspace_id=workspace.id,
                    user_id=admin.id,
                    role="admin",
                    can_assign=True,
                )
            )
        for user_id in user_ids.values():
            if user_id in existing_members:
                continue
            db.add(
                WorkspaceMember(
                    workspace_id=workspace.id,
                    user_id=user_id,
                    role="member",
                    can_assign=False,
                )
            )
        workspace_id = workspace.id
    engine.dispose()
    return {"uids": uids, "user_ids": user_ids, "workspace_id": workspace_id}


def publish_template(base: str) -> int:
    """Create a published Template owned by dev-user-001 from the built-in ND30 preset."""

    admin = _headers("dev-user-001")
    status, presets = _http("GET", f"{base}/api/presets", admin)
    if status != 200 or not isinstance(presets, list) or not presets:
        raise RuntimeError(f"no preset available: {status} {presets}")
    preset_id = int(presets[0]["id"])

    status, body = _http(
        "POST",
        f"{base}/api/templates/from-preset",
        admin,
        {
            "preset_id": preset_id,
            "document_type_key": "to_trinh",
            "name": "Perf Template Tờ trình",
            "org_constants": {
                "governing_org": "ĐẠI HỌC QUỐC GIA TP. HCM",
                "issuing_org": "TRƯỜNG ĐẠI HỌC KHOA HỌC TỰ NHIÊN",
                "signer_title": "HIỆU TRƯỞNG",
            },
        },
    )
    if status != 201 or not isinstance(body, dict):
        raise RuntimeError(f"template create failed: {status} {body}")
    template_id = int(body["id"])
    status, published = _http("POST", f"{base}/api/templates/{template_id}/publish", admin, {})
    if status != 200:
        raise RuntimeError(f"template publish failed: {status} {published}")
    return template_id


def build_manifest(
    base: str, template_id: int, workspace_id: int, user_ids: dict[str, int]
) -> dict[str, object]:
    """Create one independent Task per user and resolve each Assignee's Draft/Assignment."""

    admin = _headers("dev-user-001")
    users: list[dict[str, object]] = []
    for uid, user_id in sorted(user_ids.items()):
        status, body = _http(
            "POST",
            f"{base}/api/workspaces/{workspace_id}/tasks",
            admin,
            {"template_id": template_id, "title": f"Perf task for {uid}", "assignee_ids": [user_id]},
        )
        if status != 201 or not isinstance(body, dict):
            raise RuntimeError(f"task create failed for {uid}: {status} {body}")
        task = body["task"]
        status, detail = _http("GET", f"{base}/api/tasks/{task['id']}", _headers(uid))
        if status != 200 or not isinstance(detail, dict):
            raise RuntimeError(f"task detail failed for {uid}: {status} {detail}")
        assignment = detail["my_assignment"]
        users.append(
            {
                "uid": uid,
                "user_id": user_id,
                "assignment_id": int(assignment["id"]),
                "draft_id": int(assignment["draft_id"]),
                "task_id": int(task["id"]),
            }
        )
    return {"users": users, "template_id": template_id, "workspace_id": workspace_id}


def bootstrap(users: int, port: int, label: str) -> Path:
    schema = f"perf_{label}"
    os.environ.setdefault("APP_ENV", "test")
    from app.core.config import get_settings

    base_url = get_settings().database_url
    url = scoped_url(base_url, schema)

    _create_schema(schema, base_url)
    _create_tables(url)
    _seed_baseline(url)

    storage_dir = DEFAULT_STORAGE / label
    if storage_dir.exists():
        shutil.rmtree(storage_dir)
    storage_dir.mkdir(parents=True, exist_ok=True)
    api = _start_api(url, port, storage_dir)
    base = f"http://127.0.0.1:{port}"
    try:
        _wait_for_health(base)
    except Exception:
        api.terminate()
        raise
    DEFAULT_PID_FILE.write_text(str(api.pid), encoding="utf-8")

    seeded = seed_perf_users(url, users, f"Perf Workspace {label}")
    template_id = publish_template(base)
    manifest = build_manifest(base, template_id, int(seeded["workspace_id"]), seeded["user_ids"])  # type: ignore[arg-type]
    manifest.update(
        {
            "schema": schema,
            "port": port,
            "label": label,
            "database_url": url,
            "storage_dir": str(storage_dir),
        }
    )
    DEFAULT_MANIFEST.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return DEFAULT_MANIFEST


def _stop_api() -> None:
    """Stop the bootstrap API recorded in the PID file, never an unrelated process."""

    if not DEFAULT_PID_FILE.exists():
        return
    try:
        pid = int(DEFAULT_PID_FILE.read_text(encoding="utf-8").strip())
    except ValueError:
        DEFAULT_PID_FILE.unlink(missing_ok=True)
        return
    DEFAULT_PID_FILE.unlink(missing_ok=True)
    try:
        cmdline = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\x00", b" ").decode(
            "utf-8", "replace"
        )
    except OSError:
        return
    if "uvicorn" not in cmdline or "app.main:app" not in cmdline:
        return
    try:
        os.kill(pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        try:
            waited, _ = os.waitpid(pid, os.WNOHANG)
            if waited == pid:
                return
        except ChildProcessError:
            pass
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)
    try:
        os.kill(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def cleanup(label: str) -> None:
    """Stop the bootstrap API and drop the perf schema."""

    from sqlalchemy import create_engine, text

    _stop_api()
    from app.core.config import get_settings

    engine = create_engine(get_settings().database_url)
    with engine.begin() as connection:
        connection.execute(text(f'DROP SCHEMA IF EXISTS "perf_{label}" CASCADE'))
    engine.dispose()
    storage_dir = DEFAULT_STORAGE / label
    if storage_dir.exists():
        shutil.rmtree(storage_dir)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--users", type=int, default=50, help="number of perf users")
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument("--label", default="smoke")
    parser.add_argument("--cleanup", action="store_true")
    args = parser.parse_args(argv)
    if args.cleanup:
        cleanup(args.label)
        print(f"cleaned perf_{args.label}")
        return 0
    manifest_path = bootstrap(args.users, args.port, args.label)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    print(f"manifest: {manifest_path}")
    print(f"api: http://127.0.0.1:{args.port}  schema: perf_{args.label}")
    print(f"users: {len(manifest['users'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
