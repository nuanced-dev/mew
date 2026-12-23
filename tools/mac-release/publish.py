"""Promote only an independently qualified draft. Never sign or rebuild here."""
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from handoff import results
from draft import TAG, assets, verify_release, verify_upload
from package import APP, PROOF, digest, read_json, runtime, tree_hash
from policy import REPO, REVISION, VERSION, check_history, github, pages, protected, require
from route import FIRST, FIRST_RECEIPT, output, receipt as find_receipt, resolve
from sign import DELIVERY, DMG, MANIFEST, ZIP, run, targets

SIGNED = PROOF.with_name("signed.json")
FILES = (DMG, ZIP, MANIFEST, DELIVERY / "SHA256SUMS")
GATES = {"native-migration": "MEW_NATIVE", "signed-updater": "MEW_UPDATER"}


def successful_candidate(api, revision, selected):
    workflow = api("/actions/workflows/mac-release.yml")
    candidate = api(f"/actions/runs/{selected}")
    require(workflow["path"] == ".github/workflows/mac-release.yml" and workflow["state"] == "active"
            and candidate["id"] == selected and candidate["workflow_id"] == workflow["id"]
            and candidate["head_repository"]["full_name"] == REPO and candidate["event"] == "workflow_dispatch"
            and candidate["head_sha"] == revision and candidate["head_branch"] == "main"
            and candidate["run_attempt"] == 1 and candidate["status"] == "completed"
            and candidate["conclusion"] == "success", "Signed candidate failed or changed")
    result = api(f"/actions/runs/{selected}/attempts/1/jobs?per_page=100")
    jobs = {job["name"]: job for job in result["jobs"]}
    required = {"source", "build", "compatibility", "candidate"}
    require(len(jobs) == len(result["jobs"]) == result["total_count"] and required <= jobs.keys()
            and jobs.keys() <= required | {"publish"} and all(
                job["head_sha"] == revision and job["run_id"] == selected and job["run_attempt"] == 1
                and job["status"] == "completed" and job["conclusion"] == ("skipped" if key == "publish" else "success")
                for key, job in jobs.items()), "Incomplete candidate checks")
    return candidate["updated_at"]


def trigger(api, head, dispatch, signer):
    # workflow_run may have write access. Accept only the completed protected
    # release entry point. A resume must have skipped every signing job.
    if dispatch == signer:
        return
    row = api(f"/actions/runs/{dispatch}")
    workflow = api("/actions/workflows/mac-release.yml")
    require(row["workflow_id"] == workflow["id"] and row["id"] == dispatch and
            row["head_repository"]["full_name"] == REPO and row["head_branch"] == "main" and
            row["head_sha"] == head and row["event"] == "workflow_dispatch" and row["run_attempt"] == 1 and
            row["status"] == "completed" and row["conclusion"] == "success", "Untrusted resume trigger")
    result = api(f"/actions/runs/{dispatch}/attempts/1/jobs?per_page=100")
    expected = {"source": "success", "build": "skipped", "compatibility": "skipped", "candidate": "skipped"}
    require(len(result["jobs"]) == result["total_count"] == len(expected) and
            {j["name"]: j["conclusion"] for j in result["jobs"] if j["run_id"] == dispatch and
             j["head_sha"] == head and j["run_attempt"] == 1 and j["status"] == "completed"} == expected,
            "Expected a successful resume without another signing job")


def extract_receipt(archive, record, revision):
    require(len(archive) == record["size_in_bytes"] and "sha256:" + digest(archive) == record["digest"],
            "Signing artifact changed")
    with ZipFile(io.BytesIO(archive)) as bundle:
        require(bundle.namelist() == ["signed.json"] and bundle.getinfo("signed.json").file_size < 16384,
                "Unexpected signing receipt contents")
        raw = bundle.read("signed.json")
    require(revision != FIRST or digest(raw) == FIRST_RECEIPT, "First receipt changed")
    return raw


def read_receipt(api, pin):
    record = find_receipt(api, pin["revision"])
    require(record and record["id"] == pin["artifact"] and record["workflow_run"]["id"] == pin["candidate"],
            "Untrusted signed artifact")
    result = subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{int(record['id'])}/zip"],
                            capture_output=True, timeout=60)
    require(result.returncode == 0, "Cannot download signing receipt")
    raw = extract_receipt(result.stdout, record, pin["revision"])
    if SIGNED.exists():
        require(SIGNED.read_bytes() == raw, "Receipt changed after verification")
    else:
        SIGNED.parent.mkdir(parents=True, exist_ok=True)
        with SIGNED.open("xb") as stream:
            stream.write(raw)
    return json.loads(raw)


def signed_proof():
    env = os.environ
    pin = resolve(env, delivery=True)
    require(pin["revision"] == REVISION and pin["version"] == VERSION and
            pin["run"] == env["MEW_SOURCE_RUN"] and pin["attempt"] == env["MEW_SOURCE_ATTEMPT"] and
            pin["candidate"] == int(env["MEW_CANDIDATE_RUN"]), "Release selection changed")
    dispatch = int(env["MEW_TRIGGER"])
    require(dispatch != pin["candidate"] or env["GITHUB_SHA"] == REVISION, "Stale signing trigger")
    trigger(github, env["GITHUB_SHA"], dispatch, pin["candidate"])
    completed = successful_candidate(github, REVISION, pin["candidate"])
    receipt = read_receipt(github, pin)
    require(receipt["revision"] == REVISION and receipt["version"] == VERSION and
            receipt["sourceRun"] == int(pin["run"]) and receipt["sourceAttempt"] == int(pin["attempt"]) and
            receipt["run"] == pin["candidate"] and receipt["attempt"] == 1 and
            set(receipt["assets"]) == {f.name for f in FILES}, "Signing proof does not match this delivery")
    return receipt, completed


def admit():
    receipt, completed = signed_proof()
    env = os.environ
    data = github(f"/releases/{int(receipt['draft'])}")
    verify_release(data, published=not data["draft"])
    match_receipt(receipt, data, env)
    return data, receipt, completed


def binding(receipt):
    value = [receipt["revision"], receipt["version"], receipt["run"], receipt["assets"][ZIP.name]]
    return digest(json.dumps(value, separators=(",", ":")).encode())


def qualifications(jobs, env, receipt, completed):
    require(jobs["total_count"] == len(jobs["jobs"]), "Incomplete verification jobs")
    for name, key in GATES.items():
        rows = [j for j in jobs["jobs"] if j["name"] == name]
        require(len(rows) == 1 and env.get(key) == binding(receipt), "Missing or mismatched result for " + name)
        row = rows[0]
        require(row["head_sha"] == env["GITHUB_SHA"] and row["run_id"] == int(env["GITHUB_RUN_ID"])
                and row["run_attempt"] == 1 and row["status"] == "completed" and row["conclusion"] == "success"
                and row["started_at"] >= completed and any(step["name"] == "Verify " + name and
                    step["conclusion"] == "success" for step in row["steps"]),
                "Missing, stale or failed verification for " + name)


def match_receipt(receipt, data, env):
    hashes = receipt["assets"]
    require(receipt["revision"] == env["MEW_REVISION"] and receipt["version"] == env["MEW_RELEASE_VERSION"]
            and receipt["run"] == int(env["MEW_CANDIDATE_RUN"]) and receipt["attempt"] == 1
            and receipt["sourceRun"] == int(env["MEW_SOURCE_RUN"])
            and receipt["sourceAttempt"] == int(env["MEW_SOURCE_ATTEMPT"]) and receipt["draft"] == data["id"]
            and all(receipt[k] is True for k in ("developerID", "notarized", "stapled", "gatekeeper", "updaterVerified"))
            and set(hashes) == {p.name for p in FILES}
            and all(re.fullmatch("[0-9a-f]{64}", value) for value in hashes.values()),
            "Signed receipt does not match the selected draft")
    require(len(data["assets"]) == len(FILES) and {
        (a["name"], a["digest"], a["state"]) for a in data["assets"] if 0 < a["size"] <= 512 * 1024 * 1024
    } == {(name, "sha256:" + value, "uploaded") for name, value in hashes.items()},
            "Draft assets changed since signing")


def checked_draft():
    require(os.environ["GITHUB_JOB"] == "publish", "Publication requires the independent delivery workflow")
    data, receipt, completed = admit()
    protected(github, github("/branches/main"), os.environ)
    require(data["draft"] and check_history(github, VERSION, REVISION)["id"] == data["id"],
            "Expected a single unpublished candidate")
    return data, receipt, completed


def qualified(*, wait=False):
    data, receipt, completed = checked_draft()
    jobs, evidence = results(GATES, wait=wait)
    qualifications(jobs, {**os.environ, **evidence}, receipt, completed)
    return data, receipt


def ready():
    qualified(wait=True)
    output(ready="true")


def download():
    data, receipt, _ = checked_draft()
    DELIVERY.mkdir()
    for item in data["assets"]:
        file = DELIVERY / item["name"]
        with file.open("xb") as stream:
            result = subprocess.run(["gh", "api", f"repos/{REPO}/releases/assets/{int(item['id'])}",
                                     "-H", "Accept: application/octet-stream"],
                                    stdout=stream, stderr=subprocess.DEVNULL, timeout=240)
        require(result.returncode == 0 and digest(file.read_bytes()) == receipt["assets"][file.name],
                "Unexpected draft download")
    verify_upload(data, FILES, receipt["assets"])


def inspect():
    # Hash before extracting. Do not execute any code from the signed package.
    receipt = read_json(SIGNED)
    require({f.name: digest(f.read_bytes()) for f in FILES} == receipt["assets"], "Draft bytes changed")
    APP.parent.mkdir()
    run("ZIP extraction", "/usr/bin/ditto", "-xk", ZIP, APP.parent)
    require(tree_hash(APP) == receipt["signedBundleSha256"] and assets()[1] == receipt["assets"]
            and all(receipt[k] == v for k, v in runtime().items()), "Unexpected signed app")
    for target in targets(APP) + [DMG]:
        requirement = "=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
        if target == APP:
            requirement += ' and identifier "dev.nuanced.mew"'
        run("Developer ID verification", "/usr/bin/codesign", "--verify", "--strict", "-R", requirement, target)
        details = run("signature metadata", "/usr/bin/codesign", "-dv", "--verbose=4", target)
        require(b"Timestamp=" in details and (target == DMG or b"(runtime)" in details),
                "Missing timestamp or hardened runtime")
    for target in (APP, DMG):
        run("code verification", "/usr/bin/codesign", "--verify", "--deep", "--strict", target)
        run("staple validation", "/usr/bin/xcrun", "stapler", "validate", target)
        flags = ["--type", "execute"] if target == APP else ["--type", "open", "--context", "context:primary-signature"]
        run("Gatekeeper assessment", "/usr/sbin/spctl", "--assess", *flags, target)
    run("disk image verification", "/usr/bin/hdiutil", "verify", DMG)


def publish():
    files, hashes = assets()
    data, receipt = qualified()
    require(hashes == receipt["assets"], "Unverified assets")
    verify_upload(data, files, hashes)
    require(github("/branches/main")["commit"]["sha"] == os.environ["GITHUB_SHA"], "Main moved before publication")
    # Retain the explicit signed target without requesting a tag rename.
    result = subprocess.run(["gh", "api", "--method", "PATCH", f"repos/{REPO}/releases/{int(data['id'])}",
                             "--input", "-"], input=json.dumps(dict(draft=False, make_latest="true",
                             target_commitish=REVISION)).encode(), capture_output=True, timeout=90)
    if result.returncode:
        # Never emit raw API data or retry a write after an ambiguous response.
        status = re.search(rb"\(HTTP ([45][0-9]{2})\)", result.stderr)
        reason = "HTTP " + status[1].decode("ascii") if status else "no HTTP status"
        if b"Resource not accessible by integration" in result.stderr:
            reason += ", integration access denied"
        raise SystemExit(f"Publication result unknown ({reason}). Check GitHub before any retry.")
    saved = json.loads(result.stdout)
    verify_release(saved, published=True)
    verify_upload(saved, files, hashes)


def select():
    pin = resolve(os.environ, delivery=True)
    trigger(github, os.environ["GITHUB_SHA"], int(os.environ["MEW_TRIGGER"]), pin["candidate"])
    successful_candidate(github, pin["revision"], pin["candidate"])
    # Read the public listing here. Only the existing writer job may rely on
    # the complete draft listing. The pinned receipt supplies the draft ID.
    published = any(item["tag_name"] == "v" + pin["version"] and not item["draft"] for item in pages(github, "/releases"))
    output(**pin, published=str(published).lower())


def published():
    require(os.environ["GITHUB_JOB"] == "public", "Expected the anonymous verification job")
    data, _, _ = admit()
    require(not data["draft"] and check_history(github, VERSION, REVISION, published=True)["id"] == data["id"],
            "Expected the original published release")


def public():
    require(not os.environ.get("GH_TOKEN") and not os.environ.get("GITHUB_TOKEN"),
            "Public verification must run without credentials")
    def fetch(url, file):
        run("public download", "/usr/bin/curl", "--disable", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
            "--retry", "3", "--max-filesize", "536870912", "--max-time", "240", "-o", file, url, timeout=300)

    receipt = read_json(SIGNED)
    DELIVERY.mkdir()
    with TemporaryDirectory(dir="out") as tmp:
        folder = Path(tmp)
        for route in ["git/ref/tags/" + TAG, "releases/tags/" + TAG, "releases/latest"]:
            fetch(f"https://api.github.com/repos/{REPO}/" + route, folder / "record.json")
            data = read_json(folder / "record.json")
            if route.startswith("git/"):
                require(data["object"]["type"] == "commit" and data["object"]["sha"] == REVISION, "Wrong tag target")
            else:
                verify_release(data, published=True)
                match_receipt(receipt, data, os.environ)
        for file in FILES:
            fetch(f"https://github.com/{REPO}/releases/download/{TAG}/{file.name}", file)
            require(digest(file.read_bytes()) == receipt["assets"][file.name], "Wrong public download")
    inspect()
    verify_upload(data, *assets())
    print("Verified public Latest, tag, release, downloads, digests, signing, notarization and Gatekeeper")


if __name__ == "__main__":
    {"select": select, "proof": signed_proof, "download": download, "inspect": inspect, "ready": ready, "publish": publish,
     "published": published, "public": public}[sys.argv[1]]()
