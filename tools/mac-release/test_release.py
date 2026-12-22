"""Credential-free regression cases for the public release boundaries."""
from pathlib import Path
import tempfile
import unittest

import package
import policy
import sign


class Admission(unittest.TestCase):
    def setUp(self):
        sha = "7" * 40
        self.env = dict(MEW_REVISION=sha, GITHUB_SHA=sha, GITHUB_REPOSITORY=policy.REPO,
                        GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                        GITHUB_WORKFLOW_REF=policy.REPO + "/.github/workflows/mac-release.yml@refs/heads/main",
                        MEW_RENDERER="shared", MEW_RELEASE_VERSION="0.1.3", MEW_OPERATION="verify",
                        MEW_SOURCE_RUN="19", MEW_SOURCE_ATTEMPT="2", GITHUB_REF_PROTECTED="false")
        self.branch = {"commit": {"sha": sha}, "protected": False}
        self.run = dict(id=19, run_attempt=2, head_branch="main", event="push", head_sha=sha,
                        head_repository={"full_name": policy.REPO}, workflow_id=8,
                        status="completed", conclusion="success")
        self.jobs = [dict(self.run, name=name, run_id=19) for name in ("package", "shared")]
        self.releases = []
        self.tags = []
        self.api = {
            "/branches/main": self.branch, "/actions/runs/19": self.run,
            "/actions/workflows/mac.yml": dict(id=8, path=".github/workflows/mac.yml", state="active"),
            "/actions/runs/19/attempts/2/jobs?per_page=100": dict(total_count=2, jobs=self.jobs),
            "/releases?per_page=100&page=1": self.releases, "/tags?per_page=100&page=1": self.tags,
        }

    def rejects(self, **edits):
        with self.assertRaises(SystemExit):
            policy.admit(dict(self.env, **edits), self.api.__getitem__)

    def test_wrong_ref_attempt_and_mixed_jobs(self):
        policy.admit(self.env, self.api.__getitem__)
        self.rejects(GITHUB_EVENT_NAME="pull_request_target")
        self.rejects(GITHUB_REF="refs/tags/main")
        self.rejects(GITHUB_REPOSITORY="other/mew")
        self.rejects(MEW_SOURCE_RUN="../runs")
        self.rejects(MEW_REVISION="8" * 40)
        self.rejects(MEW_SOURCE_ATTEMPT="1")
        for key, value in [("event", "pull_request"), ("workflow_id", 7), ("conclusion", "failure")]:
            before = self.run[key]
            self.run[key] = value
            self.rejects()
            self.run[key] = before
        self.jobs[0]["run_attempt"] = 1
        self.rejects()
        self.jobs[0]["run_attempt"] = 2
        self.branch["commit"]["sha"] = "8" * 40
        self.rejects()

    def test_duplicate_release_or_version(self):
        self.releases.append(dict(draft=True, tag_name="v0.1.2"))
        self.rejects()
        self.releases.clear()
        self.tags.append(dict(name="v0.1.3"))
        self.rejects()
        self.tags[0]["name"] = "0.1.10"
        self.rejects()

    def test_signing_requires_protected_ref_environment_and_approval(self):
        self.env["MEW_OPERATION"] = "signed-draft"
        self.rejects()
        self.branch["protected"] = True
        self.rejects()
        self.env["GITHUB_REF_PROTECTED"] = "true"
        config = dict(can_admins_bypass=False, deployment_branch_policy=dict(protected_branches=False, custom_branch_policies=True),
                      protection_rules=[])
        self.api["/environments/desktop-release"] = config
        policies = dict(total_count=1, branch_policies=[dict(type="branch",name="main")])
        self.api["/environments/desktop-release/deployment-branch-policies"] = policies
        self.rejects()
        config["protection_rules"].append(dict(type="required_reviewers", reviewers=[{}]))
        policy.admit(self.env, self.api.__getitem__)
        self.rejects(RUNNER_DEBUG="1")
        config["can_admins_bypass"] = True
        self.rejects()
        config["can_admins_bypass"] = False
        policies["branch_policies"][0]["type"] = "tag"
        self.rejects()


class Integrity(unittest.TestCase):
    def test_incomplete_or_local_receipt(self):
        lock = {"revision": "6" * 40, "version": "0.1.2"}
        report = dict.fromkeys(package.DIGESTS, "1" * 64)
        report.update(revision="7"*40, name="mew", productName="Mew", version="0.1.3", renderer="shared",
                      main="boot.cjs", componentRevision=lock["revision"], componentVersion=lock["version"],
                      identifier="dev.nuanced.mew", rendererGeneration=1, localOnly=False, verificationOnly=False,
                      archiveVerified=True, orphanRejected=True, localFlagRejected=True, changedScriptRejected=True,
                      missingStylesRejected=True, restored=True, startup=dict.fromkeys(package.STARTUP, True))
        package.check_report(report, "7"*40, "0.1.3", lock)
        for changed in [dict(renderer="standalone"), dict(runtimeSha256=""), dict(verificationOnly=True),
                        dict(localOnly=True), dict(restored=False), dict(revision="8"*40),
                        dict(startup=dict(report["startup"], freshDocumentNonce=False))]:
            with self.assertRaises(SystemExit):
                package.check_report(dict(report, **changed), "7"*40, "0.1.3", lock)

    def test_transfer_rejects_substitution(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            package.materialize(root, {"Resources/app/ui/a.js": "YQ=="})
            previous = package.tree_hash(root)
            script = root / "Resources/app/ui/a.js"
            script.chmod(0o755)
            self.assertNotEqual(previous, package.tree_hash(root))
            for name in ("MacOS/Mew", "Resources/app/../bad", "Resources/app//bad", "/tmp/unexpected"):
                with self.assertRaises(SystemExit):
                    package.materialize(root, {name:"YQ=="})
            with self.assertRaises(SystemExit):
                sign.targets(root)


if __name__ == "__main__":
    unittest.main()
