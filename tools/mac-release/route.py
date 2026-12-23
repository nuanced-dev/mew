"""Select the reviewed build, or resume a completed signing job without signing again."""
import os
import re
import time

from policy import REPO, check_source, github, project_version, require, sha, trusted
from release import METADATA, git, intent, validate_preparation

# Public receipt issued before the single-command workflow. It can only be resumed.
FIRST = "77f3d4c8ca875726cd7c78424f0327883f1cb42c"
FIRST_RECEIPT = "7c6baeb2aedd9836ffb40b7528bbf491f84a494f7002b1be7124f4136ce4fed5"
# Only the reviewed status messages may change in the original packaging and
# draft tools while retaining this receipt. Neither file is a general control.
SUMMARY_EDITS = {
    "tools/mac-release/package.py": ("fc55ff4d414aa769ccb0ed1719f2aedd7db92ffa",
                                      "90210924a7d1665d6144f93f75ef4c98d94188b7"),
    "tools/mac-release/draft.py": ("16aeb4d39aba28c563d882c75c7d511eb8c8adb4",
                                    "66eebedbc74dd2cbc039f06ed2a7ba4a00126a8f"),
}
CONTROL = frozenset({
    ".github/workflows/cloud-integration.yml",
    ".github/workflows/mac.yml", ".github/workflows/mac-release.yml", ".github/workflows/mac-delivery.yml",
    ".agents/skills/mew-release/SKILL.md", "docs/mac-release.md", "docs/development.md", "tools/shared.md",
    *("tools/mac-release/" + name for name in (
        "release.py", "route.py", "handoff.py", "policy.py", "publish.py", "test_release.py", "test_delivery.py",
        "native.cts", "deployed.cts", "verify.py", "readers.cts", "test_probes.cts")),
})


def source_pin(head, candidate):
    require(sha(head) and git("rev-parse", "HEAD") == head, "Checkout does not match main")
    revision = git("log", "-1", "--format=%H", "--", *METADATA)
    require(sha(revision), "Cannot identify the version commit")
    if candidate == "0.1.4":
        require(revision == FIRST, "Keep the original signed 0.1.4 source")
    else:
        validate_preparation(revision, git("rev-parse", revision + "^"), candidate)
    # Walk every commit, not just the net diff. Even a reverted app change
    # or a merge is a new review boundary. Signing always requires exact HEAD.
    if head != revision:
        chain = git("rev-list", "--parents", "--reverse", revision + ".." + head).splitlines()
        previous = revision
        for row in chain:
            parts = row.split()
            require(len(parts) == 2 and parts[1] == previous, "Divergent release history")
            files = git("diff", "--no-renames", "--name-only", previous, parts[0]).splitlines()
            require(files, "Empty release control change")
            for path in set(files) - CONTROL:
                require(path in SUMMARY_EDITS and
                        tuple(git("ls-tree", ref, "--", path) for ref in (previous, parts[0])) ==
                        tuple(f"100644 blob {blob}\t{path}" for blob in SUMMARY_EDITS[path]),
                        "App source advanced. Do not promote a stale draft.")
            previous = parts[0]
        require(previous == head, "Incomplete release history")
    return revision


def runs(api, workflow, event, revision):
    require(sha(revision), "Invalid lookup revision")
    response = api(f"/actions/workflows/{workflow}/runs?branch=main&event={event}&head_sha={revision}&per_page=100")
    rows = response["workflow_runs"]
    require(len(rows) == response["total_count"], "Cannot establish complete workflow history")
    return rows


def source(api, revision, wait=False):
    for remaining in range(120 if wait else 1, 0, -1):
        rows = runs(api, "mac.yml", "push", revision)
        require(len(rows) <= 1, "Ambiguous Mac source checks")
        if rows and rows[0]["status"] == "completed":
            run, attempt = str(rows[0]["id"]), str(rows[0]["run_attempt"])
            check_source(api, revision, run, attempt)
            return run, attempt
        require(remaining > 1, "Exact push checks missing or still running")
        time.sleep(15)


def receipt(api, revision):
    name = f"mew-signed-{revision}-1"
    result = api("/actions/artifacts?name=" + name + "&per_page=100")
    rows = result["artifacts"]
    require(result["total_count"] == len(rows) <= 1, "Multiple signing receipts. Stop for reconciliation.")
    if not rows:
        return None
    record = rows[0]
    run = record["workflow_run"]
    require(record["name"] == name and not record["expired"] and run["head_sha"] == revision and
            run["head_branch"] == "main" and re.fullmatch("sha256:[0-9a-f]{64}", record["digest"]) and
            0 < record["size_in_bytes"] < 16384, "Invalid or expired signing receipt")
    if revision == FIRST:
        require(run["id"] == 51171175823 and record["id"] == 17596356738 and
                record["digest"] == "sha256:1dc4e97138256a4f6ee911c3f670166bfadb8d11d7b5b9e5b630cf67ac674a71",
                "Unexpected first signing receipt")
    return record


def unsigned(api, revision, current):
    for row in runs(api, "mac-release.yml", "workflow_dispatch", revision):
        if row["id"] == current:
            continue
        require(row["status"] == "completed" and row["run_attempt"] == 1,
                "Reconcile the existing release attempt")
        result = api(f"/actions/runs/{int(row['id'])}/attempts/1/jobs?per_page=100")
        require(len(result["jobs"]) == result["total_count"] and
                sum(job["name"] == "candidate" for job in result["jobs"]) == 1,
                "Incomplete prior release jobs")
        for job in result["jobs"]:
            if job["name"] == "candidate" and job["conclusion"] != "skipped":
                steps = [step for step in job["steps"] if step["name"].startswith("Sign, notarize")]
                require(len(steps) == 1 and steps[0]["conclusion"] == "skipped",
                        "Signing may have started. Preserve the draft and reconcile before retrying.")


def output(**fields):
    with open(os.environ["GITHUB_OUTPUT"], "a") as stream:
        for key, value in fields.items():
            require(re.fullmatch(r"[a-zA-Z0-9.:_-]+", str(value)), "Invalid workflow output")
            print(f"{key}={value}", file=stream)


def resolve(env, api=github, *, delivery=False):
    head = trusted(env, "mac-release.yml", "workflow_dispatch")
    branch = api("/branches/main")
    require(branch["protected"] and branch["commit"]["sha"] == head, "Review current protected main")
    candidate = project_version()
    revision = source_pin(head, candidate)
    if not delivery:
        resume = env["MEW_REQUEST"] == intent(head, candidate, True)
        require(resume or env["MEW_REQUEST"] == intent(head, candidate, False), "Release request does not match main")
    run, attempt = source(api, head, wait=not delivery)
    if head != revision:
        run, attempt = source(api, revision)
    record = receipt(api, revision)
    if record:
        require(delivery or resume, "Use --resume for checked assets")
    else:
        require(not delivery and revision == head and revision != FIRST,
                "Signed receipt absent. Never rebuild a retained candidate.")
        unsigned(api, revision, int(env["GITHUB_RUN_ID"]))
    require(api("/branches/main")["commit"]["sha"] == head, "Main changed during admission")
    return dict(version=candidate, revision=revision, run=run, attempt=attempt,
                candidate=record["workflow_run"]["id"] if record else "none",
                artifact=record["id"] if record else "none")


if __name__ == "__main__":
    pin = resolve(os.environ)
    output(**pin)
    print("Verified source", pin["revision"], "version", pin["version"], "push", pin["run"], "attempt",
          pin["attempt"], "signing run", pin["candidate"])
