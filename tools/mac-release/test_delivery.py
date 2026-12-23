"""Negative tests for the release request, handoff and single publication."""
from datetime import date
import io
import json
import os
from pathlib import Path
import subprocess
import textwrap
import unittest
from unittest.mock import patch
import zipfile

import handoff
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

    def test_retained_summary_edits_are_pinned_to_both_blobs(self):
        for path, pair in route.SUMMARY_EDITS.items():
            old, new = [f"100644 blob {blob}\t{path}" for blob in pair]
            for before, after in [(old, new), (old, old), (new, new), (old, new.replace("100644","120000"))]:
                with patch.object(route, "git", side_effect=[HEAD, route.FIRST, f"{HEAD} {route.FIRST}", path, before, after]):
                    if (before, after) == (old, new):
                        self.assertEqual(route.source_pin(HEAD, "0.1.4"),route.FIRST)
                    else:
                        with self.assertRaises(SystemExit):
                            route.source_pin(HEAD, "0.1.4")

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
            with self.assertRaises(SystemExit):
                route.unsigned(lambda _: dict(total_count=0, jobs=[]), HEAD, 9)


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
        run.update(status="in_progress", conclusion=None)
        api = {"/actions/runs/10":run,"/actions/workflows/mac-release.yml":{
                   "id":33,"path":".github/workflows/mac-release.yml","state":"active"},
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
        tag = tags.pop()
        with self.assertRaises(SystemExit):
            verify_only()
        tags.append(tag)
        records.clear()
        with self.assertRaises(SystemExit):
            verify_only()
        records.append(release_record)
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
            post.return_value.stderr = b"private data"
            with self.assertRaisesRegex(SystemExit, r"result unknown \(no HTTP status\)"):
                publish.publish()
            post.assert_called_once()
            self.assertIn("PATCH",post.call_args.args[0])
            self.assertEqual(json.loads(post.call_args.kwargs["input"]), {
                "draft":False, "make_latest":"true", "target_commitish":publish.REVISION})
            post.reset_mock()
            post.return_value.stderr = b"gh: Resource not accessible by integration (HTTP 403) private"
            with self.assertRaisesRegex(
                    SystemExit, r"^Publication result unknown \(HTTP 403, integration access denied\). Check GitHub before any retry[.]$"):
                publish.publish()
            post.assert_called_once()

    def test_storage_items_are_distinct_and_bound_to_the_test_app(self):
        executable = Path("fixture/Mew.app/Contents/MacOS/Mew")
        paths = [Path("original.keychain-db"), Path("unavailable.keychain-db")]
        with patch.object(verify, "security") as security, patch.object(
                verify, "run", return_value=b"TeamIdentifier=ABCDEFGHIJ"):
            for path in paths:
                verify.seed_storage(path, executable, "temporary")
        self.assertEqual(security.call_count, 4)
        first, second = (call.args for call in security.call_args_list[::2])
        for call, path in zip(security.call_args_list[1::2], paths):
            self.assertEqual(call.args, ("set-generic-password-partition-list", "-s", "Mew Safe Storage",
                                         "-a", "Mew", "-S", "teamid:ABCDEFGHIJ", "-k", "temporary", path))
        self.assertNotEqual(first[6], second[6])
        for args, path in zip((first, second), paths):
            self.assertEqual(args[:6], ("add-generic-password","-s","Mew Safe Storage","-a","Mew","-w"))
            self.assertEqual(args[7:], ("-T", executable, path))

    def test_keychain_switch_locks_before_exclusion_and_unlocks_before_default(self):
        folder = Path("fixture").resolve()
        locked = set()
        selected = ["initial"]
        def command(operation, *args):
            if operation == "lock-keychain":
                self.assertIn(args[-1], selected)
                locked.add(args[-1])
            elif operation == "unlock-keychain":
                locked.discard(args[-1])
            elif operation == "list-keychains" and "-s" in args:
                selected[:] = args[3:]
            elif operation == "default-keychain" and "-s" in args:
                self.assertNotIn(args[-1], locked)
            return " ".join(f'"{path}"' for path in selected).encode()
        with patch.object(verify, "security", side_effect=command), patch.object(
                verify, "seed_storage"), patch.object(verify, "select_profile_keychain"):
            with verify.keychains(folder) as (use, original, other):
                selected[:] = [original, other]
                for active, inactive in ((original, other), (other, original), (original, other)):
                    use(active)
                    self.assertEqual(locked, {inactive})
                    self.assertEqual(selected, [active])
        self.assertEqual(selected, ["initial"])

    def test_profile_rejects_an_extra_keychain(self):
        home = Path("fixture/home").resolve()
        key = home.parent / "original.keychain-db"
        with patch.object(verify.subprocess, "run") as command:
            command.return_value.returncode = 0
            command.return_value.stdout = f'"{key}" "unexpected.keychain-db"'.encode()
            with self.assertRaisesRegex(SystemExit, "Profile Keychain isolation failed"):
                verify.select_profile_keychain(home, key, migrated=False)
            self.assertEqual(command.call_args.kwargs["env"]["CFFIXED_USER_HOME"], str(home))

    def test_post_seed_checks_profile_without_reselecting_or_reading_secrets(self):
        home = Path("fixture/home").resolve()
        key = home.parent / "original.keychain-db"
        with patch.object(verify.subprocess, "run") as command:
            command.return_value.returncode = 0
            def response(args, **kwargs):
                value = f'keychain: "{key}"' if args[1] == "find-generic-password" else f'"{key}"'
                return verify.subprocess.CompletedProcess(args, 0, stdout=value.encode())
            command.side_effect = response
            verify.select_profile_keychain(home, key, migrated=True, inspect_only=True)
            self.assertEqual([call.args[0][1:] for call in command.call_args_list], [
                ["list-keychains", "-d", "user"], ["default-keychain", "-d", "user"],
                ["find-generic-password", "-s", "Mew Safe Storage", "-a", "Mew Key"]])
            for call in command.call_args_list:
                self.assertEqual(call.kwargs["env"]["CFFIXED_USER_HOME"], str(home))
            command.side_effect = None
            command.return_value.stdout = b'"other.keychain-db"'
            with self.assertRaisesRegex(SystemExit, "Profile Keychain isolation failed"):
                verify.select_profile_keychain(home, key, migrated=True, inspect_only=True)

    def test_native_timeout_reports_only_fixed_checkpoints(self):
        diagnostic = b"private data\nnative-check:launch\nnative-check:profile\nnative-check:private data"
        timeout = verify.subprocess.TimeoutExpired(["node"], 120, output=diagnostic)
        with patch.object(verify.subprocess, "run", side_effect=timeout):
            with self.assertRaisesRegex(SystemExit, "^Timed out during native seed: profile$"):
                verify.driver("native", "seed", "/private/profile")
        self.assertEqual(verify.checkpoint(None), "driver")
        for record in ("session","document"):
            for operation in ("availability","encrypt","decrypt","persist"):
                stage = record + "-" + operation
                data = diagnostic + b"\nnative-check:" + stage.encode() + b"\nnative-prompt:private data"
                self.assertEqual(verify.checkpoint(data),stage)
                self.assertEqual(verify.checkpoint(data + b"\nnative-prompt:visible"),
                                 stage + ", SecurityAgent window visible")

    def test_completion_requires_every_expected_job_and_public_step(self):
        workflow = Path(".github/workflows/mac-release.yml").read_text()
        final = workflow.split("\n  complete:\n")[1]
        script = textwrap.dedent(final.split("        run: |\n")[1])
        names = final.split("needs: [")[1].split("]")[0].split(", ")

        def passes():
            env = dict(os.environ, JOBS=json.dumps(jobs), RUN="10", ATTEMPT="1")
            result = subprocess.run(["bash", "-eo", "pipefail", "-c", script], env=env, capture_output=True)
            self.assertIn(result.returncode, (0, 1), result.stderr)
            return result.returncode == 0

        for resume, published in [(False, False), (True, False), (True, True)]:
            jobs = {name: dict(result="success", outputs={}) for name in names}
            jobs["source"]["outputs"] = dict(candidate="9" if resume else "none", version="1.2.3")
            jobs["select"]["outputs"] = dict(candidate="9" if resume else "10", version="1.2.3",
                                             published=str(published).lower())
            if resume:
                for name in ("build", "compatibility", "candidate"):
                    jobs[name]["result"] = "skipped"
            if published:
                for name in ("native-migration", "signed-updater", "publish"):
                    jobs[name]["result"] = "skipped"
            else:
                jobs["publish"]["outputs"]["promoted"] = "success"
            jobs["public"]["outputs"]["verified"] = "success"
            self.assertTrue(passes())
            for name, job in jobs.items():
                for result in {"failure", "skipped", "cancelled", "success"} - {job["result"]}:
                    with patch.dict(job, result=result):
                        self.assertFalse(passes(), (resume, published, name, result))
            for name in ("public", "publish") if not published else ("public",):
                with patch.dict(jobs[name], outputs={}):
                    self.assertFalse(passes())
            with patch.dict(jobs["select"]["outputs"], version="1.2.4"):
                self.assertFalse(passes())

    def test_delivery_is_independent_of_external_fixtures(self):
        delivery = Path(".github/workflows/mac-release.yml").read_text()
        optional = Path(".github/workflows/cloud-integration.yml").read_text()
        self.assertEqual(publish.GATES, {"native-migration":"MEW_NATIVE", "signed-updater":"MEW_UPDATER"})
        for marker in ("MEW_LEGACY_", "MEW_CLOUD_PROBE", "deployed-cloud"):
            self.assertNotIn(marker, delivery)
        self.assertIn("on: workflow_dispatch", optional)
        self.assertIn("github.ref_protected", optional)
        self.assertIn("secrets.MEW_CLOUD_PROBE", optional)
        self.assertNotIn("write", optional)
        self.assertNotIn("publish.py", optional)

    def test_signing_is_isolated_and_delivery_has_no_dispatch(self):
        signer = Path(".github/workflows/mac-release.yml").read_text()
        self.assertFalse(Path(".github/workflows/mac-delivery.yml").exists())
        self.assertNotIn("workflow_run:", signer)
        signer, delivery = signer.split("\n  select:\n")
        self.assertEqual(signer.count("workflow_dispatch:"), 1)
        self.assertEqual(signer.count("environment: desktop-release"),1)
        self.assertNotIn("workflow_dispatch:",delivery)
        self.assertNotIn("  push:",signer+delivery)
        self.assertNotIn("statuses: write",signer+delivery)
        self.assertNotIn("actions: write",signer+delivery)
        self.assertEqual((signer+delivery).count("contents: write"),2)
        self.assertIn("needs: [select, publish, native-migration, signed-updater]",delivery)
        self.assertIn("if: success() && steps.gates.outputs.ready == 'true'",delivery)
        publisher = delivery.split("\n  publish:\n")[1].split("\n  public:\n")[0]
        self.assertLess(publisher.index("publish.py ready"),publisher.index("publish.py publish"))
        self.assertEqual(delivery.count("publish.py download"),1)
        self.assertEqual(delivery.count("publish.py proof"),2)
        self.assertEqual(delivery.count("handoff.py receive"),2)
        self.assertEqual(delivery.count("handoff.py seal"),1)
        paths = [l.strip() for l in delivery.splitlines() if l.strip().startswith("path: ")]
        self.assertEqual(set(paths),{"path: out/checked.age","path: out/recipient.txt","path: out/qualification.txt"})
        self.assertIn("if: always()",delivery.split("\n  complete:\n")[1])
        for name in verify.CREDENTIALS:
            self.assertNotIn(name,delivery)
            self.assertEqual(signer.count("secrets."+name+" "),1)
        for name in ("source_run:", "source_attempt:", "candidate_run:", "operation:", "revision:"):
            self.assertNotIn(name,signer)
        for line in (signer+delivery).splitlines():
            if "uses:" in line:
                self.assertRegex(line, r"uses: actions/[a-z-]+@[a-f0-9]{40} ")


class PrivateDraft(unittest.TestCase):
    def test_authorization_requires_real_success_and_bound_result_files(self):
        with patch.object(publish, "checked_draft",return_value=({}, {}, "")), \
                patch.object(publish, "results",side_effect=SystemExit("Unavailable")), \
                patch.object(publish,"output") as emit:
            with self.assertRaises(SystemExit):
                publish.ready()
            emit.assert_not_called()

    def test_read_only_job_never_fetches_the_draft(self):
        with patch.dict(os.environ, GITHUB_JOB="native-migration"), patch.object(publish,"admit") as admit:
            with self.assertRaises(SystemExit):
                publish.download()
            admit.assert_not_called()

    def test_no_cross_run_relay_or_duplicate_artifact(self):
        artifact = dict(name="sealed-delivery",expired=False,workflow_run=dict(id=10,head_sha=HEAD,head_branch="main"))
        env = dict(GITHUB_RUN_ID="10",GITHUB_SHA=HEAD)
        def select(items):
            with patch.dict(os.environ,env), patch.object(handoff,"github",return_value=dict(
                    total_count=len(items),artifacts=items)):
                return handoff.artifacts(["sealed-delivery"],["publish"],0)
        self.assertEqual(select([artifact]),{"sealed-delivery":artifact})
        for records in ([], [artifact,artifact], [dict(artifact,expired=True)],
                        [dict(artifact,workflow_run=dict(artifact["workflow_run"],id=7))],
                        [dict(artifact,workflow_run=dict(artifact["workflow_run"],head_sha=SOURCE))]):
            with self.assertRaises(SystemExit):
                select(records)

    def test_handoff_requires_a_complete_snapshot_even_when_the_name_is_present(self):
        item = dict(name="sealed-delivery", expired=False,
                    workflow_run=dict(id=10, head_sha=HEAD, head_branch="main"))
        partial = dict(total_count=2, artifacts=[dict(item, id=1)])
        complete = dict(total_count=1, artifacts=[dict(item, id=2)])
        with patch.dict(os.environ, GITHUB_RUN_ID="10", GITHUB_SHA=HEAD), patch.object(
                handoff, "github", side_effect=[partial, complete, partial]), patch.object(
                handoff, "current_jobs", return_value={"jobs":[]}), patch.object(handoff.time, "sleep") as pause:
            result = handoff.artifacts(["sealed-delivery"], ["publish"], 900)
            self.assertEqual(result["sealed-delivery"]["id"], 2)
            pause.assert_called_once()
            with self.assertRaisesRegex(SystemExit, "Incomplete handoff listing"):
                handoff.artifacts(["sealed-delivery"], ["publish"], 0)

    def test_incomplete_or_failed_verifier_stops_the_writer(self):
        for conclusion in ("failure","cancelled","skipped",None):
            jobs = {"jobs":[dict(name="native-migration",status="completed",conclusion=conclusion)]}
            with patch.object(handoff,"current_jobs",return_value=jobs),patch.object(handoff,"fetch") as download:
                with self.assertRaises(SystemExit):
                    handoff.results(publish.GATES,wait=False)
                download.assert_not_called()

    def test_only_a_single_public_recipient_is_allowed(self):
        valid = b"age1pq1" + b"z"*1952 + b"\n"
        self.assertEqual(handoff.recipient(valid),valid.decode().strip())
        for data in (b"", b"unexpected", valid*2, valid+b"extra", b"--output=a"):
            with self.assertRaises(SystemExit):
                handoff.recipient(data)
        with self.assertRaises(SystemExit):
            handoff.seal(None, None, [], {}, ["same","same"])
