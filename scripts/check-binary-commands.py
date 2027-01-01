#!/usr/bin/env python3
"""Offline operator-command smoke test for an already compiled Fleet binary.

Usage: python3 scripts/check-binary-commands.py /absolute/path/to/fleet
This intentionally tests with no Node/npm PATH and outside the checkout.
It does not start services or contact providers.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def check(binary):
    with tempfile.TemporaryDirectory(prefix="fleet-binary-commands-") as home:
        env = {
            key: value for key, value in os.environ.items()
            if not key.startswith("FLEET_") and key not in {"NODE_OPTIONS", "NODE_PATH"}
        }
        env.update(HOME=home, FLEET_HOME=home + "/data", FLEET_ENV_FILE=home + "/backend.env", PATH="/nonexistent", FLEET_TOKEN="offline-smoke-token-" + "0" * 32)

        def run(args, data=None):
            return subprocess.run([binary, *args], input=data, text=True, capture_output=True,
                                  env=env, cwd=home, timeout=15)

        result = run(["browser", "--help"])
        assert result.returncode == 0 and "--consent-profile" in result.stdout, result.stderr
        key = "sk-or-offline-binary-smoke-key"
        result = run(["provider", "login", "openrouter", "api_key"], key)
        assert result.returncode == 0, result.stderr
        assert key not in result.stdout + result.stderr, "Credential echoed"
        settings = Path(home, "backend.env")
        assert "FLEET_PROVIDER=openrouter" in settings.read_text()
        assert settings.stat().st_mode & 0o777 == 0o600
        result = run(["provider", "status", "--json"])
        assert result.returncode == 0, result.stderr
        assert key not in result.stdout + result.stderr
        assert any(p["id"] == "openrouter" and p["credential"] == "api_key"
                   for p in json.loads(result.stdout)["providers"])
        source = Path(home, "pack-source")
        (source / "backend").mkdir(parents=True)
        manifest = {
            "schemaVersion": 1, "id": "binary-smoke", "version": "0.1.0",
            "title": "Offline smoke", "description": "Offline binary pack tooling test",
            "activation": "core", "compatibility": {"sdk": 1, "fleetApi": {"min": 1, "max": 1}, "piDurable": ">=1.12.0 <1.13.0"},
            "access": [], "runtime": {"backendEntry": "backend/index.mjs"},
            "components": {"extensions": [], "tools": [], "jobs": [], "ui": [], "triggers": []},
        }
        (source / "fleet-pack.json").write_text(json.dumps(manifest))
        (source / "backend/index.ts").write_text('import { value } from "./value"; export default { register() { return value; } };')
        (source / "backend/value.ts").write_text("export const value = 42;")
        result = run(["pack", "build", str(source), "--json"])
        assert result.returncode == 0, (result.stdout, result.stderr)
        built = json.loads(result.stdout)
        assert built["validation"]["static"]["status"] == "passed", built
        result = run(["pack", "validate", built["path"], "--json"])
        assert result.returncode == 0, (result.stdout, result.stderr)
        assert json.loads(result.stdout)["static"]["status"] == "passed"
        for args in [["device"], ["core"], ["network"], ["pack"], ["core", "pack"]]:
            result = run(args)
            assert result.returncode != 0 and "Usage:" in result.stderr, (args, result.stderr)
            assert "/$bunfs" not in result.stderr, "Expected a human-readable CLI error"
        # Exercise real compiled dispatch with a fake service manager only. Never
        # connect to the host user bus, start a backend, or use the live HOME.
        if sys.platform.startswith("linux") and not Path("/etc/systemd/system/meall-fleet-backend.service").exists():
            tools = Path(home, "tools")
            tools.mkdir()
            calls = Path(home, "systemctl.calls")
            manager = tools / "systemctl"
            manager.write_text("#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$FLEET_SMOKE_CALLS\"\nexit 0\n")
            manager.chmod(0o700)
            env.update(PATH=str(tools), XDG_CONFIG_HOME=home + "/config",
                       XDG_DATA_HOME=home + "/share", FLEET_SMOKE_CALLS=str(calls))
            unit = Path(home, "config/systemd/user/meall-fleet-backend.service")
            for action in ["install", "update", "start", "status", "restart", "stop", "uninstall"]:
                result = run(["service", "core", action])
                assert result.returncode == 0, (action, result.stdout, result.stderr)
                if action == "install":
                    text = unit.read_text()
                    assert f"ExecStart={binary} serve" in text, text
                    assert f"Environment=FLEET_HOME={home}/data" in text, text
            assert not unit.exists()
            logged = calls.read_text().splitlines()
            for action in ["enable", "start", "status", "restart", "stop"]:
                assert f"--user {action} meall-fleet-backend.service" in logged, logged
            assert "--user disable --now meall-fleet-backend.service" in logged, logged
            # Existing foreign ownership must be preserved without invoking tools.
            unit.parent.mkdir(parents=True, exist_ok=True)
            foreign = "[Service]\nExecStart=/other/fleet serve\n"
            unit.write_text(foreign)
            before = calls.read_text()
            for action in ["install", "update", "uninstall"]:
                result = run(["service", "core", action])
                assert result.returncode != 0 and "refusing" in result.stderr.lower(), (action, result.stderr)
                assert unit.read_text() == foreign
            assert calls.read_text() == before
            print("PASS: isolated binary core lifecycle and foreign ownership refusal; mocked systemctl only")
        print("PASS: binary operator dispatch, browser consent help, private provider login/status, local pack build/validate; no checkout or Node/npm PATH")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: check-binary-commands.py BINARY")
    check(str(Path(sys.argv[1]).resolve(strict=True)))
