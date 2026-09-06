#!/usr/bin/env python3
"""Contract stub for ``9-System/Automation/scripts/frontmatter_validator.py``.

Invoked by ``vcg_control.py run frontmatter-live`` as ``frontmatter_validator.py
--scope live --strict`` from the vault root. ``--scope`` selects ``live`` or
``all`` notes; ``--strict`` turns findings into a non-zero exit. Prints one
JSON object to stdout and exits 0 when no finding exists, 1 when ``--strict``
is set and findings exist. Set ``VCG_STUB_FINDINGS=<n>`` to simulate ``n``
findings.
"""

from __future__ import annotations

import argparse
import json
import os
import sys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scope", choices=("live", "all"), default="all", help="Which notes to validate.")
    parser.add_argument("--strict", action="store_true", help="Exit non-zero when findings exist.")
    args = parser.parse_args(argv)
    count = int(os.environ.get("VCG_STUB_FINDINGS", "0") or 0)
    findings = [{"path": f"note-{index}.md", "field": "canon_status", "message": "synthetic invalid value"} for index in range(count)]
    print(
        json.dumps(
            {
                "tool": "frontmatter_validator",
                "scope": args.scope,
                "strict": args.strict,
                "ok": not findings,
                "findings": findings,
            }
        )
    )
    return 1 if findings and args.strict else 0


if __name__ == "__main__":
    sys.exit(main())
