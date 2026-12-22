"""One authorized release request. All privileged work stays on GitHub Actions."""
import argparse
from datetime import date, timezone, datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess

from policy import REPO, check_history, github, pages, preserved, project_version, require, sha, version

METADATA = ("package.json", "package-lock.json", "RELEASE_NOTES.md")


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def next_patch(current):
    major, minor, patch = version(current)
    result = f"{major}.{minor}.{patch + 1}"
    version(result)
    return result


def metadata(files, candidate, bullets, day: date):
    require(1 <= len(bullets) <= 5 and len(set(bullets)) == len(bullets),
            "Provide one to five distinct public release notes")
    require(all(text == text.strip() and 8 <= len(text) <= 200 and text.isprintable() and
                not re.search(r"[@\x60<>]|://|[/~][\w.-]+/|!\[|^\W", text) for text in bullets),
            "Use short, plain, public user-facing sentences")
    result = {}
    for file in METADATA[:2]:
        data = json.loads(files[file])
        data["version"] = candidate
        if file == "package-lock.json":
            data["packages"][""]["version"] = candidate
        result[file] = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    title = "# Mew release notes\n\n"
    require(files[METADATA[2]].startswith(title), "Unexpected release notes heading")
    entry = f"## v{candidate} - {day.isoformat()}\n\n" + "".join(f"- {line}\n" for line in bullets)
    result[METADATA[2]] = title + entry + "\n" + files[METADATA[2]][len(title):]
    return result


def intent(head, candidate, resume):
    # A ref can advance between the local review and GitHub resolving the dispatch.
    require(sha(head), "Invalid reviewed tip")
    operation = "resume" if resume else "start"
    return hashlib.sha256(f"{REPO} {head} v{candidate} {operation}".encode()).hexdigest()


def active(api):
    for workflow in ("mac-release.yml", "mac-delivery.yml"):
        result = api(f"/actions/workflows/{workflow}/runs?branch=main&per_page=100")
        for run in result["workflow_runs"]:
            if run["status"] != "completed":
                return run["html_url"]


def branch(api):
    main = api("/branches/main")
    require(main["protected"] and sha(main["commit"]["sha"]), "Require protected main")
    return main["commit"]["sha"]


def check_predecessor(api, current):
    if current == "0.1.4":
        records = list(pages(api, "/releases"))
        require(len(records) == 1 and preserved(records[0]) and not list(pages(api, "/tags")),
                "Expected only the verified unpublished predecessor")
    else:
        require(api("/releases/latest")["tag_name"] == "v" + current,
                "Review the existing version first. Resume any pending release.")


def prepare(api, head, current, bullets):
    check_predecessor(api, current)
    candidate = next_patch(current)
    check_history(api, candidate)
    rules = api("/rules/branches/main")
    require(all(rule["type"] in ("deletion", "non_fast_forward") for rule in rules),
            "Follow the branch's required review process before release")
    if head == git("rev-parse", "HEAD"):
        files = {f: Path(f).read_text() for f in METADATA}
        updated = metadata(files, candidate, bullets, datetime.now(timezone.utc).date())
        for f, data in updated.items():
            Path(f).write_text(data)
        require(project_version() == candidate, "Prepared version mismatch")
        git("diff", "--check")
        git("commit", "--only", "-m", "Prepare Mew " + candidate, "--", *METADATA)
    # A rejected push can be retried only for the exact, already reviewed metadata.
    commit = git("rev-parse", "HEAD")
    validate_preparation(commit, head, candidate, bullets)
    require(head == branch(api), "Main advanced before push")
    git("push", "origin", "HEAD:refs/heads/main")
    return commit, candidate


def validate_preparation(commit, parent, candidate, expected=None):
    require(sha(commit) and sha(parent) and git("show", "-s", "--format=%P", commit) == parent and
            set(git("diff", "--name-only", parent, commit).splitlines()) == set(METADATA),
            "Only the reviewed release metadata can be pushed")
    def snapshot(ref):
        require(all(row.startswith("100644 blob ") for row in git("ls-tree", ref, "--", *METADATA).splitlines()),
                "Unexpected release file mode")
        return {f: subprocess.check_output(["git", "show", ref + ":" + f]).decode() for f in METADATA}
    before, after = snapshot(parent), snapshot(commit)
    lines = after[METADATA[2]].split("\n\n")
    day = date.fromisoformat(lines[1].split(" - ")[-1])
    notes = [line.removeprefix("- ") for line in lines[2].splitlines()]
    require((expected is None or notes == expected) and
            next_patch(json.loads(before[METADATA[0]])["version"]) == candidate and
            metadata(before, candidate, notes, day) == after,
            "Release metadata changed outside the reviewed patch")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resume", action="store_true", help="Resume the existing release without a version bump")
    parser.add_argument("notes", nargs="*", help="One quoted sentence per release note")
    args = parser.parse_args()
    require(args.resume != bool(args.notes), "Supply public notes for a new release or use --resume alone")
    require(not git("status", "--porcelain") and git("rev-parse", "--show-prefix") == "",
            "Start at the root of a clean checkout")
    require(git("remote", "get-url", "--push", "--all", "origin") in
            {f"{prefix}{REPO}{suffix}" for prefix in ("https://github.com/", "git@github.com:") for suffix in ("", ".git")},
            "Use the public Mew remote")
    running = active(github)
    if running:
        print("Release already underway", running)
        return
    head = branch(github)
    if args.resume:
        require(git("rev-parse", "HEAD") == head, "Review current public main before resuming")
        candidate = project_version()
    else:
        current = json.loads(git("show", head + ":package.json"))["version"]
        head, candidate = prepare(github, head, current, args.notes)
    require(git("rev-parse", "HEAD") == head == branch(github) and not git("status", "--porcelain"),
            "Reviewed checkout changed before dispatch")
    require(not active(github), "Follow the existing Mac release")
    pin = intent(head, candidate, args.resume)
    # Never retry an ambiguous POST. Inspect both workflow histories first.
    result = subprocess.run(["gh", "api", "--method", "POST",
                             f"repos/{REPO}/actions/workflows/mac-release.yml/dispatches",
                             "-f", "ref=main", "-f", "inputs[request]=" + pin], capture_output=True, timeout=60)
    require(result.returncode == 0, "Check Actions before any retry. Dispatch result unknown.")
    print("Requested Mew", candidate, head, f"https://github.com/{REPO}/actions/workflows/mac-release.yml")


if __name__ == "__main__":
    main()
