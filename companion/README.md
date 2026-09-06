# Companion wrapper

`vcg_control.py` is the only program the Obsidian plugin ever executes. It is a
fixed-action allowlist, not a command runner: the plugin passes one compiled
action ID, the wrapper maps it to a hard-coded argv tuple or to the loopback
map-server lifecycle, and everything else (note content, URLs, shell syntax) is
rejected before it reaches a process.

The wrapper needs POSIX process tools (`fcntl`, `ps`, `lsof`); macOS and Linux
are supported, Windows keeps the non-process features of the plugin.

## Install location and vault-root discovery

Copy the wrapper to:

```text
<vault>/9-System/Automation/scripts/vcg_control.py
```

On start the wrapper walks upward from its own directory and uses the first
folder that contains both `.obsidian/` and `1-Campaign/` as the vault root. If
neither is found it falls back to two directories above the script. Every
relative path below is resolved against that root, and the plugin runs the
wrapper with the vault root as its working directory.

## How the plugin invokes it

```text
<pythonPath> <vault>/9-System/Automation/scripts/vcg_control.py run <action-id> --json --timeout-seconds <N>
```

- `<pythonPath>` is the **Python interpreter** setting (default `python3`,
  resolved from the desktop app's `PATH`). The vault scripts themselves are
  launched by the wrapper as `python3 …` from the wrapper's own `PATH`.
- `<N>` is the plugin's **Automation timeout** minus three seconds (minimum 2).
  The plugin also kills the wrapper itself after the full timeout.
- The child environment is the desktop app's environment plus
  `PYTHONDONTWRITEBYTECODE=1`; the wrapper forwards that to every vault script
  so no `__pycache__` lands in the vault.
- stdout is limited to 2 MiB by the plugin; the wrapper keeps the tail 2 MiB of
  each captured stream.

`list` and `list --json` enumerate the registry for humans and tests; the
plugin never calls them.

### Result envelope

With `--json` the wrapper prints exactly one JSON object and the plugin
validates it (`validateControlResult` in `src/operating.ts`):

```json
{"action": "links-live", "ok": true, "exit_code": 0, "stdout": "…", "stderr": "", "duration_ms": 412}
```

| Field | Rule |
| --- | --- |
| `action` | Must equal the requested action ID. |
| `ok` | Boolean; must equal `exit_code == 0`. |
| `exit_code` | Integer. Also the wrapper's own process exit status (non-zero results exit with the same code, or 1). |
| `stdout`, `stderr` | Strings. A failed result must carry a non-empty detail in at least one of them. |
| `duration_ms` | Non-negative number. |

The plugin joins `stdout` and `stderr`, redacts the vault root, keeps the last
**Maximum output characters** (12 000 by default), and stores the record under
Recent automation. Output is opaque text to both the wrapper and the plugin;
only the exit code decides PASS versus ATTENTION.

### Wrapper exit codes

| Code | Meaning |
| --- | --- |
| `0` | Action succeeded. |
| `1`–`n` | A vault script exited with that code (findings under `--strict`, or a script error). |
| `2` | `argparse` rejected the command line (unknown action ID, bad flag). |
| `1` + message | `--timeout-seconds` outside 2–300. |
| `64` | Action ID not in the allowlist (only reachable when calling `run_action()` in-process). |
| `124` | The vault script exceeded its timeout and its process group was terminated. |
| `125` | The timed-out process group could not be terminated. |
| `127` | The interpreter or script could not be started (`OSError`). |
| `2`–`7` | Map lifecycle outcomes, listed below. |

## Vault scripts the wrapper expects

| Plugin action | Wrapper ID | Command run from the vault root | Exit codes |
| --- | --- | --- | --- |
| `run-live-edge-audit` | `live-edge` | `python3 9-System/Automation/scripts/check_live_edge.py` | `0` boundaries hold; `1` findings |
| `run-navigation-audit` | `navigation` | `python3 9-System/Automation/scripts/vault_navigation_audit.py` | `0` routes present; `1` findings |
| `run-link-audit` | `links-live` | `python3 9-System/Automation/scripts/vault_link_audit.py --live --strict` | `0` clean; `1` findings (only because of `--strict`) |
| `run-frontmatter-audit` | `frontmatter-live` | `python3 9-System/Automation/scripts/frontmatter_validator.py --scope live --strict` | `0` clean; `1` findings (only because of `--strict`) |
| `run-css-audit` | `css-audit` | `python3 9-System/Automation/scripts/audit_obsidian_css.py --json` | `0` parsed; `1` findings |

Flag semantics the scripts must honour:

- `--live` (link audit) and `--scope live` (frontmatter validator) restrict the
  audit to live-scope notes; `--scope all` is the validator's other value.
- `--strict` makes findings fatal: exit `1` instead of `0`.
- `--json` (CSS audit) switches the report from text to a single JSON object.
- Any other exit code is reported as an error, and unknown flags must fail with
  `argparse`'s exit `2` so a contract drift is visible instead of silently
  ignored.

Each script runs in its own session (process group) with a 180 second default
timeout, capped by `--timeout-seconds`.

## Map app the wrapper expects

`map-status`, `map-start`, and `map-stop` (plugin actions `check-map-server`,
`start-map-server`, `stop-map-server`) manage one Vite dev server for the map
app at `9-System/Apps/veiled-chicago-map`:

- `package.json` must exist and `node_modules/` must already be installed; the
  wrapper never installs dependencies.
- `npm` must be on `PATH`. The wrapper runs
  `npm run dev:dm -- --host 127.0.0.1 --port 5173 --strictPort` with the map
  directory as cwd and expects a listener on `127.0.0.1:5173` within 12 s.
- State lives in `<vault>/.tmp/vcg-control/` (`map-server.json`,
  `map-server.lock`, `map-server.log`). A process is only ever signalled when
  its PID, process group, working directory, `ps` start time, command line, and
  `lsof` listener ownership all match the recorded state.

| Code | `map-status` | `map-start` | `map-stop` |
| --- | --- | --- | --- |
| `0` | `STOPPED` or `RUNNING` | Started, or already running | Stopped, already stopped, or proven-stale state removed |
| `2` | Unmanaged listener or `STALE` state | Stale state or unmanaged listener on the port | Refused: unmanaged/unverified process or listener |
| `3` | `DEGRADED`: process alive, port closed | Managed process alive but not listening | — |
| `4` | — | Missing `package.json`, `node_modules/`, or `npm` | — |
| `5` | — | Port did not open within 12 s (process terminated, state removed) | — |
| `6` | — | Post-start identity or listener ownership check failed | Permission denied sending `SIGTERM` |
| `7` | — | — | Process group already gone but listener closure unproved, or group/listener still open 6 s after `SIGTERM` |
| child code | — | Vite exited during startup; its exit status is passed through (`1` if it was zero) | — |

## Contract stubs and tests

The vault scripts and the map app live in the personal vault, not in this
repository. `contracts/` holds one stub per vault script that implements the
CLI contract above: it accepts exactly the documented flags, prints one JSON
object (`tool`, `ok`, `findings`, plus `scope`/`strict` where relevant), and
exits `0`. Set `VCG_STUB_FINDINGS=<n>` to make a stub report `n` synthetic
findings and exit `1`, which is how the tests exercise the ATTENTION path.

To try the wrapper outside the vault, create a scratch root with `.obsidian/`
and `1-Campaign/`, copy `vcg_control.py` and the stubs into
`9-System/Automation/scripts/`, and run:

```bash
python3 -B 9-System/Automation/scripts/vcg_control.py list --json
python3 -B 9-System/Automation/scripts/vcg_control.py run links-live --json --timeout-seconds 20
```

`tests/test_vcg_control.py` does exactly that in a temporary directory and
drives the wrapper both in-process and through its CLI (registry shape, every
command action through its stub, `--strict` propagation, timeout handling,
unknown-action rejection, the JSON envelope, and the fail-closed map lifecycle
with no map app present). Run it from the repository root:

```bash
python3 -B -m unittest discover -s companion/tests -v
```

`-B` keeps `__pycache__` out of the tree; `python3 -m py_compile companion/vcg_control.py companion/contracts/*.py companion/tests/*.py` is the syntax gate.
