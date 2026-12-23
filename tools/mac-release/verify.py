"""Run the two independent post-signing checks on fresh, unprivileged Macs."""
import base64
from contextlib import contextmanager
import os
from pathlib import Path
import re
import secrets
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory

from package import APP, digest, read_json, tree_hash
from policy import REVISION, VERSION, require, trusted
from publish import FILES, GATES, SIGNED, binding
from handoff import RESULT
from sign import CREDENTIALS, run


def security(operation, *arguments):
    # Only fixed operation names may reach the log, never arguments or output.
    require(operation in {"list-keychains", "default-keychain", "create-keychain", "unlock-keychain",
                          "lock-keychain", "delete-keychain", "find-generic-password",
                          "add-generic-password", "set-generic-password-partition-list"},
            "Unexpected Keychain operation")
    return run("disposable Keychain " + operation, "/usr/bin/security", operation, *arguments)


def driver(name, *arguments):
    allowed = ("HOME", "PATH", "TMPDIR", "RUNNER_TEMP", "RUNNER_ENVIRONMENT", "GITHUB_JOB",
               "GITHUB_REPOSITORY", "MEW_REVISION")
    env = {key: os.environ[key] for key in allowed if key in os.environ}
    script = "test/mac-release.cts" if name == "archive" else "tools/mac-release/" + name + ".cts"
    label = name + (" " + arguments[0] if name == "native" else "")
    print("Checking " + label, flush=True)
    try:
        result = subprocess.run(["node", script, *arguments], env=env, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=120 if name == "native" else 300)
    except subprocess.TimeoutExpired as error:
        raise SystemExit(f"Timed out during {label}: {checkpoint(error.stdout)}") from None
    require(result.returncode == 0, f"Failed {label}: {checkpoint(result.stdout)}")


def checkpoint(output):
    # Never print arbitrary output from Electron, Playwright or the OS.
    stages = ("launch", "window", "identity", "profile", "preload", "fixture", "closing",
              "read", "drafts", "settings", "welcome")
    stages += tuple(f"{record}-{step}" for record in ("session", "document")
                    for step in ("availability", "encrypt", "decrypt", "persist"))
    allowed = {("native-check:" + stage).encode(): stage for stage in stages}
    lines = (output or b"").splitlines()
    stage = next((allowed[line] for line in reversed(lines) if line in allowed), "driver")
    for status in ("visible", "not-observed", "unknown"):
        if ("native-prompt:" + status).encode() in lines:
            return f"{stage}, SecurityAgent window {status}"
    return stage


def seed_storage(keychain, executable, unlock):
    details = run("verify test identity", "/usr/bin/codesign", "-dv", executable)
    team = re.search(rb"(?m)^TeamIdentifier=([A-Z0-9]{10})$", details)
    require(team, "Missing signing team on verified test executable")
    # Avoid first-use consent UI on headless Macs. Each newly created test
    # keychain has its own random Safe Storage item for this signed app only.
    password = base64.b64encode(secrets.token_bytes(16)).decode("ascii")
    security("add-generic-password", "-s", "Mew Safe Storage", "-a", "Mew",
             "-w", password, "-T", executable, keychain)
    # The creating CLI and the Developer ID app have different partitions.
    # Keep the executable ACL and restrict this one synthetic item to its team.
    security("set-generic-password-partition-list", "-s", "Mew Safe Storage", "-a", "Mew",
             "-S", "teamid:" + team[1].decode("ascii"), "-k", unlock, keychain)


def select_profile_keychain(home, current, *, migrated, inspect_only=False):
    # Electron uses a disposable preferences domain. Check the search list
    # and default there as well as in the runner's security session.
    env = dict(HOME=str(home), CFFIXED_USER_HOME=str(home), PATH="/usr/bin:/bin", TMPDIR=str(home.parent) + "/")
    def profile_security(*args):
        result = subprocess.run(["/usr/bin/security", *args], env=env, capture_output=True,
                                stdin=subprocess.DEVNULL, timeout=20)
        require(result.returncode == 0, "Disposable profile Keychain operation failed: " + args[0])
        return result.stdout.decode()
    for setting in ("list-keychains", "default-keychain"):
        if not inspect_only:
            profile_security(setting, "-d", "user", "-s", current)
        selected = shlex.split(profile_security(setting, "-d", "user"))
        reason = "empty" if not selected else "multiple" if len(selected) > 1 else "mismatch"
        require([Path(p).resolve() for p in selected] == [current.resolve()],
                f"Profile Keychain isolation failed ({setting}, {reason})")
    # Electron's Darwin Safe Storage patch copies the legacy account to
    # "<app> Key" and deletes the unsuffixed item on first successful use.
    account = "Mew Key" if migrated else "Mew"
    metadata = profile_security("find-generic-password", "-s", "Mew Safe Storage", "-a", account)
    source = re.search(r'(?m)^keychain: "([^"]+)"$', metadata)
    require(source and Path(source[1]).resolve() == current.resolve(), "Unexpected Safe Storage Keychain")


@contextmanager
def keychains(folder):
    # Never inspect a user's passwords or use the runner's login keychain.
    # Restrict the search list and default to the disposable keychain in use.
    previous = shlex.split(security("list-keychains", "-d", "user").decode())
    default = shlex.split(security("default-keychain", "-d", "user").decode())
    require(previous and len(default) == 1, "Expected a clean hosted Mac")
    passwords = {}
    try:
        for name in ("original", "unavailable"):
            path = folder / (name + ".keychain-db")
            require(not path.exists(), "Unexpected existing keychain")
            password = secrets.token_hex(24)
            security("create-keychain", "-p", password, path)
            passwords[path] = password
            security("unlock-keychain", "-p", password, path)
            seed_storage(path, folder / "Mew.app/Contents/MacOS/Mew", password)
        def use(current, *, migrated=False):
            # Lock the outgoing item while still selected. Make the incoming
            # Keychain searchable and unlock it before making it the default.
            print("Selecting disposable Keychain", flush=True)
            for path in passwords:
                if path != current:
                    security("lock-keychain", path)
            security("list-keychains", "-d", "user", "-s", current)
            security("unlock-keychain", "-p", passwords[current], current)
            security("default-keychain", "-d", "user", "-s", current)
            paths = shlex.split(security("list-keychains", "-d", "user").decode())
            require([Path(path).resolve() for path in paths] == [current.resolve()], "Keychain isolation failed")
            selected = shlex.split(security("default-keychain", "-d", "user").decode())
            require([Path(p).resolve() for p in selected] == [current.resolve()], "Unexpected default Keychain")
            select_profile_keychain(folder / "home", current, migrated=migrated)
        yield use, *passwords
    finally:
        print("Restoring runner Keychain selection", flush=True)
        security("list-keychains", "-d", "user", "-s", *previous)
        security("default-keychain", "-d", "user", "-s", *default)
        for path in passwords:
            security("delete-keychain", path)


def records(folder):
    files = {p.relative_to(folder): digest(p.read_bytes()) for p in (folder / "home").rglob("*.bin")
             if p.parent.name == "dev.nuanced.mew" and (p.name == "session.bin" or p.name.startswith("writing-"))}
    require(len(files) == 2, "Expected the paired account and document")
    return files


def native(receipt):
    driver("readers")
    with TemporaryDirectory(prefix="mew-upgrade-", dir=os.environ["RUNNER_TEMP"]) as root:
        folder = Path(root).resolve()
        copy = folder / "Mew.app"
        run("copy signed candidate", "/usr/bin/ditto", APP, copy)
        require(tree_hash(copy) == receipt["signedBundleSha256"], "Candidate copy changed")
        run("candidate signature", "/usr/bin/codesign", "--verify", "--deep", "--strict", copy)
        # Security stores the user search list under Library/Preferences.
        # These directories must exist before the first security invocation.
        for relative in ("home", "home/Library", "home/Library/Preferences", "home/Library/Keychains"):
            (folder / relative).mkdir(mode=0o700)
        with keychains(folder) as (use, original, unavailable):
            use(original)
            driver("native", "seed", root)
            print("Checking seeded item metadata", flush=True)
            # Observe the same domain Electron used without repairing drift.
            select_profile_keychain(folder / "home", original, migrated=True, inspect_only=True)
            before = records(folder)
            use(unavailable)
            driver("native", "denied", root)
            require(before == records(folder), "Unavailable Keychain modified the profile")
            use(original, migrated=True)
            for phase in ("restore", "restart", "signed-out"):
                driver("native", phase, root)
            require(tree_hash(copy) == receipt["signedBundleSha256"], "Application changed during migration")
    print("Signed profile migration, Keychain isolation and recovery, drafts, restart, sign-out and rollback passed")


def main(job):
    trusted(os.environ, "mac-release.yml", "workflow_dispatch")
    require(job in GATES and os.environ["GITHUB_JOB"] == job and os.environ["RUNNER_OS"] == "macOS" and
            os.environ["RUNNER_ARCH"] == "ARM64" and not any(os.environ.get(k) for k in
            (*CREDENTIALS, "GH_TOKEN", "GITHUB_TOKEN")), "Use an isolated verification job")
    receipt = read_json(SIGNED)
    require(receipt["revision"] == REVISION and receipt["version"] == VERSION and
            receipt["run"] == int(os.environ["MEW_CANDIDATE_RUN"]) and
            tree_hash(APP) == receipt["signedBundleSha256"] and
            receipt["assets"] == {file.name: digest(file.read_bytes()) for file in FILES},
            "Verification input changed")
    if job == "native-migration":
        native(receipt)
    else:
        driver("archive", "out/Mew-darwin-arm64", "--signed-archive")
        driver("readers")
    with RESULT.open("x") as stream:
        print(binding(receipt), file=stream)


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception:
        raise SystemExit("Verification stopped. No account, service or Keychain diagnostics retained.") from None
