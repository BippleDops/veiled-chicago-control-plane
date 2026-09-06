#!/usr/bin/env python3
"""Contract stub for ``9-System/Automation/scripts/audit_obsidian_css.py``.

Invoked by ``vcg_control.py run css-audit`` as ``audit_obsidian_css.py --json``
from the vault root. With ``--json`` it prints one JSON object to stdout;
without it, a short text summary. Exits 0 when the local CSS system parses
cleanly, or 1 when findings exist. Set ``VCG_STUB_FINDINGS=<n>`` to simulate
``n`` findings.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Emit a single JSON object instead of text.")
    args = parser.parse_args(argv)
    count = int(os.environ.get("VCG_STUB_FINDINGS", "0") or 0)
    findings = [{"file": f"snippet-{index}.css", "message": "synthetic parse warning"} for index in range(count)]
    report = {"tool": "audit_obsidian_css", "ok": not findings, "files_parsed": 0, "findings": findings}
    if args.json:
        print(json.dumps(report))
    else:
        print(f"audit_obsidian_css: {'PASS' if report['ok'] else 'ATTENTION'} ({len(findings)} finding(s))")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
