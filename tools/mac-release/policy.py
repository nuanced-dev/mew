"""Admission checks shared by the read-only build and the protected draft job."""
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "nuanced-dev/mew"
ENVIRONMENT = "desktop-release"
VERSION = os.environ.get("MEW_RELEASE_VERSION", "")
REVISION = os.environ.get("MEW_REVISION", "")
BASELINE = "0.1.2"


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def sha(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{40}", value)


def version(value):
    require(isinstance(value, str) and re.fullmatch(r"(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}", value),
            "Expected a stable version")
    return tuple(map(int, value.split(".")))


def github(path):
    result = subprocess.run(["gh", "api", "repos/" + REPO + path], capture_output=True, timeout=40)
    require(result.returncode == 0, "Unable to verify the GitHub release prerequisites")
    return json.loads(result.stdout)


def pages(api, path):
    for page in range(1, 21):
        rows = api(f"{path}?per_page=100&page={page}")
        require(isinstance(rows, list), "Unexpected release history")
        yield from rows
        if len(rows) < 100:
            return
    raise SystemExit("Release history truncated")


def notes(candidate):
    text = Path("RELEASE_NOTES.md").read_text()
    entries = re.split(r"^## v([^ ]+) - \d{4}-\d{2}-\d{2}\s*$", text, flags=re.M)
    require(len(entries) >= 3 and entries[1] == candidate and entries[2].strip(), "Missing current release notes")
    return entries[2].strip()


def manifests(candidate):
    require(version(candidate) > version(BASELINE), "Mew must upgrade the pinned shared build")
    lock = json.loads(Path("package-lock.json").read_text())
    package = json.loads(Path("package.json").read_text())
    require(package["version"] == lock["version"] == lock["packages"][""]["version"] == candidate,
            "Release version mismatch")
    workflow = Path(".github/workflows/mac.yml").read_text()
    require(re.findall(r"^\s+MEW_RELEASE_VERSION: (\S+)$", workflow, re.M) == [candidate, candidate],
            "Source jobs must use the release version")
    notes(candidate)


def check_history(api, candidate):
    for item in pages(api, "/releases"):
        require(not item["draft"], "Resolve the existing draft before proceeding")
        require(item["tag_name"] != "v" + candidate, "Release already exists")
        if not item["prerelease"] and re.fullmatch(r"v\d+\.\d+\.\d+", item["tag_name"]):
            require(version(item["tag_name"][1:]) < version(candidate), "Version does not upgrade every release")
    for item in pages(api, "/tags"):
        if re.fullmatch(r"v?\d+\.\d+\.\d+", item["name"]):
            require(version(item["name"].removeprefix("v")) < version(candidate), "Newer or matching tag exists")


def protected(api, branch, env):
    require(branch["protected"] and env.get("GITHUB_REF_PROTECTED") == "true",
            "Signing requires protected main")
    require(env.get("RUNNER_DEBUG") != "1", "Disable runner debugging before signing")
    settings = api("/environments/" + ENVIRONMENT)
    require(settings.get("can_admins_bypass") is False, "Disable signing approval bypass")
    require(settings["deployment_branch_policy"] == {"protected_branches": False, "custom_branch_policies": True},
            "Use a main-only environment")
    policies = api("/environments/" + ENVIRONMENT + "/deployment-branch-policies")
    require(policies["total_count"] == 1 and
            [(p["type"], p["name"]) for p in policies["branch_policies"]] == [("branch", "main")],
            "Restrict signing to main, excluding tags")
    require(any(p["type"] == "required_reviewers" and p.get("reviewers") for p in settings["protection_rules"]),
            "Signing requires an environment reviewer")


def admit(env, api=github):
    revision = env["MEW_REVISION"]
    operation = env["MEW_OPERATION"]
    run_id = env["MEW_SOURCE_RUN"]
    attempt = env["MEW_SOURCE_ATTEMPT"]
    require(env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_EVENT_NAME"] == "workflow_dispatch" and
            env["GITHUB_REF"] == "refs/heads/main" and env["GITHUB_SHA"] == revision and sha(revision) and
            env["GITHUB_WORKFLOW_REF"] == REPO + "/.github/workflows/mac-release.yml@refs/heads/main",
            "Use the reviewed main release workflow and its exact revision")
    require(operation in ("verify", "signed-draft") and env["MEW_RENDERER"] == "shared",
            "Unsupported release operation")
    for number in [run_id, attempt]:
        require(re.fullmatch(r"[1-9][0-9]{0,17}", number), "Invalid source run or attempt")
    branch = api("/branches/main")
    require(branch["commit"]["sha"] == revision, "Public main moved. Review the new push first.")
    run = api("/actions/runs/" + run_id)
    workflow = api("/actions/workflows/mac.yml")
    require(workflow["state"] == "active" and workflow["path"] == ".github/workflows/mac.yml" and
            run["id"] == int(run_id) and run["run_attempt"] == int(attempt) and
            run["workflow_id"] == workflow["id"] and run["head_repository"]["full_name"] == REPO and
            run["event"] == "push" and run["head_branch"] == "main" and run["head_sha"] == revision and
            run["status"] == "completed" and run["conclusion"] == "success",
            "Require successful Mac source checks on this exact main push and attempt")
    response = api(f"/actions/runs/{run_id}/attempts/{attempt}/jobs?per_page=100")
    jobs = response["jobs"]
    require(response["total_count"] == len(jobs) == 2 and {j["name"] for j in jobs} == {"package", "shared"} and
            all(j["run_id"] == int(run_id) and j["run_attempt"] == int(attempt) and
                j["head_sha"] == revision and j["status"] == "completed" and
                j["conclusion"] == "success" for j in jobs), "Both Mac jobs must pass on the same attempt")
    check_history(api, env["MEW_RELEASE_VERSION"])
    if operation == "signed-draft":
        protected(api, branch, env)


def check():
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == REVISION,
            "Checkout does not match the requested revision")
    manifests(VERSION)
    admit(os.environ)
    print("Checked public main, Mac source jobs, version and release history", REVISION, VERSION)


if __name__ == "__main__":
    check()
