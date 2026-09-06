"""Exercise ``companion/vcg_control.py`` against the contract stubs.

The wrapper discovers its vault root from its own location, so these tests
build a throwaway vault (``.obsidian/`` + ``1-Campaign/``), copy the wrapper
and every ``companion/contracts/*.py`` stub into
``9-System/Automation/scripts/``, and drive the wrapper both in-process and
through its CLI. Run with ``python3 -B -m unittest discover -s companion/tests``.
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType
from unittest import mock

sys.dont_write_bytecode = True

COMPANION_DIR = Path(__file__).resolve().parents[1]
WRAPPER_SOURCE = COMPANION_DIR / "vcg_control.py"
CONTRACTS_DIR = COMPANION_DIR / "contracts"
SCRIPTS_RELATIVE = Path("9-System/Automation/scripts")

STUBS = (
    "check_live_edge.py",
    "vault_navigation_audit.py",
    "vault_link_audit.py",
    "frontmatter_validator.py",
    "audit_obsidian_css.py",
)
COMMAND_ACTIONS = {
    "live-edge": ("check_live_edge.py",),
    "navigation": ("vault_navigation_audit.py",),
    "links-live": ("vault_link_audit.py", "--live", "--strict"),
    "frontmatter-live": ("frontmatter_validator.py", "--scope", "live", "--strict"),
    "css-audit": ("audit_obsidian_css.py", "--json"),
}
MAP_ACTIONS = ("map-status", "map-start", "map-stop")
RESULT_FIELDS = {"action", "ok", "exit_code", "stdout", "stderr", "duration_ms"}


def free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


class FakeVault:
    """A minimal vault layout that satisfies ``_find_vault_root`` and hosts the stubs."""

    def __init__(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="vcg-fake-vault-")).resolve()
        (self.root / ".obsidian").mkdir()
        (self.root / "1-Campaign").mkdir()
        self.scripts = self.root / SCRIPTS_RELATIVE
        self.scripts.mkdir(parents=True)
        self.wrapper = self.scripts / "vcg_control.py"
        shutil.copy(WRAPPER_SOURCE, self.wrapper)
        for stub in STUBS:
            shutil.copy(CONTRACTS_DIR / stub, self.scripts / stub)

    def load_module(self) -> ModuleType:
        spec = importlib.util.spec_from_file_location("vcg_control_under_test", self.wrapper)
        if spec is None or spec.loader is None:
            raise RuntimeError("could not load the copied wrapper")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        return module

    def cleanup(self) -> None:
        shutil.rmtree(self.root, ignore_errors=True)


class WrapperContractTests(unittest.TestCase):
    vault: FakeVault
    module: ModuleType

    @classmethod
    def setUpClass(cls) -> None:
        cls.vault = FakeVault()
        cls.module = cls.vault.load_module()
        # Point the map lifecycle at a loopback port nothing listens on so the
        # tests are independent of a real dev server on 5173.
        cls.module.MAP_PORT = free_loopback_port()

    @classmethod
    def tearDownClass(cls) -> None:
        sys.modules.pop("vcg_control_under_test", None)
        cls.vault.cleanup()

    def run_cli(self, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-B", str(self.vault.wrapper), *args],
            cwd=tempfile.gettempdir(),
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", **(env or {})},
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )

    def test_vault_root_is_discovered_from_the_script_location(self) -> None:
        self.assertEqual(self.module.ROOT, self.vault.root)
        self.assertEqual(self.module.MAP_ROOT, self.vault.root / "9-System/Apps/veiled-chicago-map")

    def test_registry_matches_the_documented_contract(self) -> None:
        self.assertEqual(sorted(self.module.COMMAND_ACTIONS), sorted(COMMAND_ACTIONS))
        self.assertEqual(sorted(self.module.MAP_ACTIONS), sorted(MAP_ACTIONS))
        for action_id, (script, *flags) in COMMAND_ACTIONS.items():
            argv = self.module.COMMAND_ACTIONS[action_id].argv
            self.assertEqual(argv[0], "python3", action_id)
            self.assertEqual(argv[1], str(SCRIPTS_RELATIVE / script), action_id)
            self.assertEqual(list(argv[2:]), flags, action_id)
            self.assertTrue((self.vault.scripts / script).is_file(), f"missing contract stub for {action_id}")

    def test_every_command_action_passes_through_its_stub(self) -> None:
        for action_id in COMMAND_ACTIONS:
            with self.subTest(action=action_id):
                result = self.module.run_action(action_id, 30)
                self.assertTrue(result.ok, result.stderr)
                self.assertEqual(result.exit_code, 0)
                self.assertEqual(result.stderr, "")
                self.assertGreaterEqual(result.duration_ms, 0)
                payload = json.loads(result.stdout)
                self.assertTrue(payload["ok"])
                self.assertEqual(payload["findings"], [])
                self.assertEqual(payload["tool"], COMMAND_ACTIONS[action_id][0].removesuffix(".py"))

    def test_stub_flags_are_reflected_in_their_reports(self) -> None:
        links = json.loads(self.module.run_action("links-live", 30).stdout)
        self.assertEqual((links["scope"], links["strict"]), ("live", True))
        frontmatter = json.loads(self.module.run_action("frontmatter-live", 30).stdout)
        self.assertEqual((frontmatter["scope"], frontmatter["strict"]), ("live", True))

    def test_findings_become_attention_results(self) -> None:
        with mock.patch.dict(os.environ, {"VCG_STUB_FINDINGS": "2"}):
            for action_id in ("links-live", "frontmatter-live", "css-audit", "live-edge", "navigation"):
                with self.subTest(action=action_id):
                    result = self.module.run_action(action_id, 30)
                    self.assertFalse(result.ok)
                    self.assertEqual(result.exit_code, 1)
                    self.assertEqual(len(json.loads(result.stdout)["findings"]), 2)

    def test_children_inherit_the_environment_without_bytecode(self) -> None:
        action = self.module.CommandAction(
            "environment probe",
            (
                "python3",
                "-c",
                "import json, os; print(json.dumps({'probe': os.environ.get('VCG_TEST_PROBE'), 'dont_write': os.environ.get('PYTHONDONTWRITEBYTECODE')}))",
            ),
            timeout_seconds=10,
        )
        with mock.patch.dict(os.environ, {"VCG_TEST_PROBE": "kept", "PYTHONDONTWRITEBYTECODE": "parent"}):
            result = self.module.run_command("environment-probe", action, timeout_cap=10)
        self.assertTrue(result.ok, result.stderr)
        self.assertEqual(json.loads(result.stdout), {"probe": "kept", "dont_write": "1"})
        self.assertFalse(list(self.vault.scripts.glob("**/__pycache__")), "stubs must not leave bytecode in the vault")

    def test_timeouts_terminate_the_child_with_exit_124(self) -> None:
        action = self.module.CommandAction("sleeper", ("python3", "-c", "import time; time.sleep(30)"), timeout_seconds=1)
        result = self.module.run_command("sleeper", action, timeout_cap=1)
        self.assertFalse(result.ok)
        self.assertEqual(result.exit_code, 124)
        self.assertIn("timed out after 1 seconds", result.stderr)

    def test_unknown_action_is_rejected_in_process(self) -> None:
        result = self.module.run_action("rm -rf /", 30)
        self.assertFalse(result.ok)
        self.assertEqual(result.exit_code, 64)
        self.assertIn("Unknown allowlisted action", result.stderr)

    def test_map_lifecycle_fails_closed_without_a_map_app(self) -> None:
        status = self.module.run_action("map-status")
        self.assertTrue(status.ok)
        self.assertEqual(status.exit_code, 0)
        self.assertTrue(status.stdout.startswith("STOPPED"), status.stdout)

        start = self.module.run_action("map-start")
        self.assertFalse(start.ok)
        self.assertEqual(start.exit_code, 4)
        self.assertIn("Missing map package", start.stdout)
        self.assertFalse((self.vault.root / ".tmp/vcg-control/map-server.json").exists())

        stop = self.module.run_action("map-stop")
        self.assertTrue(stop.ok)
        self.assertEqual(stop.exit_code, 0)
        self.assertIn("already stopped", stop.stdout)

    def test_cli_list_json_enumerates_the_registry(self) -> None:
        completed = self.run_cli("list", "--json")
        self.assertEqual(completed.returncode, 0, completed.stderr)
        rows = json.loads(completed.stdout)
        self.assertEqual([row["id"] for row in rows], sorted(COMMAND_ACTIONS) + sorted(MAP_ACTIONS))
        self.assertEqual({row["kind"] for row in rows}, {"command", "map-lifecycle"})

    def test_cli_run_emits_the_json_envelope_the_plugin_validates(self) -> None:
        completed = self.run_cli("run", "css-audit", "--json", "--timeout-seconds", "20")
        self.assertEqual(completed.returncode, 0, completed.stderr)
        envelope = json.loads(completed.stdout)
        self.assertEqual(set(envelope), RESULT_FIELDS)
        self.assertEqual(envelope["action"], "css-audit")
        self.assertTrue(envelope["ok"])
        self.assertEqual(envelope["exit_code"], 0)
        self.assertEqual(json.loads(envelope["stdout"])["tool"], "audit_obsidian_css")

    def test_cli_run_propagates_attention_exit_codes(self) -> None:
        completed = self.run_cli("run", "live-edge", "--json", env={"VCG_STUB_FINDINGS": "1"})
        self.assertEqual(completed.returncode, 1)
        envelope = json.loads(completed.stdout)
        self.assertFalse(envelope["ok"])
        self.assertEqual(envelope["exit_code"], 1)

    def test_cli_rejects_unknown_actions_and_out_of_range_timeouts(self) -> None:
        unknown = self.run_cli("run", "rm -rf /", "--json")
        self.assertEqual(unknown.returncode, 2)
        self.assertIn("invalid choice", unknown.stderr)
        too_short = self.run_cli("run", "live-edge", "--timeout-seconds", "1")
        self.assertEqual(too_short.returncode, 1)
        self.assertIn("between 2 and 300", too_short.stderr)

    def test_stubs_accept_only_their_documented_flags(self) -> None:
        for stub in STUBS:
            with self.subTest(stub=stub):
                helped = subprocess.run(
                    [sys.executable, "-B", str(self.vault.scripts / stub), "--help"],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(helped.returncode, 0, helped.stderr)
                rejected = subprocess.run(
                    [sys.executable, "-B", str(self.vault.scripts / stub), "--not-a-real-flag"],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(rejected.returncode, 2)


if __name__ == "__main__":
    unittest.main()
