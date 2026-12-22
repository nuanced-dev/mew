"""Bind every release operation to one green public push on protected main."""
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "nuanced-dev/mew"
ENVIRONMENT = "desktop-release"
VERSION = os.environ.get("MEW_RELEASE_VERSION", "")
REVISION = os.environ.get("MEW_REVISION", "")
BASELINE = "0.1.3"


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


def check_history(api, candidate, selected=None):
    drafts = []
    for item in pages(api, "/releases"):
        if item["draft"]:
            drafts.append(item)
            continue
        require(item["tag_name"] != "v" + candidate, "Release already exists")
        if not item["prerelease"] and re.fullmatch(r"v\d+\.\d+\.\d+", item["tag_name"]):
            require(version(item["tag_name"][1:]) < version(candidate), "Version does not upgrade every release")
    for item in pages(api, "/tags"):
        if re.fullmatch(r"v?\d+\.\d+\.\d+", item["name"]):
            require(version(item["name"].removeprefix("v")) < version(candidate), "Newer or matching tag exists")
    if selected is None:
        require(not drafts, "Resolve the existing draft before proceeding")
        return
    require(len(drafts) == 1 and drafts[0]["target_commitish"] == selected and
            drafts[0]["tag_name"] == "v" + candidate, "Require the single matching draft")
    return drafts[0]


def protected(api, branch, env):
    require(branch["protected"] and env.get("GITHUB_REF_PROTECTED") == "true",
            "Signing requires protected main")
    require(env.get("RUNNER_DEBUG") != "1", "Disable runner debugging before signing")
    settings = api("/environments/" + ENVIRONMENT)
    require(settings.get("can_admins_bypass") is False, "Disable environment bypass")
    require(settings["deployment_branch_policy"] == {"protected_branches": False, "custom_branch_policies": True},
            "Use a main-only environment")
    policies = api("/environments/" + ENVIRONMENT + "/deployment-branch-policies")
    require(policies["total_count"] == 1 and
            [(p["type"], p["name"]) for p in policies["branch_policies"]] == [("branch", "main")],
            "Restrict signing to main, excluding tags")


def current_main(api, branch, revision, retaining):
    tip = branch["commit"]["sha"]
    if tip == revision:
        return
    # Retain signed bytes after a normal fast-forward. Never sign or publish a superseded tip.
    require(retaining and sha(tip), "Public main moved. Review the new push first.")
    comparison = api(f"/compare/{revision}...{tip}?per_page=1")
    require(comparison["status"] == "ahead" and comparison["ahead_by"] > 0 and comparison["behind_by"] == 0
            and comparison["base_commit"]["sha"] == comparison["merge_base_commit"]["sha"] == revision,
            "Cannot retain a draft from divergent history")


def admit(env, api=github, *, retain_draft=False):
    revision = env["MEW_REVISION"]
    operation = env["MEW_OPERATION"]
    run_id = env["MEW_SOURCE_RUN"]
    attempt = env["MEW_SOURCE_ATTEMPT"]
    require(env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_EVENT_NAME"] == "workflow_dispatch" and
            env["GITHUB_REF"] == "refs/heads/main" and env["GITHUB_SHA"] == revision and sha(revision) and
            env["GITHUB_WORKFLOW_REF"] == REPO + "/.github/workflows/mac-release.yml@refs/heads/main",
            "Use the reviewed main release workflow and its exact revision")
    require(operation in ("verify", "signed-draft", "publish") and env["MEW_RENDERER"] == "shared",
            "Unsupported release operation")
    require(not retain_draft or (operation == "signed-draft" and env.get("GITHUB_JOB") == "candidate"),
            "Only a completed signing step may retain a draft")
    if operation != "verify":
        require(env.get("GITHUB_RUN_ATTEMPT") == "1" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
                and env.get("GITHUB_WORKFLOW_SHA") == revision, "Use a new reviewed dispatch on a hosted runner")
    if operation == "publish":
        require(env.get("GITHUB_JOB") == "publish" and re.fullmatch(r"[1-9][0-9]{0,17}", env.get("MEW_CANDIDATE_RUN", "")),
                "Select a successful signed-draft run")
    else:
        require(not env.get("MEW_CANDIDATE_RUN"), "Only publication can select a draft")
    for number in [run_id, attempt]:
        require(re.fullmatch(r"[1-9][0-9]{0,17}", number), "Invalid source run or attempt")
    branch = api("/branches/main")
    require(branch["protected"] and env.get("GITHUB_REF_PROTECTED") == "true", "Require protected main")
    current_main(api, branch, revision, retain_draft)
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
    if operation != "verify":
        protected(api, branch, env)
    return check_history(api, env["MEW_RELEASE_VERSION"], revision if operation == "publish" else None)


def check(*, retain_draft=False):
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == REVISION,
            "Checkout does not match the requested revision")
    manifests(VERSION)
    draft = admit(os.environ, retain_draft=retain_draft)
    print("Checked public main, Mac source jobs, version and release history", REVISION, VERSION)
    return draft


if __name__ == "__main__":
    check()
