#!/usr/bin/env python3
"""Contract stub for ``9-System/Automation/scripts/vault_navigation_audit.py``.

Invoked by ``vcg_control.py run navigation`` with no arguments from the vault
root. Prints one JSON object to stdout and exits 0 when every required
operational route and appearance state is present, or 1 when findings exist.
Set ``VCG_STUB_FINDINGS=<n>`` to simulate ``n`` findings.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args(argv)
    count = int(os.environ.get("VCG_STUB_FINDINGS", "0") or 0)
    findings = [{"route": f"route-{index}", "message": "synthetic missing route"} for index in range(count)]
    print(json.dumps({"tool": "vault_navigation_audit", "ok": not findings, "routes_checked": 0, "findings": findings}))
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
