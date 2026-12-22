"""Promote only an independently qualified draft. Never sign or rebuild here."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

from draft import TAG, assets, verify_release, verify_upload
from package import APP, PROOF, digest, read_json, runtime, tree_hash
from policy import REPO, REVISION, VERSION, check, github, require
from sign import DELIVERY, DMG, MANIFEST, ZIP, run

SIGNED = PROOF.with_name("signed.json")
FILES = (DMG, ZIP, MANIFEST, DELIVERY / "SHA256SUMS")
GATES = ("mew/native-migration", "mew/deployed-cloud")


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


def admit():
    require(os.environ.get("MEW_OPERATION") == "publish", "Explicit publication dispatch required")
    data = check()
    verify_release(data)
    completed = successful_candidate(github, REVISION, int(os.environ["MEW_CANDIDATE_RUN"]))
    return data, completed


def qualifications(status, revision, selected, archive, completed):
    # Only independent verifiers can write statuses. No job in this workflow has statuses: write.
    require(status["sha"] == revision and status["total_count"] == len(status["statuses"]),
            "Incomplete qualification results")
    for gate in GATES:
        latest = [s for s in status["statuses"] if s["context"] == gate]
        require(len(latest) == 1 and latest[0]["state"] == "success" and latest[0]["updated_at"] >= completed
                and latest[0]["description"] == f"run {selected} sha256 {archive}",
                "Missing, stale or failed qualification for " + gate)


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


def qualified():
    data, completed = admit()
    receipt = read_json(SIGNED)
    match_receipt(receipt, data, os.environ)
    qualifications(github(f"/commits/{REVISION}/status?per_page=100"), REVISION,
                   receipt["run"], receipt["assets"][ZIP.name], completed)
    return data, receipt


def download():
    data, receipt = qualified()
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
    require(github("/branches/main")["commit"]["sha"] == REVISION, "Main moved before publication")
    result = subprocess.run(["gh", "api", "--method", "PATCH", f"repos/{REPO}/releases/{int(data['id'])}",
                             "--input", "-"], input=json.dumps(dict(draft=False, target_commitish=REVISION,
                             tag_name=TAG, prerelease=False)).encode(), capture_output=True, timeout=90)
    require(result.returncode == 0, "Check GitHub before any retry. Publication result unknown.")
    saved = json.loads(result.stdout)
    verify_release(saved, published=True)
    verify_upload(saved, files, hashes)


def public():
    def fetch(url, file):
        run("public download", "/usr/bin/curl", "--disable", "-fsSL", "--proto", "=https",
            "--max-filesize", "536870912", "--max-time", "240", "-o", file, url, timeout=250)

    with TemporaryDirectory(dir="out") as tmp:
        folder = Path(tmp)
        for route in ["git/ref/tags/" + TAG, "releases/tags/" + TAG]:
            fetch(f"https://api.github.com/repos/{REPO}/" + route, folder / "record.json")
            data = read_json(folder / "record.json")
            if route.startswith("git/"):
                require(data["object"]["type"] == "commit" and data["object"]["sha"] == REVISION, "Wrong tag target")
            else:
                verify_release(data, published=True)
                require(data["id"] == read_json(SIGNED)["draft"], "Unexpected public release")
                verify_upload(data, *assets())
        for file in FILES:
            saved = folder / file.name
            fetch(f"https://github.com/{REPO}/releases/download/{TAG}/{file.name}", saved)
            require(digest(saved.read_bytes()) == read_json(SIGNED)["assets"][file.name], "Wrong public download")


if __name__ == "__main__":
    {"admit": admit, "download": download, "inspect": inspect, "publish": publish, "public": public}[sys.argv[1]]()
