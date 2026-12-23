"""Credential-free regression cases for the public release boundaries."""
from pathlib import Path
import tempfile
from unittest.mock import patch
import release
import unittest

import package
import policy
import publish
import sign
import test_delivery


class Admission(unittest.TestCase):
    def setUp(self):
        sha = "7" * 40
        self.env = dict(MEW_REVISION=sha, GITHUB_SHA=sha, GITHUB_REPOSITORY=policy.REPO,
                        GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                        GITHUB_WORKFLOW_REF=policy.REPO + "/.github/workflows/mac-release.yml@refs/heads/main",
                        MEW_RENDERER="shared", MEW_RELEASE_VERSION="0.1.7", MEW_OPERATION="signed-draft", GITHUB_JOB="candidate",
                        MEW_SOURCE_RUN="19", MEW_SOURCE_ATTEMPT="2", GITHUB_REF_PROTECTED="true",
                        GITHUB_WORKFLOW_SHA=sha, GITHUB_RUN_ATTEMPT="1", RUNNER_ENVIRONMENT="github-hosted")
        self.branch = {"commit": {"sha": sha}, "protected": True}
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
        self.signing()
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

    def test_preserved_predecessor_never_becomes_the_candidate(self):
        old = dict(id=11, draft=True, prerelease=False, published_at=None, tag_name="v0.1.4",
                   target_commitish="1" * 40, name="Mew 0.1.4", body="Earlier notes",
                   assets=[dict(id=i, name=str(i), state="uploaded", size=10, digest=str(i)*64) for i in range(4)])
        api = self.api.__getitem__
        second = dict(old, id=21, tag_name="v0.1.5", name="Mew 0.1.5", target_commitish="2"*40,
                      assets=[dict(asset, id=asset["id"]+10) for asset in old["assets"]])
        check = lambda: policy.check_history(api, "0.1.6")
        self.releases.extend([old, second])
        with self.assertRaises(SystemExit):
            check()
        pins = {item["tag_name"]: policy.preserved_digest(item) for item in self.releases}
        with patch.object(policy, "PRESERVED", pins):
            release.check_predecessor(api, "0.1.5")
            for item in (old, second):
                with self.assertRaises(SystemExit):
                    policy.check_history(api, item["tag_name"][1:], item["target_commitish"])
                self.releases.remove(item)
                with self.assertRaises(SystemExit):
                    release.check_predecessor(api, "0.1.5")
                self.releases.append(item)
            check()
            old["assets"].reverse()
            check()
            for obj, key, value in [(second, "id", 99), (second, "prerelease", True),
                                    (second["assets"][0], "digest", "altered"), (second, "draft", False),
                                    (second, "target_commitish", "4"*40), (old, "id", 12), (old, "draft", False), (old, "body", "Changed"),
                                    (old, "target_commitish", "2"*40), (old, "published_at", "today"),
                                    (old["assets"][0], "digest", "other"), (old["assets"][0], "id", 99),
                                    (old, "assets", old["assets"][:-1])]:
                original = obj[key]
                obj[key] = value
                with self.assertRaises(SystemExit):
                    check()
                obj[key] = original
            for tag in ("v0.1.4", "0.1.5", "v0.1.6", "v0.1.7"):
                self.tags.append(dict(name=tag))
                with self.assertRaises(SystemExit):
                    check()
                self.tags.clear()
            for draft in (True, False):
                self.releases.append(dict(second, tag_name="v0.1.7", draft=draft))
                with self.assertRaises(SystemExit):
                    check()
                self.releases.pop()
            self.releases.append(dict(old))
            with self.assertRaises(SystemExit):
                check()
            self.releases.pop()
            sha = "3" * 40
            new = dict(id=22, draft=True, tag_name="v0.1.6", target_commitish=sha, prerelease=False)
            self.releases.append(new)
            with self.assertRaises(SystemExit):
                check()
            self.assertIs(policy.check_history(api, "0.1.6", sha), new)
            new["draft"] = False
            self.tags.append(dict(name="v0.1.6", commit=dict(sha=sha)))
            self.assertIs(policy.check_history(api, "0.1.6", sha, published=True), new)
            # A read-only token can see only the published record.
            self.releases[:] = [new]
            self.assertIs(policy.check_history(api, "0.1.6", sha, published=True), new)
            self.releases.append(dict(old, tag_name="v0.1.2"))
            with self.assertRaises(SystemExit):
                policy.check_history(api, "0.1.6", sha, published=True)

    def test_duplicate_release_or_version(self):
        self.signing()
        with self.assertRaisesRegex(SystemExit, "must upgrade"):
            policy.manifests("0.1.3")
        self.releases.append(dict(draft=True, tag_name="v0.1.2"))
        self.rejects()
        self.releases.clear()
        self.tags.append(dict(name="v0.1.7"))
        self.rejects()
        self.tags[0]["name"] = "0.1.10"
        self.rejects()

    def signing(self):
        config = dict(can_admins_bypass=False, deployment_branch_policy=dict(protected_branches=False, custom_branch_policies=True),
                      protection_rules=[dict(type="branch_policy")])
        self.api["/environments/desktop-release"] = config
        policies = dict(total_count=1, branch_policies=[dict(type="branch",name="main")])
        self.api["/environments/desktop-release/deployment-branch-policies"] = policies
        return config, policies

    def test_unattended_signing_requires_dispatch_and_main_only_environment(self):
        config, policies = self.signing()
        policy.admit(self.env, self.api.__getitem__)
        self.rejects(RUNNER_DEBUG="1")
        self.rejects(GITHUB_REF_PROTECTED="false")
        self.rejects(GITHUB_EVENT_NAME="push")
        self.rejects(GITHUB_RUN_ATTEMPT="2")
        self.rejects(MEW_CANDIDATE_RUN="27")
        self.rejects(RUNNER_ENVIRONMENT="self-hosted")
        self.rejects(GITHUB_WORKFLOW_SHA="1" * 40)
        self.branch["protected"] = False
        self.rejects()
        self.branch["protected"] = True
        config["can_admins_bypass"] = True
        self.rejects()
        config["can_admins_bypass"] = False
        policies["branch_policies"][0]["type"] = "tag"
        self.rejects()

    def test_only_retain_an_already_signed_draft_on_a_fast_forward(self):
        self.signing()
        self.env["GITHUB_JOB"] = "candidate"
        sha = self.env["MEW_REVISION"]
        tip = self.branch["commit"]["sha"] = "9" * 40
        compare = dict(status="ahead", ahead_by=2, behind_by=0, base_commit=dict(sha=sha), merge_base_commit=dict(sha=sha))
        self.api[f"/compare/{sha}...{tip}?per_page=1"] = compare
        self.rejects()
        policy.admit(self.env, self.api.__getitem__, retain_draft=True)
        compare["merge_base_commit"]["sha"] = "2" * 40
        with self.assertRaises(SystemExit):
            policy.admit(self.env, self.api.__getitem__, retain_draft=True)
        self.env.update(GITHUB_JOB="publish", MEW_OPERATION="publish", MEW_CANDIDATE_RUN="27")
        self.rejects()
        with self.assertRaises(SystemExit):
            policy.admit(self.env, self.api.__getitem__, retain_draft=True)

    def test_publish_needs_one_matching_draft_and_current_main(self):
        self.signing()
        sha = self.env["MEW_REVISION"]
        check = lambda: policy.check_history(self.api.__getitem__, "0.1.7", sha)
        with self.assertRaises(SystemExit):
            check()
        draft = dict(draft=True, tag_name="v0.1.7", target_commitish=sha)
        self.releases.append(draft)
        self.assertEqual(check(), draft)
        self.rejects()
        self.rejects(GITHUB_JOB="publish", MEW_OPERATION="publish", MEW_CANDIDATE_RUN="27")
        self.releases.append(dict(draft))
        with self.assertRaises(SystemExit):
            check()
        self.releases.pop()
        draft["target_commitish"] = "9" * 40
        with self.assertRaises(SystemExit):
            check()

    def test_only_a_successful_complete_signing_run_can_be_promoted(self):
        sha = self.env["MEW_REVISION"]
        run = dict(self.run, id=27, event="workflow_dispatch", run_attempt=1, workflow_id=18, completed_at="2026-12-22T02:00:00Z")
        jobs = [dict(run, run_id=27, name=name) for name in ("source", "build", "compatibility", "candidate")]
        jobs.append(dict(run, run_id=27, name="publish", conclusion="skipped"))
        api = {"/actions/runs/27":run,
               "/actions/workflows/mac-release.yml":dict(id=18, path=".github/workflows/mac-release.yml", state="active"),
               "/actions/runs/27/attempts/1/jobs?per_page=100":dict(total_count=5,jobs=jobs)}
        self.assertEqual(publish.successful_candidate(api.__getitem__, sha, 27), run["completed_at"])
        for conclusion in ("failure", "cancelled"):
            run["conclusion"] = conclusion
            jobs[4]["conclusion"] = conclusion
            publish.successful_candidate(api.__getitem__, sha, 27)
        run.update(status="in_progress", conclusion=None)
        publish.successful_candidate(api.__getitem__, sha, 27, current=True)
        with self.assertRaises(SystemExit):
            publish.successful_candidate(api.__getitem__, sha, 27)
        run.update(status="completed", conclusion="success")
        for obj, key, value in [(run, "run_attempt", 2), (run, "conclusion", "neutral"), (run, "event", "push"),
                                (jobs[2], "conclusion", "failure"), (jobs[3], "conclusion", "skipped"),
                                (jobs[3], "head_sha", "8" * 40), (jobs[4], "name", "candidate")]:
            before = obj[key]
            obj[key] = value
            with self.assertRaises(SystemExit):
                publish.successful_candidate(api.__getitem__, sha, 27)
            obj[key] = before

    def test_independent_checks_are_bound_to_the_signed_archive(self):
        sha = self.env["MEW_REVISION"]
        stamp = "2026-12-22T02:00:00Z"
        receipt = dict(revision=sha,version="0.1.4",run=27,assets={"Mew-mac-arm64.zip": "1"*64})
        binding = publish.binding(receipt)
        env = dict(GITHUB_RUN_ID="31", GITHUB_SHA=sha, MEW_NATIVE=binding, MEW_UPDATER=binding)
        results = [dict(name=name, status="completed", conclusion="success", head_sha=sha, run_id=31, run_attempt=1,
                        started_at=stamp, steps=[dict(name="Verify "+name, conclusion="success")])
                   for name in publish.GATES]
        jobs = dict(total_count=2, jobs=results)
        check = lambda: publish.qualifications(jobs, env, receipt, stamp)
        check()
        for obj, key, value in [(env,"GITHUB_SHA","6"*40), (jobs,"total_count",3), (results[0],"conclusion","failure"),
                                (results[1],"status","pending"), (results[1],"started_at","2026-12-21T01:10:00Z"),
                                (results[0],"name","other"), (results[0],"run_id",27), (results[1],"run_attempt",2),
                                (results[1]["steps"][0],"conclusion","skipped"), (env,"MEW_NATIVE",""),
                                (env,"MEW_UPDATER","approved"), (receipt,"run",28), (receipt,"revision","6"*40),
                                (receipt["assets"],"Mew-mac-arm64.zip","2"*64)]:
            before = obj[key]
            obj[key] = value
            with self.assertRaises(SystemExit):
                check()
            obj[key] = before

    def test_receipt_rejects_replaced_or_added_assets(self):
        self.env["MEW_CANDIDATE_RUN"] = "27"
        names = {p.name:"1"*64 for p in publish.FILES}
        data = dict(id=5, assets=[dict(name=k, size=200, state="uploaded", digest="sha256:"+v) for k,v in names.items()])
        receipt = dict(revision=self.env["MEW_REVISION"], version=self.env["MEW_RELEASE_VERSION"], sourceRun=19, sourceAttempt=2, run=27,
                       attempt=1, draft=5, developerID=True, notarized=True, stapled=True, gatekeeper=True,
                       updaterVerified=True, assets=names)
        publish.match_receipt(receipt, data, self.env)
        for edit in [dict(draft=9), dict(run=22), dict(sourceAttempt=1), dict(notarized=False), dict(gatekeeper=False)]:
            with self.assertRaises(SystemExit):
                publish.match_receipt(dict(receipt, **edit), data, self.env)
        with self.assertRaises(SystemExit):
            publish.match_receipt(receipt, dict(data, assets=data["assets"]*2), self.env)
        with self.assertRaises(SystemExit):
            publish.match_receipt(receipt, dict(data, assets=data["assets"][:-1]), self.env)
        data["assets"][0]["digest"] = "sha256:" + "9"*64
        with self.assertRaises(SystemExit):
            publish.match_receipt(receipt, data, self.env)


class Integrity(unittest.TestCase):
    def test_incomplete_or_local_receipt(self):
        lock = {"revision": "6" * 40, "version": "0.1.2"}
        report = dict.fromkeys(package.DIGESTS, "1" * 64)
        report.update(revision="7"*40, name="mew", productName="Mew", version="0.1.4", renderer="shared",
                      main="boot.cjs", componentRevision=lock["revision"], componentVersion=lock["version"],
                      identifier="dev.nuanced.mew", rendererGeneration=1, localOnly=False, verificationOnly=False,
                      archiveVerified=True, orphanRejected=True, signOutVerified=True, localFlagRejected=True, changedScriptRejected=True,
                      missingStylesRejected=True, restored=True, startup=dict.fromkeys(package.STARTUP, True))
        package.check_report(report, "7"*40, "0.1.4", lock)
        for changed in [dict(renderer="standalone"), dict(runtimeSha256=""), dict(verificationOnly=True),
                        dict(localOnly=True), dict(signOutVerified=False), dict(restored=False), dict(revision="8"*40),
                        dict(startup=dict(report["startup"], freshDocumentNonce=False))]:
            with self.assertRaises(SystemExit):
                package.check_report(dict(report, **changed), "7"*40, "0.1.4", lock)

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


def load_tests(loader, suite, pattern):
    suite.addTests(loader.loadTestsFromModule(test_delivery))
    return suite


if __name__ == "__main__":
    unittest.main()
