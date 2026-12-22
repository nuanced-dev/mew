"""Negative tests for the release request, handoff and single publication."""
from datetime import date
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch
import zipfile

import package
import policy
import publish
import release
import route
import verify

HEAD = "a"*40
SOURCE = "b"*40


class Prepare(unittest.TestCase):
    def test_one_patch_one_notes_entry(self):
        current = policy.project_version()
        candidate = release.next_patch(current)
        files = {name: Path(name).read_text() for name in release.METADATA}
        updated = release.metadata(files, candidate, ["Keep a draft after a restart."], date(2026, 12, 22))
        self.assertEqual(set(files), set(updated))
        self.assertEqual(json.loads(updated["package.json"])["version"], candidate)
        lock = json.loads(updated["package-lock.json"])
        self.assertEqual(lock["version"], candidate)
        self.assertEqual(lock["packages"][""]["version"], candidate)
        self.assertEqual(updated["RELEASE_NOTES.md"].count("## v" + candidate + " - "), 1)
        self.assertTrue(updated["RELEASE_NOTES.md"].endswith(files["RELEASE_NOTES.md"].split("\n\n",1)[1]))
        for bad in [[], ["Bad"], ["Copy secrets\n## v1"], ["https://example.invalid/"], ["Same note."]*2]:
            with self.assertRaises(SystemExit):
                release.metadata(files,candidate,bad,date.today())
        self.assertNotEqual(release.intent(HEAD,current,True),release.intent(HEAD,current,False))
        self.assertNotEqual(release.intent(HEAD,current,True),release.intent(SOURCE,current,True))

    def test_busy_release_exits_without_a_second_dispatch(self):
        running = dict(status="in_progress",html_url="active")
        self.assertEqual(release.active(lambda _: {"workflow_runs":[running]}), "active")
        self.assertIsNone(release.active(lambda _: {"workflow_runs":[dict(running,status="completed")]}))

    def test_current_version_cannot_trigger_signing_again(self):
        with patch.object(route, "trusted", return_value=HEAD), patch.object(route,"source_pin",return_value=route.FIRST), \
             patch.object(route, "source", return_value=("20","1")), patch.object(route,"receipt",return_value=None), \
             patch.object(route, "unsigned") as sign:
            env = {"MEW_REQUEST":release.intent(HEAD,policy.project_version(),True)}
            with self.assertRaisesRegex(SystemExit,"Never rebuild"):
                route.resolve(env,lambda _: {"protected":True,"commit":{"sha":HEAD}})
            sign.assert_not_called()

    def test_only_linear_release_controls_can_follow_the_signed_pin(self):
        head = "3"*40
        parent = route.FIRST
        for history, files, ok in [
            (f"{head} {parent}", "tools/mac-release/release.py\n.github/workflows/mac-delivery.yml", True),
            (f"{head} {parent}", "main.cts", False),
            (f"{head} {parent}", "tools/mac-release/sign.py", False),
            (f"{head} {parent}", "package-lock.json", False),
            (f"{head} {parent} {SOURCE}", "tools/mac-release/policy.py", False),
            (f"{SOURCE} {parent}\n{head} {SOURCE}", "cloud.cts", False),
            (f"{SOURCE} {parent}", "tools/mac-release/policy.py", False)]:
            with patch.object(route, "git", side_effect=[head, parent, history, files]):
                if ok:
                    self.assertEqual(route.source_pin(head, "0.1.4"), parent)
                else:
                    with self.assertRaises(SystemExit):
                        route.source_pin(head, "0.1.4")

    def test_ci_lookup_fails_closed_and_rechecks_both_jobs(self):
        row = dict(id=31, run_attempt=2, status="completed")
        with patch.object(route,"runs",side_effect=[[],[row,row],[row]]), patch.object(route,"check_source") as match:
            for _ in range(2):
                with self.assertRaises(SystemExit):
                    route.source(None, HEAD)
            self.assertEqual(route.source(None,HEAD),("31","2"))
            match.assert_called_once_with(None,HEAD,"31","2")

    def test_never_repeat_an_uncertain_signing_step(self):
        job = dict(name="candidate",conclusion="failure",steps=[])
        prior = dict(id=8, status="completed", run_attempt=1)
        api = lambda _: dict(total_count=1, jobs=[job])
        with patch.object(route, "runs", return_value=[prior]):
            for outcome in ["success","cancelled","failure",None]:
                job["steps"] = [dict(name="Sign, notarize and staple",conclusion=outcome)] if outcome else []
                with self.assertRaises(SystemExit):
                    route.unsigned(api, HEAD, 9)
            job["steps"] = [dict(name="Sign, notarize and staple",conclusion="skipped")]
            route.unsigned(api,HEAD,9)


class Handoff(unittest.TestCase):
    def test_only_one_live_receipt(self):
        artifact = dict(name=f"mew-signed-{HEAD}-1", expired=False, size_in_bytes=700, digest="sha256:"+"2"*64,
                        workflow_run=dict(head_sha=HEAD, head_branch="main", id=22))
        def select(rows):
            return route.receipt(lambda _:dict(total_count=len(rows),artifacts=rows),HEAD)
        self.assertIsNone(select([]))
        self.assertEqual(select([artifact]), artifact)
        for invalid in [[artifact,artifact],[dict(artifact,expired=True)],[dict(artifact,name="unrelated")],
                        [dict(artifact,workflow_run=dict(artifact["workflow_run"],head_sha=SOURCE))]]:
            with self.assertRaises(SystemExit):
                select(invalid)

    def test_receipt_is_bound_to_the_exact_archive(self):
        for name in ("signed.json","../signed.json"):
            data = io.BytesIO()
            with zipfile.ZipFile(data,"w") as archive:
                archive.writestr(name,b"{}")
            zipped = data.getvalue()
            record = dict(size_in_bytes=len(zipped),digest="sha256:"+package.digest(zipped))
            if name == "signed.json":
                self.assertEqual(publish.extract_receipt(zipped,record,HEAD),b"{}")
            else:
                with self.assertRaises(SystemExit):
                    publish.extract_receipt(zipped,record,HEAD)
            for revision, raw in ((HEAD,zipped+b"x"),(route.FIRST,zipped)):
                with self.assertRaises(SystemExit):
                    publish.extract_receipt(raw,record,revision)

    def test_resume_requires_successful_dispatch_and_skipped_signer(self):
        run = dict(id=10,head_sha=HEAD,head_branch="main",event="workflow_dispatch",status="completed",
                   run_attempt=1,conclusion="success",head_repository={"full_name":policy.REPO},workflow_id=33)
        jobs = [dict(run,name=name,run_id=10,conclusion="success" if name=="source" else "skipped")
                for name in ("source","build","compatibility","candidate")]
        api = {"/actions/runs/10":run,"/actions/workflows/mac-release.yml":{"id":33},
               "/actions/runs/10/attempts/1/jobs?per_page=100":dict(total_count=4,jobs=jobs)}
        check = lambda: publish.trigger(api.__getitem__,HEAD,10,9)
        check()
        for item,key,change in [(run,"event","pull_request"),(run,"head_sha",SOURCE),(run,"workflow_id",12),
                                (run,"run_attempt",2),(run,"conclusion","failure"),(jobs[-1],"conclusion","success"),
                                (jobs[0],"conclusion","skipped"),(run["head_repository"],"full_name","other/mew")]:
            before = item[key]
            item[key] = change
            with self.assertRaises(SystemExit):
                check()
            item[key] = before

    def test_ambiguous_result_reconciles_against_the_original_tag(self):
        release_record = dict(draft=False,prerelease=False,tag_name="v1.2.3",target_commitish=SOURCE)
        records = [release_record]
        tags = [dict(name="v1.2.3",commit={"sha":SOURCE})]
        api = lambda path: records if path.startswith("/releases") else tags
        with self.assertRaises(SystemExit):
            policy.check_history(api,"1.2.3",SOURCE)
        verify_only = lambda: policy.check_history(api,"1.2.3",SOURCE,published=True)
        self.assertEqual(verify_only(), release_record)
        tags[0]["commit"]["sha"] = HEAD
        with self.assertRaises(SystemExit):
            verify_only()
        tags[0]["commit"]["sha"] = SOURCE
        tags.append(dict(name="v1.2.4",commit={"sha":HEAD}))
        with self.assertRaises(SystemExit):
            verify_only()

    def test_no_write_when_qualification_or_download_changes(self):
        with patch.object(publish,"assets",return_value=([],{})), patch.object(publish,"qualified") as gate, \
             patch.object(publish.subprocess,"run") as post:
            gate.side_effect = SystemExit("Missing qualification")
            with self.assertRaises(SystemExit):
                publish.publish()
            gate.side_effect = None
            gate.return_value = ({},{"assets":{"unexpected":"hash"}})
            with self.assertRaises(SystemExit):
                publish.publish()
            post.assert_not_called()

    def test_lost_response_never_retries_patch(self):
        with patch.object(publish,"assets",return_value=([],{})), \
             patch.object(publish,"qualified",return_value=({"id":8,"assets":[]},{"assets":{}})), \
             patch.object(publish,"github",return_value={"commit":{"sha":HEAD}}), \
             patch.dict(os.environ,GITHUB_SHA=HEAD), patch.object(publish.subprocess,"run") as post:
            post.return_value.returncode = 1
            with self.assertRaisesRegex(SystemExit,"result unknown"):
                publish.publish()
            post.assert_called_once()
            self.assertIn("PATCH",post.call_args.args[0])
            self.assertEqual(json.loads(post.call_args.kwargs["input"])["make_latest"],"true")

    def test_no_unsafe_profile_source(self):
        good = "https://github.com/nuanced-dev/mew/releases/download/v0.1.1/Mew-mac-arm64.zip"
        verify.legacy_source(good,"a"*64)
        for url in (None,"",good+"?token=value",good.replace("https","http"),good.replace("mew/","other/")):
            with self.assertRaises(SystemExit):
                verify.legacy_source(url,"a"*64)

    def test_signing_is_isolated_and_delivery_has_no_dispatch(self):
        signer = Path(".github/workflows/mac-release.yml").read_text()
        delivery = Path(".github/workflows/mac-delivery.yml").read_text()
        self.assertEqual(signer.count("environment: desktop-release"),1)
        self.assertNotIn("workflow_dispatch:",delivery)
        self.assertNotIn("  push:",signer+delivery)
        self.assertNotIn("statuses: write",signer+delivery)
        self.assertNotIn("actions: write",signer+delivery)
        self.assertEqual((signer+delivery).count("contents: write"),2)
        self.assertIn("needs: [select, native-migration, deployed-cloud]",delivery)
        self.assertIn("github.event.workflow_run.head_sha == github.sha",delivery)
        for name in verify.CREDENTIALS:
            self.assertNotIn(name,delivery)
            self.assertEqual(signer.count("secrets."+name+" "),1)
        for name in ("source_run:", "source_attempt:", "candidate_run:", "operation:", "revision:"):
            self.assertNotIn(name,signer)
        for line in (signer+delivery).splitlines():
            if "uses:" in line:
                self.assertRegex(line, r"uses: actions/[a-z-]+@[a-f0-9]{40} ")
