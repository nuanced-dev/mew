"""Bind every release operation to one green public push on protected main."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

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
    require(isinstance(value, str) and re.fullmatch(r"(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}", value),
            "Expected a stable version")
    return tuple(map(int, value.split(".")))


def github(path):
    result = subprocess.run(["gh", "api", "repos/" + REPO + path], capture_output=True, timeout=40)
    if result.returncode != 0:
        # Keep URLs, draft IDs and any authentication diagnostics out of public logs.
        status = re.search(rb"HTTP ([45][0-9]{2})", result.stderr)
        resource = path.split("/")[1].split("?")[0]
        require(resource in ("actions", "branches", "compare", "environments", "releases", "rules", "tags"),
                "Unavailable GitHub release prerequisite")
        raise SystemExit("Cannot read GitHub " + resource + (" (HTTP " + status[1].decode() + ")" if status else ""))
    return json.loads(result.stdout)


def pages(api, path):
    for page in range(1, 21):
        rows = api(f"{path}?per_page=100&page={page}")
        require(isinstance(rows, list), "Unexpected release history")
        yield from rows
        if len(rows) < 100:
            return
    raise SystemExit("Release history truncated")


def project_version():
    candidate = json.loads(Path("package.json").read_bytes())["version"]
    manifests(candidate)
    return candidate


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
    notes(candidate)


# Original signing receipts verified both unpublished predecessors. Compare the
# complete identity and uploaded asset set without exposing the draft in logs.
PRESERVED = {
    "v0.1.4": "bf6db30dfc4dd251fd94f16d1aa7a2121e904caba8a91acdfeb1c4f1f7f841bf",
    "v0.1.5": "cbf6de89fc856a2c005551beb84163c6810f45a0a2a716f1b587995901553c89",
}


def preserved_digest(item):
    fields = ("id", "draft", "published_at", "prerelease", "tag_name", "target_commitish", "name", "body")
    asset_fields = ("id", "name", "digest", "size", "state")
    if not all(key in item for key in fields) or not isinstance(item.get("assets"), list):
        return None
    record = {key: item[key] for key in fields}
    record["assets"] = sorted([json.dumps([asset.get(key) for key in asset_fields])
                               for asset in item["assets"]])
    return hashlib.sha256(json.dumps(record, sort_keys=True).encode()).hexdigest()


def preserved(item):
    return (item.get("tag_name") in PRESERVED and item.get("draft") is True and
            item.get("published_at") is None and item.get("prerelease") is False and
            preserved_digest(item) == PRESERVED[item["tag_name"]])


def check_history(api, candidate, selected=None, *, published=False):
    drafts, releases, tags = [], [], []
    require("v" + candidate not in PRESERVED, "The superseded drafts cannot be selected")
    seen = set()
    recovery = candidate == "0.1.6"
    for item in pages(api, "/releases"):
        tag = item.get("tag_name")
        if tag in PRESERVED:
            require(version(candidate) > version(tag[1:]) and tag not in seen and preserved(item),
                    "Reconcile the preserved draft")
            seen.add(tag)
            continue
        if recovery:
            require(tag == "v" + candidate, "Unexpected competing release")
        if item["draft"]:
            drafts.append(item)
            continue
        if published and item["tag_name"] == "v" + candidate and not item["prerelease"]:
            releases.append(item)
            continue
        require(item["tag_name"] != "v" + candidate, "Release already exists")
        if not item["prerelease"] and re.fullmatch(r"v\d+\.\d+\.\d+", item["tag_name"]):
            require(version(item["tag_name"][1:]) < version(candidate), "Version does not upgrade every release")
    # The post-publication reader may only see public releases. All writers
    # must see both originals before signing, creating or promoting a draft.
    if recovery and (not published or seen):
        require(seen == set(PRESERVED), "Missing preserved draft")
    for item in pages(api, "/tags"):
        require("v" + item["name"].removeprefix("v") not in PRESERVED, "Unexpected tag for the preserved draft")
        if recovery:
            require(published and item["name"] == "v" + candidate, "Unexpected competing tag")
        if published and item["name"] == "v" + candidate:
            tags.append(item)
            continue
        if re.fullmatch(r"v?\d+\.\d+\.\d+", item["name"]):
            require(version(item["name"].removeprefix("v")) < version(candidate), "Newer or matching tag exists")
    if published:
        require(selected and not drafts and len(tags) == len(releases) == 1 and
                releases[0]["target_commitish"] == tags[0]["commit"]["sha"] == selected,
                "Published release or tag differs. Never move an existing tag.")
        return releases[0]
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


def check_source(api, revision, run_id, attempt):
    require(sha(revision) and all(re.fullmatch(r"[1-9][0-9]{0,17}", n) for n in (run_id, attempt)),
            "Invalid source run or attempt")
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


def trusted(env, workflow, event):
    revision = env["GITHUB_SHA"]
    require(env["GITHUB_REPOSITORY"] == REPO and env["GITHUB_EVENT_NAME"] == event and
            env["GITHUB_REF"] == "refs/heads/main" and sha(revision) and
            env["GITHUB_WORKFLOW_REF"] == REPO + "/.github/workflows/" + workflow + "@refs/heads/main" and
            env.get("GITHUB_RUN_ATTEMPT") == "1" and env.get("RUNNER_ENVIRONMENT") == "github-hosted" and
            env.get("GITHUB_WORKFLOW_SHA") == revision and env.get("GITHUB_REF_PROTECTED") == "true" and
            env.get("RUNNER_DEBUG") != "1" and env["MEW_RENDERER"] == "shared",
            "Use the protected main workflow on a fresh hosted runner")
    return revision


def admit(env, api=github, *, retain_draft=False):
    revision = trusted(env, "mac-release.yml", "workflow_dispatch")
    require(env["MEW_REVISION"] == revision and env["MEW_OPERATION"] == "signed-draft" and
            env.get("GITHUB_JOB") == "candidate" and not env.get("MEW_CANDIDATE_RUN"),
            "Only the current protected candidate can sign")
    branch = api("/branches/main")
    current_main(api, branch, revision, retain_draft)
    check_source(api, revision, env["MEW_SOURCE_RUN"], env["MEW_SOURCE_ATTEMPT"])
    protected(api, branch, env)
    check_history(api, env["MEW_RELEASE_VERSION"])


def check(*, retain_draft=False):
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == REVISION,
            "Checkout does not match the requested revision")
    manifests(VERSION)
    admit(os.environ, retain_draft=retain_draft)
    print("Checked public main, Mac source jobs, version and release history", REVISION, VERSION)


if __name__ == "__main__":
    if sys.argv[1:] == ["version"]:
        with open(os.environ["GITHUB_ENV"], "a") as output:
            print("MEW_RELEASE_VERSION=" + project_version(), file=output)
    else:
        check()
