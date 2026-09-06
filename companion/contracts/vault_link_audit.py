#!/usr/bin/env python3
"""Contract stub for ``9-System/Automation/scripts/vault_link_audit.py``.

Invoked by ``vcg_control.py run links-live`` as ``vault_link_audit.py --live
--strict`` from the vault root. ``--live`` limits the audit to live-scope
notes; ``--strict`` turns findings into a non-zero exit. Prints one JSON
object to stdout and exits 0 when no finding exists, 1 when ``--strict`` is
set and findings exist. Set ``VCG_STUB_FINDINGS=<n>`` to simulate ``n``
findings.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Audit only live-scope notes.")
    parser.add_argument("--strict", action="store_true", help="Exit non-zero when findings exist.")
    args = parser.parse_args(argv)
    count = int(os.environ.get("VCG_STUB_FINDINGS", "0") or 0)
    findings = [{"source": f"note-{index}.md", "target": "[[Missing]]", "message": "synthetic broken link"} for index in range(count)]
    print(
        json.dumps(
            {
                "tool": "vault_link_audit",
                "scope": "live" if args.live else "all",
                "strict": args.strict,
                "ok": not findings,
                "findings": findings,
            }
        )
    )
    return 1 if findings and args.strict else 0


if __name__ == "__main__":
    sys.exit(main())
