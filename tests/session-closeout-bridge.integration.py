"""Exercise the bridge against the companion vault's real closeout fixture.

Run this script with Python 3, passing --vault /path/to/vault.
Requires the vault's automation dependencies; creates only temporary fixtures.
"""
from __future__ import annotations

import argparse
import copy
import importlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", required=True, type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.vault / "9-System/Automation/tests"))
    fixture_module = importlib.import_module("test_campaign_closeout")
    closeout = fixture_module.campaign_closeout
    bridge = Path(__file__).resolve().parents[1] / "scripts" / "verify-session-closeout.py"
    results: list[dict[str, object]] = []
    for case in ("valid", "valid-no-change", "forged-empty-targets", "forged-approval", "changed-transaction", "changed-journal", "wrong-session", "wrong-room", "missing-backup", "changed-owner", "receipt-source-swap", "transaction-symlink", "source-symlink", "path-traversal", "rolled-back", "duplicate-json"):
        fixture = fixture_module.CampaignCloseoutTests()
        fixture.setUp()
        try:
            root = fixture.root
            (root / ".obsidian").mkdir(exist_ok=True)
            scripts = root / "9-System/Automation/scripts"
            scripts.mkdir(parents=True, exist_ok=True)
            for name in ("campaign_closeout.py", "session_authority.py", "player_package.py", "vault_root.py", "bounded_file_read.py"):
                shutil.copyfile(args.vault / "9-System/Automation/scripts" / name, scripts / name)
            sealed = fixture.no_change_sealed() if case in {"valid-no-change", "forged-empty-targets"} else fixture.sealed()
            transaction_path = root / ".tmp/campaign-closeout/session-10/sealed.json"
            closeout.write_json_atomic(transaction_path, sealed)
            receipt_path = fixture.receipt_path("apply-receipt.json")
            receipt = closeout.apply_transaction(root, sealed, receipt_path, transaction_path=transaction_path)
            modified = copy.deepcopy(receipt)
            request_path = receipt_path.relative_to(root).as_posix()
            room = "1-Campaign/Sessions/Session 10"
            session = "10"
            if case == "forged-empty-targets":
                sealed.pop("reviewed_no_changes")
                sealed["plan_hash"] = closeout.calculate_plan_hash(sealed)
                sealed["transaction_id"] = f"s10-{sealed['plan_hash'][:16]}"
                closeout.write_json_atomic(transaction_path, sealed)
                modified["plan_hash"] = sealed["plan_hash"]
                modified["transaction_id"] = sealed["transaction_id"]
                modified["sealed_plan"]["plan_hash"] = sealed["plan_hash"]
                modified["sealed_plan"]["plan_material"] = closeout._plan_material(sealed)
            elif case == "forged-approval":
                modified["sealed_plan"]["approval"]["approved_by"] = "Forged different reviewer"
            elif case == "changed-transaction":
                changed = copy.deepcopy(sealed)
                changed["candidates"][0]["claim_value"] = 900
                closeout.write_json_atomic(transaction_path, changed)
            elif case == "changed-journal":
                journal = root / fixture_module.JOURNAL
                journal.write_text(journal.read_text() + "\nUnreviewed evidence.\n")
            elif case == "wrong-session":
                session = "11"
                room = "1-Campaign/Sessions/Session 11"
            elif case == "wrong-room":
                room = "1-Campaign/Sessions/Future Sessions/fixture"
            elif case == "missing-backup":
                (root / modified["targets"][0]["backup_path"]).unlink()
            elif case == "changed-owner":
                target = root / modified["targets"][0]["path"]
                target.write_text(target.read_text() + "\nChanged after apply.\n")
            elif case == "receipt-source-swap":
                modified["sources"][0]["path"] = "1-Campaign/DM/Current State of Affairs.md"
            elif case in {"transaction-symlink", "source-symlink"}:
                target = transaction_path if case == "transaction-symlink" else root / fixture_module.JOURNAL
                outside = fixture.root.parent / "outside-source.md"
                outside.write_bytes(target.read_bytes())
                target.unlink()
                target.symlink_to(outside)
            elif case == "path-traversal":
                modified["transaction_path"] = ".tmp/campaign-closeout/../../../outside.json"
            elif case == "rolled-back":
                modified["state"] = "rolled_back"
            closeout.write_json_atomic(receipt_path, modified)
            if case == "duplicate-json":
                text = receipt_path.read_text()
                receipt_path.write_text(text.replace('"state": "applied"', '"state": "applying", "state": "applied"'))
            before = {path.relative_to(root).as_posix(): path.read_bytes() for path in root.rglob("*") if path.is_file() and not path.is_symlink()}
            completed = subprocess.run([sys.executable, str(bridge), "--vault", str(root), "--receipt", request_path, "--session", session, "--room", room], capture_output=True, text=True, timeout=30, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
            after = {path.relative_to(root).as_posix(): path.read_bytes() for path in root.rglob("*") if path.is_file() and not path.is_symlink()}
            assert before == after, f"{case}: bridge changed fixture bytes"
            value = json.loads(completed.stdout)
            expected = case in {"valid", "valid-no-change"}
            assert (completed.returncode == 0) == expected, (case, completed.stdout, completed.stderr)
            if expected:
                assert value["ok"] is True and value["approved_by"] == "Fixture GM"
                assert len(value["evidence_sources"]) == (4 if case == "valid-no-change" else 6)
            results.append({"case": case, "passed": True, "returncode": completed.returncode, "read_only": True, "diagnostic": value.get("error", "verified")})
        finally:
            fixture.doCleanups()
    print(json.dumps({"passed": len(results), "results": results}, indent=2))


if __name__ == "__main__":
    main()
