"""The protected macOS job never runs the application or installs dependencies."""
import base64
from contextlib import contextmanager
import json
import os
from pathlib import Path
import plistlib
import re
import shlex
import subprocess
import tempfile

from package import APP, PAYLOAD, digest, read_json, runtime, tree_hash
from policy import ENVIRONMENT, REPO, REVISION, VERSION, require

DELIVERY = Path("out/delivery")
ZIP = DELIVERY / "Mew-mac-arm64.zip"
DMG = DELIVERY / "Mew-mac-arm64.dmg"
MANIFEST = DELIVERY / "mew-update.json"
CREDENTIALS = ("APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD", "APPLE_ID", "APPLE_PASSWORD",
               "APPLE_TEAM_ID", "KEYCHAIN_PASSWORD")


def run(step, *argv, timeout=180):
    # Exceptions from check_output can contain the command line. Suppress it and tool diagnostics.
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout,
                                env={k: os.environ[k] for k in ("HOME", "TMPDIR", "PATH") if k in os.environ})
    except (OSError, subprocess.TimeoutExpired):
        raise SystemExit("Could not complete " + step) from None
    require(result.returncode == 0, "Failed during " + step)
    return result.stdout if step == 'notarization' else result.stdout + result.stderr


def security(*argv):
    return run("temporary keychain setup or cleanup", "/usr/bin/security", *argv)


@contextmanager
def identity(folder, inputs):
    # Create a new local keychain for this job only. Never reuse login or an existing identity.
    keychain = folder / "candidate.keychain-db"
    password = inputs["KEYCHAIN_PASSWORD"]
    p12 = folder / "identity.p12"
    original = shlex.split(security("list-keychains", "-d", "user").decode())
    require(original, "Expected a disposable Mac runner")
    try:
        p12.write_bytes(base64.b64decode("".join(inputs["APPLE_CERTIFICATE"].split()), validate=True))
        security("create-keychain", "-p", password, keychain)
        security("set-keychain-settings", "-lut", "5400", keychain)
        security("unlock-keychain", "-p", password, keychain)
        security("list-keychains", "-d", "user", "-s", keychain, *original)
        security("import", p12, "-k", keychain, "-P", inputs["APPLE_CERTIFICATE_PASSWORD"],
                 "-T", "/usr/bin/codesign")
        p12.unlink()
        security("set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", password, keychain)
        found = security("find-identity", "-p", "codesigning", "-v", keychain).decode()
        matches = re.findall(r'([A-F0-9]{40}) "Developer ID Application: [^"\n]+ \(([A-Z0-9]{10})\)"', found)
        require(len(matches) == 1 and matches[0][1] == inputs["APPLE_TEAM_ID"], "Expected one approved Developer ID")
        run("notary authentication", "/usr/bin/xcrun", "notarytool", "store-credentials", "mew",
            "--keychain", keychain, "--apple-id", inputs["APPLE_ID"], "--team-id", inputs["APPLE_TEAM_ID"],
            "--password", inputs["APPLE_PASSWORD"], "--validate")
        yield keychain, matches[0][0]
    finally:
        if keychain.exists():
            try:
                security("list-keychains", "-d", "user", "-s", *original)
            finally:
                security("delete-keychain", keychain)


def targets(app):
    frameworks = app / "Contents/Frameworks"
    helpers = sorted(frameworks.glob("*.app"))
    bundles = sorted(frameworks.glob("*.framework"))
    require(len(helpers) == 4 and len(bundles) == 4, "Review the nested signing graph")
    binaries = []
    for file in frameworks.rglob("*"):
        if file.is_symlink() or not file.is_file():
            continue
        if file.suffix == ".dylib" or file.name in ("chrome_crashpad_handler", "app_shim_loader", "ShipIt"):
            binaries.append(file)
    require(len(binaries) == 5, "Review the framework signing graph")
    return sorted(binaries) + bundles + helpers + [app]


def sign(file, keychain, fingerprint, team, entitlements):
    args = ["/usr/bin/codesign", "--force", "--timestamp", "--keychain", keychain, "--sign", fingerprint]
    if file != DMG:
        args += ["--options", "runtime"]
    if file.suffix == ".app":
        args += ["--entitlements", entitlements]
    run("Developer ID signing", *args, file)
    requirement = ('=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
                   ' and certificate leaf[subject.OU] = "' + team + '"')
    if file == APP:
        requirement += ' and identifier "dev.nuanced.mew"'
    run("Developer ID validation", "/usr/bin/codesign", "--verify", "--strict", "-R", requirement, file)
    details = run("signature validation", "/usr/bin/codesign", "-dv", "--verbose=4", file)
    require(b"Timestamp=" in details and (file == DMG or b"(runtime)" in details),
            "Missing secure timestamp or hardened runtime")


def notarize(archive, target, keychain):
    response = run("notarization", "/usr/bin/xcrun", "notarytool", "submit", archive, "--wait", "--timeout", "30m",
                   "--keychain", keychain, "--keychain-profile", "mew", "--output-format", "json", timeout=2100)
    require(json.loads(response)["status"] == "Accepted", "Notarization was not accepted")
    run("stapling", "/usr/bin/xcrun", "stapler", "staple", target)
    run("staple validation", "/usr/bin/xcrun", "stapler", "validate", target)
    run("code verification", "/usr/bin/codesign", "--verify", "--deep", "--strict", target)
    flags = ["--type", "execute"] if target == APP else ["--type", "open", "--context", "context:primary-signature"]
    run("Gatekeeper assessment", "/usr/sbin/spctl", "--assess", *flags, target)


def archive(output):
    run("app archiving", "/usr/bin/ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", APP, output)


def assets():
    pkg = read_json(PAYLOAD / "package.json")
    manifest = {key: pkg[key] for key in ("version", "revision", "renderer", "rendererGeneration",
                                         "componentRevision", "componentVersion")}
    manifest.update(platform="darwin", arch="arm64", file=ZIP.name, size=ZIP.stat().st_size,
                    sha256=digest(ZIP.read_bytes()), runtimeSha256=runtime()["runtimeSha256"])
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n")
    (DELIVERY / "SHA256SUMS").write_text("".join(
        digest(file.read_bytes()) + "  " + file.name + "\n" for file in (DMG, ZIP, MANIFEST)))


def main():
    require(os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and os.environ.get("GITHUB_REPOSITORY") == REPO and os.environ.get("GITHUB_REF") == "refs/heads/main"
            and os.environ.get("GITHUB_REF_PROTECTED") == "true" and os.environ.get("GITHUB_SHA") == REVISION
            and os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch" and os.environ.get("RUNNER_DEBUG") != "1"
            and os.environ.get("MEW_OPERATION") == "signed-draft", "Signing is restricted to protected Actions")
    inputs = {k: os.environ.pop(k, "") for k in CREDENTIALS}
    require(all(inputs.values()) and re.fullmatch("[A-Z0-9]{10}", inputs["APPLE_TEAM_ID"]),
            "Missing or invalid signing inputs for " + ENVIRONMENT)
    require(tree_hash(APP) == os.environ["EXPECTED_BUNDLE"], "Unsigned app changed before signing")
    before = runtime()
    DELIVERY.mkdir()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as tmp:
        folder = Path(tmp)
        entitlements = folder / "runtime.plist"
        entitlements.write_bytes(plistlib.dumps({"com.apple.security.cs.allow-jit": True}))
        with identity(folder, inputs) as (keychain, cert):
            for target in targets(APP):
                sign(target, keychain, cert, inputs["APPLE_TEAM_ID"], entitlements)
            run("nested code validation", "/usr/bin/codesign", "--verify", "--deep", "--strict", APP)
            initial = folder / "initial.zip"
            archive(initial)
            notarize(initial, APP, keychain)
            require(runtime() == before, "Signing changed the application payload")
            archive(ZIP)
            disk = folder / "disk"
            disk.mkdir()
            run("disk staging", "/usr/bin/ditto", APP, disk / "Mew.app")
            require(tree_hash(disk / "Mew.app") == tree_hash(APP), "Disk image app differs")
            (disk / "Applications").symlink_to("/Applications")
            run("disk image creation", "/usr/bin/hdiutil", "create", "-volname", "Mew",
                "-srcfolder", disk, "-format", "UDZO", DMG, timeout=480)
            sign(DMG, keychain, cert, inputs["APPLE_TEAM_ID"], entitlements)
            notarize(DMG, DMG, keychain)
            run("disk image verification", "/usr/bin/hdiutil", "verify", DMG)
    assets()
    print("Developer ID, notarization, stapling and Gatekeeper passed", VERSION, REVISION)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("Signing stopped. No credentials or signing logs are retained.") from None
