"""Run the two independent post-signing checks on fresh, unprivileged Macs."""
from contextlib import contextmanager
import os
from pathlib import Path
import plistlib
import re
import secrets
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from package import APP, digest, read_json, tree_hash
from policy import REVISION, VERSION, require, trusted
from publish import FILES, GATES, SIGNED, binding
from handoff import RESULT
from sign import CREDENTIALS, run, security


def driver(name, *arguments, probe=None):
    allowed = ("HOME", "PATH", "TMPDIR", "RUNNER_TEMP", "RUNNER_ENVIRONMENT", "GITHUB_JOB",
               "GITHUB_REPOSITORY", "MEW_REVISION")
    env = {key: os.environ[key] for key in allowed if key in os.environ}
    if probe:
        env["MEW_CLOUD_PROBE"] = probe
    result = subprocess.run(["node", "tools/mac-release/" + name + ".cts", *arguments], env=env,
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=300)
    require(result.returncode == 0, f"Failed {name} " + (arguments[0] if arguments else "verification"))


def legacy_source(url, expected):
    require(url and expected, "Missing approved signed 0.1.1 fixture URL and SHA-256. Keep the draft.")
    require(re.fullmatch(r"https://(?:github\.com/nuanced-dev/mew/releases/download/v0\.1\.1|"
                         r"app\.nuanced\.dev(?:/[a-zA-Z0-9_-]+)*)/[a-zA-Z0-9._-]+\.zip", url) and
            re.fullmatch("[a-f0-9]{64}", expected), "Require an approved immutable public fixture and digest")


def legacy(folder):
    url, expected = (os.environ.get(name) for name in ("MEW_LEGACY_URL", "MEW_LEGACY_SHA256"))
    legacy_source(url, expected)
    archive = folder / "legacy.zip"
    run("legacy fixture download", "/usr/bin/curl", "--disable", "-fsSL", "--proto", "=https",
        "--proto-redir", "=https", "--max-filesize", "536870912", "--max-time", "240", "-o", archive, url,
        timeout=260)
    require(digest(archive.read_bytes()) == expected, "Wrong 0.1.1 archive")
    run("legacy extraction", "/usr/bin/ditto", "-xk", archive, folder)
    old = folder / "Mew.app"
    tree_hash(old)
    require(not old.is_symlink() and not (folder / "home").exists(), "Unexpected legacy archive")
    info = plistlib.loads((old / "Contents/Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == "dev.nuanced.mew" and info["CFBundleShortVersionString"] == "0.1.1" and
            info["CFBundleExecutable"] == "Mew", "Use the signed production 0.1.1")
    team = re.search(rb"(?m)^TeamIdentifier=([A-Z0-9]{10})$", run("signed identity", "/usr/bin/codesign", "-dv", APP))
    require(team, "Missing Developer ID")
    requirement = ('=identifier "dev.nuanced.mew" and anchor apple generic and '
                   'certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "'
                   + team[1].decode() + '"')
    run("legacy signature", "/usr/bin/codesign", "--verify", "--deep", "--strict", "-R", requirement, old)
    run("legacy notarization", "/usr/bin/xcrun", "stapler", "validate", old)
    run("legacy Gatekeeper", "/usr/sbin/spctl", "--assess", "--type", "execute", old)
    return old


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
        def use(current):
            security("list-keychains", "-d", "user", "-s", current)
            security("default-keychain", "-d", "user", "-s", current)
            security("unlock-keychain", "-p", passwords[current], current)
            for path in passwords:
                if path != current:
                    security("lock-keychain", path)
            paths = shlex.split(security("list-keychains", "-d", "user").decode())
            require([Path(path).resolve() for path in paths] == [current.resolve()], "Keychain isolation failed")
        yield use, *passwords
    finally:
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
        copy = legacy(folder)
        with keychains(folder) as (use, original, unavailable):
            use(original)
            driver("native", "seed", root)
            security("find-generic-password", "-s", "Mew Safe Storage", original)
            driver("native", "upgrade", root)
            end = time.monotonic() + 90
            plist = copy / "Contents/Info.plist"
            while time.monotonic() < end:
                if plist.is_file() and plistlib.loads(plist.read_bytes())["CFBundleShortVersionString"] == VERSION:
                    break
                time.sleep(1)
            require(tree_hash(copy) == receipt["signedBundleSha256"], "Squirrel did not install the signed ZIP")
            run("updated signature", "/usr/bin/codesign", "--verify", "--deep", "--strict", copy)
            before = records(folder)
            use(unavailable)
            driver("native", "denied", root)
            require(before == records(folder), "Unavailable Keychain modified the profile")
            use(original)
            for phase in ("restore", "restart", "signed-out"):
                driver("native", phase, root)
            require(tree_hash(copy) == receipt["signedBundleSha256"], "Application changed during migration")
    print("Signed 0.1.1 upgrade, Keychain isolation and recovery, drafts, restart, sign-out and rollback passed")


def main(job):
    trusted(os.environ, "mac-delivery.yml", "workflow_run")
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
        probe = os.environ.pop("MEW_CLOUD_PROBE", "")
        require(probe, "Missing the dedicated non-dispatch Cloud verification identity. Keep the draft.")
        driver("deployed", probe=probe)
        print("Personal Cloud, deployed destination checks, retries and access loss passed")
    with RESULT.open("x") as stream:
        print(binding(receipt), file=stream)


if __name__ == "__main__":
    try:
        if sys.argv[1] == "fixture":
            legacy_source(os.environ.get("MEW_LEGACY_URL"), os.environ.get("MEW_LEGACY_SHA256"))
        else:
            main(sys.argv[1])
    except Exception:
        raise SystemExit("Verification stopped. No account, service or Keychain diagnostics retained.") from None
