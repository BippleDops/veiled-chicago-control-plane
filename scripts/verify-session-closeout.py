#!/usr/bin/env python3
"""Read-only bridge to the selected vault's maintained closeout verifier."""
from __future__ import annotations

import argparse
import importlib
import json
import sys
from pathlib import Path
from typing import Any


def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def verify(root: Path, receipt_path: str, session: int, room: str) -> dict[str, Any]:
    root = root.resolve(strict=True)
    expected_room = f"1-Campaign/Sessions/Session {session}"
    if session < 1 or room != expected_room:
        raise ValueError("closeout requires the exact numbered active session room")
    scripts = root / "9-System/Automation/scripts"
    if scripts.resolve(strict=True) != scripts:
        raise ValueError("vault automation must not resolve through a symlink")
    modules = (
        "campaign_closeout.py", "session_authority.py",
        "player_package.py", "vault_root.py",
    )
    for name in modules:
        module_path = scripts / name
        if module_path.resolve(strict=True) != module_path:
            raise ValueError("closeout authority module must not be symlinked")
    sys.path.insert(0, str(scripts))
    closeout = importlib.import_module("campaign_closeout")
    if Path(closeout.__file__).resolve() != scripts / "campaign_closeout.py":
        raise ValueError("closeout authority was imported outside the selected vault")

    snapshots: dict[str, Any] = {}

    def snapshot(path: str) -> Any:
        value = closeout.read_snapshot(root, path)
        snapshots[value.relative_path.as_posix()] = value
        return value

    receipt_snapshot = snapshot(receipt_path)
    receipt = json.loads(receipt_snapshot.text(), object_pairs_hook=unique_object)
    closeout._durable_receipt_path(root, receipt_path, session)
    if (
        receipt.get("artifact_type") != "campaign-closeout-apply-receipt"
        or receipt.get("authority_order") != list(closeout.AUTHORITY_ORDER)
    ):
        raise ValueError("receipt identity or authority order is invalid")
    if receipt.get("session_number") != session or isinstance(receipt.get("session_number"), bool):
        raise ValueError("receipt does not belong to the active session")
    if receipt.get("state") != "applied":
        raise ValueError("only an applied closeout receipt can close a session")
    transaction_path = receipt.get("transaction_path")
    if not isinstance(transaction_path, str) or not transaction_path:
        raise ValueError("receipt requires its original sealed transaction path")
    if not transaction_path.startswith(".tmp/campaign-closeout/"):
        raise ValueError("sealed transaction must use the maintained .tmp/campaign-closeout area")
    transaction_snapshot = snapshot(transaction_path)
    transaction = json.loads(transaction_snapshot.text(), object_pairs_hook=unique_object)
    closeout._validate_sealed(transaction)
    closeout._check_sources(root, transaction)
    if transaction.get("session_number") != session:
        raise ValueError("sealed transaction does not belong to the active session")
    approval = transaction.get("approval")
    if (
        not isinstance(approval, dict)
        or approval.get("decision") != "approved"
        or not isinstance(approval.get("approved_by"), str)
        or not approval["approved_by"].strip()
    ):
        raise ValueError("sealed transaction lacks a named human approval")
    expected_sealed = {
        "plan_hash": transaction["plan_hash"],
        "plan_material": closeout._plan_material(transaction),
        "target_baselines": transaction["target_baselines"],
        "approval": approval,
    }
    if (
        receipt.get("sealed_plan") != expected_sealed
        or receipt.get("transaction_id") != transaction.get("transaction_id")
    ):
        raise ValueError("receipt differs from its approved sealed transaction")
    if receipt.get("sources") != closeout._receipt_source_rows(transaction):
        raise ValueError("receipt sources differ from the sealed transaction")
    source_by_role = {source["role"]: source for source in transaction["sources"]}
    journal = source_by_role["played_journal"]
    table = source_by_role["table_capture"]
    if (
        journal["path"] != f"{room}/c1a-session-{session:02d}.md"
        or table["path"] != f"{room}/Session {session} Table Log.md"
    ):
        raise ValueError("closeout sources do not belong to the exact active room")
    closeout._validate_table_capture(Path(journal["path"]), session, snapshot(table["path"]))
    verification = closeout.verify_receipt(root, receipt)
    if not verification["ok"]:
        raise ValueError(
            "closeout receipt verification failed: "
            + " | ".join(verification["errors"])
        )
    for source in receipt["sources"]:
        if snapshot(source["path"]).sha256 != source["sha256"]:
            raise ValueError("closeout source changed during verification")
    for target in receipt["targets"]:
        if snapshot(target["path"]).sha256 != target["after_sha256"]:
            raise ValueError("closeout owner changed during verification")
    for value in tuple(snapshots.values()):
        if closeout.read_snapshot(root, value.relative_path).sha256 != value.sha256:
            raise ValueError("closeout input changed during verification")
    return {
        "schema": "vcg-session-closeout-verification/v1",
        "ok": True,
        "session_number": session,
        "room_path": room,
        "receipt_path": receipt_snapshot.relative_path.as_posix(),
        "plan_hash": transaction["plan_hash"],
        "approved_by": approval["approved_by"],
        "evidence_sources": [
            {"path": path, "contentHash": value.sha256}
            for path, value in sorted(snapshots.items())
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", required=True, type=Path)
    parser.add_argument("--receipt", required=True)
    parser.add_argument("--session", required=True, type=int)
    parser.add_argument("--room", required=True)
    args = parser.parse_args()
    try:
        result = verify(args.vault, args.receipt, args.session, args.room)
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
