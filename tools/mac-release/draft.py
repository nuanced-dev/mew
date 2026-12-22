"""Attach a verified signed candidate to a writer-only draft. No publish or tag operation."""
import http.client
import json
import os

from package import APP, PROOF, digest, read_json, runtime, save, tree_hash
from policy import REPO, REVISION, VERSION, check, github, notes, require
from sign import DELIVERY, ZIP, MANIFEST, DMG

TAG = "v" + VERSION


def post(host, path, data, size, content_type):
    connection = http.client.HTTPSConnection(host, timeout=240)
    try:
        connection.request("POST", "/repos/" + REPO + path, body=data, headers={
            "User-Agent": "mew-mac-release",
            "Authorization": "Bearer " + os.environ["GH_TOKEN"],
            "Accept": "application/vnd.github+json",
            "Content-Type": content_type,
            "Content-Length": str(size),
        })
        response = connection.getresponse()
        require(response.status == 201, "Draft operation failed. Inspect drafts before retrying.")
        return json.loads(response.read())
    finally:
        connection.close()


def verify_release(data, *, published=False):
    require(data["draft"] is (not published) and bool(data["published_at"]) == published and
            data["prerelease"] is False and data["tag_name"] == TAG and data["name"] == "Mew " + VERSION and
            data["target_commitish"] == REVISION and data["body"].replace("\r\n", "\n").strip() == notes(VERSION),
            "Release changed. Stop and reconcile it before proceeding.")


def assets():
    checksum = DELIVERY / "SHA256SUMS"
    files = [DMG, ZIP, MANIFEST, checksum]
    require(set(DELIVERY.iterdir()) == set(files) and all(f.is_file() and not f.is_symlink() for f in files),
            "Unexpected release assets")
    hashes = {f.name: digest(f.read_bytes()) for f in files}
    require(checksum.read_text() == "".join(hashes[f.name] + "  " + f.name + "\n" for f in files[:-1]),
            "Stale release checksums")
    manifest = read_json(MANIFEST)
    require(manifest["revision"] == REVISION and manifest["version"] == VERSION and
            manifest["runtimeSha256"] == runtime()["runtimeSha256"] and manifest["file"] == ZIP.name and
            manifest["sha256"] == hashes[ZIP.name] and manifest["size"] == ZIP.stat().st_size,
            "Manifest does not describe the finished ZIP")
    return files, hashes


def verify_upload(data, files, hashes):
    expected = {(file.name, file.stat().st_size, "sha256:" + hashes[file.name], "uploaded") for file in files}
    require(len(data["assets"]) == len(files) and expected == {
        (a["name"], a["size"], a["digest"], a["state"]) for a in data["assets"]
    }, "Draft assets differ from the checked files")


def prepare():
    require(os.environ["MEW_OPERATION"] == "signed-draft", "Explicit draft request required")
    check(retain_draft=True)
    files, hashes = assets()
    request = json.dumps(dict(draft=True, tag_name=TAG, target_commitish=REVISION,
                              name="Mew " + VERSION, body=notes(VERSION))).encode()
    draft = post("api.github.com", "/releases", request, len(request), "application/json")
    verify_release(draft)
    path = "/releases/" + str(int(draft["id"]))
    for file in files:
        verify_release(github(path))
        with file.open("rb") as stream:
            post("uploads.github.com", path + "/assets?name=" + file.name, stream,
                 file.stat().st_size, "application/octet-stream")
    saved = github(path)
    verify_release(saved)
    verify_upload(saved, files, hashes)
    receipt = dict(revision=REVISION, version=VERSION, run=int(os.environ["GITHUB_RUN_ID"]),
                   attempt=int(os.environ["GITHUB_RUN_ATTEMPT"]), sourceRun=int(os.environ["MEW_SOURCE_RUN"]),
                   sourceAttempt=int(os.environ["MEW_SOURCE_ATTEMPT"]), draft=saved["id"],
                   bundleSha256=os.environ["EXPECTED_BUNDLE"], signedBundleSha256=tree_hash(APP),
                   **runtime(), assets=hashes, developerID=True, notarized=True, stapled=True,
                   gatekeeper=True, updaterVerified=True, publicationEligible=False)
    save(PROOF.with_name("signed.json"), receipt)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
        print("### Signed Mew", VERSION, "\n\nPublic revision", REVISION, "\n", file=summary)
        for name, value in hashes.items():
            print("-", name, value, file=summary)
        print("\nDraft only. Require independent native recovery and signed updater results.", file=summary)
    print("Verified signed draft", VERSION, REVISION)
    print("Publication and installation held for native recovery and signed updater checks.")


if __name__ == "__main__":
    prepare()
