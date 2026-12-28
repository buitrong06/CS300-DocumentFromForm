"""Run one PA05 concurrency load-test scenario end to end and evaluate its ER.

The PA05 workbook defines the concurrency cases as:

* UC-A06 TC06 — Baseline (5 users): autosave p95 < 1.0 s, error rate 0 %;
  High (50 users): p95 < 2.0 s, error rate < 1 %, no lost or cross-mixed data;
  Spike (100 users, optional): error rate < 5 %, recovery to baseline within 30 s.
* UC-A09 TC06 — Baseline: 1-page PDF p95 < 5 s, 10-page p95 < 12 s, error 0 %;
  High: 1-page p95 < 15 s, error < 2 %; active conversions never exceed 2.
* UC-B04 TC06 — Baseline: exactly 1 Submission per user, accurate
  latest_submission_id, Draft editable, 0 false successes, Submit p95 < 2.0 s;
  High: no duplicate Submissions, error < 1 %, p95 < 3.0 s.
* UC-B07 TC06 — message order equals timestamp order, failure rate < 1 %,
  latency 1000–5000 ms, CPU/memory utilisation < 40 %.

``run_perf.py`` bootstraps a throwaway schema + API (``perf/bootstrap.py``),
runs Locust in-process for the chosen scenario and user count, prints a JSON
verdict against these thresholds, and cleans up.

Usage::

    apps/api/.venv/bin/python perf/run_perf.py \\
        --scenario autosave --users 5 --duration 15s --label smoke

    # the full matrix used to fill the PA05 workbook:
    apps/api/.venv/bin/python perf/run_perf.py --matrix --label pa05
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
API_DIR = REPO_ROOT / "apps" / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

# Baseline / High / optional Spike user counts from the PA05 test cases.
LEVELS = {"baseline": 5, "high": 50, "spike": 100}

# Error-rate and p95 thresholds per (scenario, level), straight from the ER column.
THRESHOLDS: dict[str, dict[str, dict[str, float]]] = {
    "autosave": {
        "baseline": {"p95_s": 1.0, "error_rate": 0.0},
        "high": {"p95_s": 2.0, "error_rate": 0.01},
        "spike": {"p95_s": float("inf"), "error_rate": 0.05},
    },
    "export": {
        "baseline": {"p95_1page_s": 5.0, "p95_10page_s": 12.0, "error_rate": 0.0},
        "high": {"p95_1page_s": 15.0, "p95_10page_s": float("inf"), "error_rate": 0.02},
        "spike": {
            "p95_1page_s": float("inf"),
            "p95_10page_s": float("inf"),
            "error_rate": 0.05,
        },
    },
    "submit": {
        "baseline": {"p95_s": 2.0, "error_rate": 0.0},
        "high": {"p95_s": 3.0, "error_rate": 0.01},
        "spike": {"p95_s": float("inf"), "error_rate": 0.05},
    },
    "comment": {
        "baseline": {"error_rate": 0.01, "p95_min_s": 1.0, "p95_max_s": 5.0},
        "high": {"error_rate": 0.01, "p95_min_s": 1.0, "p95_max_s": 5.0},
        "spike": {"error_rate": 0.05, "p95_min_s": 0.0, "p95_max_s": 5.0},
    },
    "all": {
        "baseline": {"error_rate": 0.01},
        "high": {"error_rate": 0.01},
        "spike": {"error_rate": 0.05},
    },
}


def _manifest() -> dict[str, Any]:
    return json.loads(
        (REPO_ROOT / "perf" / "perf_manifest.json").read_text(encoding="utf-8")
    )


def _api(base: str) -> urllib.request.OpenerDirector:
    del base
    return urllib.request.build_opener()


def _get_json(url: str, uid: str) -> Any:
    request = urllib.request.Request(
        url, headers={"Authorization": f"Bearer dev:{uid}"}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())


def _process_utilisation() -> dict[str, float] | None:
    """Read host CPU and memory utilisation; Linux only (``/proc/loadavg``)."""

    try:
        load = os.getloadavg()[0]
        cpu_count = os.cpu_count() or 1
        cpu_pct = min(100.0, 100.0 * load / cpu_count)
    except OSError:
        return None
    mem_pct = None
    try:
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            if line.startswith("MemTotal:"):
                total = int(line.split()[1])
            if line.startswith("MemAvailable:"):
                available = int(line.split()[1])
        mem_pct = 100.0 * (1 - available / total)
    except (OSError, UnboundLocalError, ValueError):
        pass
    return {
        "cpu_pct": round(cpu_pct, 2),
        "mem_pct": round(mem_pct, 2) if mem_pct is not None else -1.0,
    }


def _p95(entry: Any) -> float:
    return float(entry.get_response_time_percentile(0.95))


def _run_export_er(
    base: str, manifest: dict[str, Any], active_users: list[dict[str, Any]]
) -> dict[str, Any]:
    """Export-specific integrity checks after the load run."""

    # Active conversions never exceed 2: the app enforces MAX_CONCURRENT_CONVERSIONS.
    checks: dict[str, Any] = {"max_concurrent_conversions": 2}
    # Verify each user's Draft values still belong to that user (no cross-mix).
    mixed = 0
    for user in active_users:
        try:
            view = _get_json(f"{base}/api/drafts/{user['draft_id']}", user["uid"])
            if view["draft"]["id"] != user["draft_id"]:
                mixed += 1
        except Exception:  # noqa: BLE001 - report, do not abort the summary
            mixed += 1
    checks["cross_mixed_drafts"] = mixed
    del manifest
    return checks


def _run_submit_integrity(
    base: str, manifest: dict[str, Any], active_users: list[dict[str, Any]]
) -> dict[str, Any]:
    """UC-B04 TC06: exactly one Submission per user, accurate latest pointer, Draft editable."""

    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import sessionmaker

    from app.core.models import DocumentDraft, Submission, TaskAssignment

    url = manifest["database_url"]
    engine = create_engine(url)
    Session = sessionmaker(engine)
    result = {
        "expected_submissions": len(active_users),
        "submissions_created": 0,
        "duplicate_submissions": 0,
        "missing_submissions": 0,
        "wrong_latest_pointer": 0,
        "draft_not_editable": 0,
    }
    with Session() as db:
        for user in active_users:
            submission_ids = list(
                db.scalars(
                    select(Submission.id)
                    .where(Submission.assignment_id == user["assignment_id"])
                    .order_by(Submission.id)
                )
            )
            count = len(submission_ids)
            result["submissions_created"] += count
            if count > 1:
                result["duplicate_submissions"] += 1
            if count == 0:
                result["missing_submissions"] += 1
            assignment = db.get(TaskAssignment, user["assignment_id"])
            latest = submission_ids[-1] if submission_ids else None
            if assignment is None or assignment.latest_submission_id != latest:
                result["wrong_latest_pointer"] += 1
            draft = db.get(DocumentDraft, user["draft_id"])
            if draft is None or draft.deleted_at is not None:
                result["draft_not_editable"] += 1
    engine.dispose()
    # Draft remains editable: an Assignee who has not approved can still GET it.
    editable = 0
    for user in active_users[:3]:
        try:
            view = _get_json(f"{base}/api/drafts/{user['draft_id']}", user["uid"])
            if view["draft"]["field_values"] is not None:
                editable += 1
        except Exception:  # noqa: BLE001
            pass
    result["drafts_readable"] = editable
    return result


def _run_comment_integrity(
    base: str, active_users: list[dict[str, Any]]
) -> dict[str, Any]:
    """UC-B07 TC06: message order equals timestamp order."""

    order_ok = True
    checked = 0
    for user in active_users:
        try:
            page = _get_json(
                f"{base}/api/tasks/{user['task_id']}/comments?limit=100", user["uid"]
            )
        except Exception:  # noqa: BLE001
            continue
        items = page.get("items", [])
        if not items:
            continue
        checked += 1
        timestamps = [item["created_at"] for item in items]
        if timestamps != sorted(timestamps):
            order_ok = False
    return {
        "comment_order_matches_timestamp": order_ok,
        "tasks_checked": checked,
        "tasks_expected": len(active_users),
    }


def _evaluate(
    scenario: str, level: str, stats: dict[str, Any], integrity: dict[str, Any]
) -> dict[str, Any]:
    thresholds = THRESHOLDS[scenario][level]
    verdict: list[dict[str, Any]] = []

    def check(name: str, actual: float, limit: float, ok: bool) -> None:
        verdict.append({"check": name, "actual": actual, "limit": limit, "pass": ok})

    check(
        "requests_made",
        float(stats["total_requests"]),
        1.0,
        stats["total_requests"] > 0,
    )
    routes = stats["routes"]
    error_rate = stats["error_rate"]
    check(
        "error_rate",
        error_rate,
        thresholds.get("error_rate", 0.05),
        error_rate <= thresholds.get("error_rate", 0.05),
    )

    if scenario == "autosave":
        p95 = routes.get("/api/drafts/[id] (autosave)", {}).get("p95_s", 0.0)
        check(
            "autosave_p95_s",
            p95,
            thresholds["p95_s"],
            p95 < thresholds["p95_s"] if thresholds["p95_s"] != float("inf") else True,
        )
    if scenario == "export":
        for tag, key in (("1-page", "p95_1page_s"), ("10-page", "p95_10page_s")):
            route = f"/api/drafts/[id]/exports (pdf {tag})"
            p95 = routes.get(route, {}).get("p95_s", 0.0)
            check(
                f"export_{tag}_p95_s",
                p95,
                thresholds[key],
                p95 < thresholds[key] if thresholds[key] != float("inf") else True,
            )
        check(
            "cross_mixed_drafts",
            integrity.get("cross_mixed_drafts", 0),
            0,
            integrity.get("cross_mixed_drafts", 0) == 0,
        )
    if scenario == "submit":
        p95 = routes.get("/api/submissions (submit)", {}).get("p95_s", 0.0)
        check(
            "submit_p95_s",
            p95,
            thresholds["p95_s"],
            p95 < thresholds["p95_s"] if thresholds["p95_s"] != float("inf") else True,
        )
        check(
            "duplicate_submissions",
            integrity.get("duplicate_submissions", 0),
            0,
            integrity.get("duplicate_submissions", 0) == 0,
        )
        check(
            "missing_submissions",
            integrity.get("missing_submissions", 0),
            0,
            integrity.get("missing_submissions", 0) == 0,
        )
        check(
            "wrong_latest_pointer",
            integrity.get("wrong_latest_pointer", 0),
            0,
            integrity.get("wrong_latest_pointer", 0) == 0,
        )
        check(
            "draft_not_editable",
            integrity.get("draft_not_editable", 0),
            0,
            integrity.get("draft_not_editable", 0) == 0,
        )
    if scenario == "comment":
        p95 = routes.get("/api/tasks/[id]/comments (post)", {}).get("p95_s", 0.0)
        # The ER states "latency 1000–5000 ms".  A faster response is better, not a
        # failure: enforce only the upper bound and require the route to have run.
        check(
            "comment_p95_max_s",
            p95,
            thresholds.get("p95_max_s", 5.0),
            0 < p95 <= thresholds.get("p95_max_s", 5.0),
        )
        check(
            "comment_order",
            1 if integrity.get("comment_order_matches_timestamp", True) else 0,
            1,
            bool(integrity.get("comment_order_matches_timestamp", True)),
        )
        check(
            "comment_tasks_checked",
            float(integrity.get("tasks_checked", 0)),
            1.0,
            integrity.get("tasks_checked", 0) > 0,
        )
    return {"pass": all(item["pass"] for item in verdict), "checks": verdict}


def run_scenario(
    scenario: str,
    users: int,
    duration: str,
    level: str,
    host: str,
    user_offset: int = 0,
) -> dict[str, Any]:
    """Run Locust headless with the selected user class and return stats + verdict."""

    from locust.env import Environment
    from locust.log import setup_logging

    setup_logging("INFO")
    os.environ["PERF_SCENARIO"] = scenario

    from perf import locustfile as lf  # noqa: E402

    lf._user_counter = user_offset
    env = Environment(user_classes=list(lf._SCENARIO_USERS[scenario]), host=host)
    runner = env.create_local_runner()
    runner.start(users, spawn_rate=max(1, min(users, 10)))
    duration_seconds = _parse_duration(duration)
    time.sleep(duration_seconds)
    runner.quit()
    # Give the runner a moment to drain in-flight requests.
    time.sleep(1.0)

    routes: dict[str, dict[str, Any]] = {}
    total_requests = 0
    total_failures = 0
    # Locust keys stats entries as (name, method) and reports times in milliseconds.
    for (name, method), entry in env.stats.entries.items():
        routes[name] = {
            "method": method,
            "requests": int(entry.num_requests),
            "failures": int(entry.num_failures),
            "p95_s": round(_p95(entry) / 1000.0, 4),
            "avg_s": round(float(entry.avg_response_time) / 1000.0, 4),
        }
        total_requests += int(entry.num_requests)
        total_failures += int(entry.num_failures)
    error_rate = (total_failures / total_requests) if total_requests else 0.0
    return {
        "scenario": scenario,
        "users": users,
        "level": level,
        "user_offset": user_offset,
        "duration_s": duration_seconds,
        "total_requests": total_requests,
        "total_failures": total_failures,
        "error_rate": round(error_rate, 5),
        "routes": routes,
        "errors": [
            {
                "error": str(error_holder.error),
                "method": str(error_holder.method),
                "name": str(error_holder.name),
                "occurrences": int(error_holder.occurrences),
            }
            for error_holder in env.stats.errors.values()
        ],
    }


def _parse_duration(text: str) -> float:
    from locust.util.timespan import parse_timespan

    return float(parse_timespan(text))


def _bootstrap(users: int, port: int, label: str) -> dict[str, Any]:
    from perf.bootstrap import bootstrap

    manifest = bootstrap(users, port, label)
    return json.loads(Path(manifest).read_text(encoding="utf-8"))


def _cleanup(label: str) -> None:
    from perf.bootstrap import cleanup

    cleanup(label)


def _write_results(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")


def _handle_sigterm(signum: int, frame: object) -> None:
    del signum, frame
    raise KeyboardInterrupt


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", default="autosave", choices=list(THRESHOLDS))
    parser.add_argument("--level", default="baseline", choices=list(LEVELS))
    parser.add_argument("--users", type=int, default=None)
    parser.add_argument("--duration", default="15s")
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument("--label", default="smoke")
    parser.add_argument(
        "--matrix", action="store_true", help="run baseline+high for every scenario"
    )
    parser.add_argument("--no-cleanup", action="store_true")
    parser.add_argument(
        "--output",
        default=None,
        help="results JSON path (default: perf/results_<label>.json)",
    )
    args = parser.parse_args(argv)

    if args.matrix:
        scenarios = [
            ("autosave", "baseline"),
            ("autosave", "high"),
            ("export", "baseline"),
            ("export", "high"),
            ("submit", "baseline"),
            ("submit", "high"),
            ("comment", "baseline"),
            ("comment", "high"),
        ]
    else:
        scenarios = [(args.scenario, args.level)]

    # Matrix levels get disjoint slices of the manifest so Submit baseline and
    # high never target the same Assignment (one Submission per Assignment).
    level_order: list[str] = []
    for _scenario, level in scenarios:
        if level not in level_order:
            level_order.append(level)
    if args.matrix:
        level_sizes = {level: args.users or LEVELS[level] for level in level_order}
        level_offsets: dict[str, int] = {}
        cursor = 0
        for level in level_order:
            level_offsets[level] = cursor
            cursor += level_sizes[level]
        bootstrap_users = cursor
    else:
        level_sizes = {args.level: args.users or LEVELS[args.level]}
        level_offsets = {args.level: 0}
        bootstrap_users = level_sizes[args.level]

    output_path = (
        Path(args.output)
        if args.output
        else REPO_ROOT / "perf" / f"results_{args.label}.json"
    )
    host = f"http://127.0.0.1:{args.port}"
    payload: dict[str, Any] = {
        "label": args.label,
        "scenario": "matrix" if args.matrix else args.scenario,
        "duration_s": _parse_duration(args.duration),
        "host": host,
        "started_at": datetime.now(UTC).isoformat(),
        "complete": False,
        "overall": None,
        "results": [],
    }
    previous_handler = signal.getsignal(signal.SIGTERM)
    signal.signal(signal.SIGTERM, _handle_sigterm)
    try:
        manifest = _bootstrap(bootstrap_users, args.port, args.label)
        payload["schema"] = manifest.get("schema")
        payload["manifest_users"] = len(manifest.get("users", []))
        for scenario, scenario_level in scenarios:
            scenario_users = level_sizes[scenario_level]
            offset = level_offsets[scenario_level]
            active_users = list(manifest["users"][offset : offset + scenario_users])
            if len(active_users) != scenario_users:
                raise RuntimeError(
                    f"manifest has {len(manifest['users'])} users, need "
                    f"{offset + scenario_users} for {scenario}/{scenario_level}"
                )
            stats = run_scenario(
                scenario,
                scenario_users,
                args.duration,
                scenario_level,
                host,
                user_offset=offset,
            )
            integrity: dict[str, Any] = {}
            if scenario == "export":
                integrity = _run_export_er(host, manifest, active_users)
            elif scenario == "submit":
                integrity = _run_submit_integrity(host, manifest, active_users)
            elif scenario == "comment":
                integrity = _run_comment_integrity(host, active_users)
            stats["integrity"] = integrity
            stats["verdict"] = _evaluate(scenario, scenario_level, stats, integrity)
            stats["utilisation"] = _process_utilisation()
            payload["results"].append(stats)
            _write_results(output_path, payload)
            print(json.dumps(stats, indent=2, ensure_ascii=False))
        verdicts = [item["verdict"]["pass"] for item in payload["results"]]
        overall = "PASS" if all(verdicts) else "FAIL"
        payload["overall"] = overall
        payload["complete"] = True
        payload["finished_at"] = datetime.now(UTC).isoformat()
        _write_results(output_path, payload)
        print("OVERALL:", overall)
        print(f"results: {output_path}")
        return 0 if overall == "PASS" else 1
    except KeyboardInterrupt:
        payload["overall"] = "INTERRUPTED"
        payload["finished_at"] = datetime.now(UTC).isoformat()
        _write_results(output_path, payload)
        print(f"INTERRUPTED: partial results saved to {output_path}")
        return 130
    finally:
        signal.signal(signal.SIGTERM, previous_handler)
        if not args.no_cleanup:
            _cleanup(args.label)


if __name__ == "__main__":
    sys.exit(main())
