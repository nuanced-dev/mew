"""Compare two independent Mac builds and transport only public, non-native inputs."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from policy import REVISION, VERSION, require

APP = Path("out/Mew-darwin-arm64/Mew.app")
RESOURCES = APP / "Contents/Resources"
PAYLOAD = RESOURCES / "app"
TRANSFER = Path("out/transfer/resources.json")
PROOF = Path("out/proof/verification.json")
DIGESTS = ("bundleSha256", "runtimeSha256", "rendererSha256", "styleSha256", "executableSha256")
STARTUP = """preload startup mode signedOut readyToSignIn isolated renderer styles noFallback nonce host
             packaged hidden disposable profileGuard profileLocation freshDocumentNonce noErrors sessions
             releaseAssets sessionReview sessionDirectory""".split()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def read_json(file):
    return json.loads(Path(file).read_bytes())


def save(file, value):
    file.parent.mkdir(parents=True, exist_ok=True)
    with file.open("x") as stream:
        json.dump(value, stream, indent=2)
        stream.write("\n")


def tree_hash(root):
    # Match the package verifier's recursive, name-sorted inventory, including framework links.
    entries = []

    def visit(folder):
        for file in sorted(folder.iterdir()):
            name = file.relative_to(root).as_posix()
            if file.is_symlink():
                require(file.resolve(strict=True).is_relative_to(root.resolve()), "External framework link")
                entries.append([name, "link", os.readlink(file)])
            elif file.is_dir():
                visit(file)
            else:
                require(file.is_file(), "Unexpected bundle member")
                entries.append([name, file.stat().st_mode & 0o111, digest(file.read_bytes())])
    visit(root)
    return digest(json.dumps(entries, ensure_ascii=False, separators=(",", ":")).encode())


def check_report(report, revision, candidate, lock):
    require(report["revision"] == revision and report["version"] == candidate and
            report["componentRevision"] == lock["revision"] and report["componentVersion"] == lock["version"] and
            report["name"] == "mew" and report["productName"] == "Mew" and report["main"] == "boot.cjs" and
            report["identifier"] == "dev.nuanced.mew" and report["renderer"] == "shared" and
            report["rendererGeneration"] == 1 and report["localOnly"] is False and report["verificationOnly"] is False,
            "Not the shared release build")
    require(all(re.fullmatch("[0-9a-f]{64}", report[field]) for field in DIGESTS), "Incomplete source hashes")
    require(all(report["startup"][field] is True for field in STARTUP) and
            all(report[field] is True for field in ("archiveVerified", "orphanRejected", "signOutVerified", "localFlagRejected",
                                                     "changedScriptRejected", "missingStylesRejected", "restored")),
            "Packaged launch or recovery did not pass")


def runtime():
    manifest = PAYLOAD / "runtime-files.json"
    files = read_json(manifest)
    check = read_json(PAYLOAD / "package.json")
    receipt = read_json(PAYLOAD / "components.json")
    require(check["revision"] == receipt["revision"] == REVISION and check["version"] == VERSION and
            check["renderer"] == "shared" and check["localOnly"] is False and check["verificationOnly"] is False and
            receipt["package"] == read_json("tools/ui.lock.json") and receipt["diagrams"] is False and
            (RESOURCES / "REVISION").read_text() == REVISION + "\n", "Wrong production identity")
    actual = {}
    for path in PAYLOAD.rglob("*"):
        require(not path.is_symlink(), "Linked runtime file")
        if path.is_file() and path != manifest:
            actual[path.relative_to(PAYLOAD).as_posix()] = digest(path.read_bytes())
    require(actual == files and {"cloud.cjs", "local.cjs", "ui/sessions.js", "ui/run-review.js"} <= files.keys()
            and not files.keys() & {"loopback.cjs", "ui/review-project.js", "ui/review.js", "ui/review.css"},
            "Unreviewed runtime inventory")
    return dict(runtimeSha256=digest(manifest.read_bytes()), rendererSha256=files["ui/components.js"],
                styleSha256=files["ui/components.css"])


def checks():
    adapters = read_json("out/upgrade.json")
    sessions = json.loads(Path("out/sessions.log").read_text().strip().splitlines()[-1])
    docs = json.loads(Path("out/documents.log").read_text().strip().splitlines()[-1])
    require(all(r["revision"] == REVISION for r in (adapters, sessions, docs)), "Mixed package test results")
    require(adapters["previousVersions"] == ["0.1.2", "0.1.3"] and all(adapters[k] is True for k in
            ("personalCloud", "interruptedSend", "draftRecovery", "previousUpdater", "rollbackBlocked")),
            "Upgrade rehearsal failed")
    require(sessions["errors"] == [] and sessions["legacy"] and sessions["manualRetryAfterReload"] and
            sessions["duplicateMessages"] == 0 and sessions["accessCleared"] and
            sessions["agentRetry"]["duplicateInvocations"] == 0 and all(sessions["agentRetry"][k] is True for k in
            ("changedPinBeforeSendBlocked", "changedRunBlocked", "storageFailurePreservedId", "unchangedRequestReused")),
            "Destination or retry checks failed")
    require(docs["errors"] == [] and docs["hosts"] > 1 and docs["browsers"] > 1 and docs["storageFailureRecovered"]
            and docs["restored"] == ["comment", "suggestion reply"] and docs["signOutCleared"],
            "Document recovery checks failed")
    return dict(previousVersions=adapters["previousVersions"], personalCloud=True, destinationBinding=True, sessionRetry=True,
                legacyServer=True, permissionLoss=True, draftRecovery=True, documentRestart=True,
                interruptedSend=True, previousUpdater=True, rollbackBlocked=True)


def qualify():
    require(tree_hash(APP) == os.environ["EXPECTED_BUNDLE"], "Compatibility checks used a different package")
    save(PROOF.with_name("compatibility.json"),
         dict(revision=REVISION, bundleSha256=tree_hash(APP), simulated=checks(), nativeUpgrade=False,
              liveService=False, publicationEligible=False))


def transfer(app=APP, output=TRANSFER):
    # Public JS and assets only. Never upload a launchable app, profile or dependency cache.
    resources = app / "Contents/Resources"
    files = resources / "app/runtime-files.json"
    paths = [app / "Contents/Info.plist", resources / "Mew.icns", resources / "REVISION", files]
    paths.extend(resources / "app" / name for name in read_json(files))
    save(output, {p.relative_to(app / "Contents").as_posix(): base64.b64encode(p.read_bytes()).decode("ascii")
                  for p in paths})
    return digest(output.read_bytes())


def verify():
    report = read_json("out/packaged.json")
    require(report == read_json("out/source/shared-check.json"), "Build differs from the successful push")
    check_report(report, REVISION, VERSION, read_json("tools/ui.lock.json"))
    require(tree_hash(APP) == report["bundleSha256"] and all(report[k] == v for k, v in runtime().items()),
            "App changed during integration checks")
    record = {key: report[key] for key in (*DIGESTS, "componentVersion", "componentRevision", "renderer",
                                         "rendererGeneration", "identifier", "version", "revision", "notices")}
    record.update(sourceRun=int(os.environ["MEW_SOURCE_RUN"]), sourceAttempt=int(os.environ["MEW_SOURCE_ATTEMPT"]),
                  run=int(os.environ["GITHUB_RUN_ID"]), attempt=int(os.environ["GITHUB_RUN_ATTEMPT"]),
                  sourceTree=subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True).strip(),
                  verifiedAgainstPush=True, startup={key: True for key in STARTUP},
                  damagedAssetsRejected=True, recoveryVerified=True, signOutVerified=report["signOutVerified"],
                  signing=False, publicationEligible=False, installationEligible=False,
                  outstanding=["Developer ID and notarization", "native signed upgrade and legacy Keychain recovery",
                               "deployed shared destination and personal Cloud compatibility"])
    save(PROOF, record)
    with open(os.environ["GITHUB_OUTPUT"], "a") as outputs:
        print("bundle=" + report["bundleSha256"], file=outputs)
        if os.environ["MEW_OPERATION"] == "signed-draft":
            print("transfer=" + transfer(), file=outputs)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print("### Verified unsigned Mew", VERSION, file=summary)
        print("\nPublic revision", REVISION, "\n", file=summary)
        for key in DIGESTS:
            print("-", key, report[key], file=summary)
        print("\nPackaged startup, tamper rejection and recovery passed. Service and migration checks require "
              "separate qualification. Publication and installation remain blocked.", file=summary)


def materialize(contents, data):
    require(isinstance(data, dict) and len(data) <= 2000, "Invalid resource list")
    for name, encoded in data.items():
        require(name in {"Info.plist", "Resources/Mew.icns", "Resources/REVISION"} or
                (name.startswith("Resources/app/") and re.fullmatch(r"[\w./@+-]+", name, re.ASCII)
                 and not {"", ".", ".."}.intersection(name.split("/"))), "Unsafe resource path")
        file = contents / name
        file.parent.mkdir(parents=True, exist_ok=True)
        require(file.parent.resolve().is_relative_to(contents.resolve()), "External resource path")
        with file.open("wb" if name == "Info.plist" and not file.is_symlink() else "xb") as output:
            output.write(base64.b64decode(encoded, validate=True))


def restore():
    require(os.environ["MEW_OPERATION"] == "signed-draft" and not APP.exists() and
            TRANSFER.stat().st_size < 96 * 1024 * 1024 and
            digest(TRANSFER.read_bytes()) == os.environ["EXPECTED_TRANSFER"], "Invalid staging transfer")
    # No npm, app startup or executable artifact from another job on the signing runner.
    electron = read_json("package.json")["devDependencies"]["electron"]
    require(electron == "45.8.2", "Review the Electron signing input")
    url = f"https://github.com/electron/electron/releases/download/v{electron}/electron-v{electron}-darwin-arm64.zip"
    with tempfile.TemporaryDirectory(dir="out") as stage:
        archive = Path(stage) / "electron.zip"
        subprocess.run(["/usr/bin/curl", "--disable", "-fsSL", "--proto", "=https", "--max-time", "180",
                        "--max-filesize", "268435456", "-o", archive, url], check=True)
        require(digest(archive.read_bytes()) == "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
                "Unexpected Electron archive")
        subprocess.run(["/usr/bin/ditto", "-xk", archive, stage], check=True)
        APP.parent.mkdir(parents=True)
        (Path(stage) / "Electron.app").rename(APP)
        (APP / "Contents/MacOS/Electron").rename(APP / "Contents/MacOS/Mew")
        for name in ["default_app.asar", "electron.icns"]:
            (RESOURCES / name).unlink()
        for file in Path(stage).glob("LICENSE*"):
            shutil.copyfile(file, RESOURCES / file.name)
        materialize(APP / "Contents", read_json(TRANSFER))
    require(tree_hash(APP) == os.environ["EXPECTED_BUNDLE"], "Reconstructed candidate differs from the reviewed build")
    runtime()


if __name__ == "__main__":
    {"verify": verify, "restore": restore, "qualify": qualify}[sys.argv[1]]()
