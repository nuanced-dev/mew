"""Attach a verified signed candidate to a writer-only draft. No publish or tag operation."""
import http.client
import json
import os

from package import digest, read_json, runtime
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


def verify_draft(data):
    require(data["draft"] is True and not data["published_at"] and data["tag_name"] == TAG and
            data["target_commitish"] == REVISION and data["body"].replace("\r\n", "\n").strip() == notes(VERSION),
            "Draft changed. Stop and reconcile it before proceeding.")


def prepare():
    require(os.environ["MEW_OPERATION"] == "signed-draft", "Explicit draft request required")
    check()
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
    request = json.dumps(dict(draft=True, tag_name=TAG, target_commitish=REVISION,
                              name="Mew " + VERSION, body=notes(VERSION))).encode()
    draft = post("api.github.com", "/releases", request, len(request), "application/json")
    verify_draft(draft)
    path = "/releases/" + str(int(draft["id"]))
    for file in files:
        verify_draft(github(path))
        with file.open("rb") as stream:
            post("uploads.github.com", path + "/assets?name=" + file.name, stream,
                 file.stat().st_size, "application/octet-stream")
    saved = github(path)
    verify_draft(saved)
    expected = {(file.name, file.stat().st_size, "sha256:" + hashes[file.name], "uploaded") for file in files}
    require(len(saved["assets"]) == len(files) and expected == {
        (a["name"], a["size"], a["digest"], a["state"]) for a in saved["assets"]
    }, "Draft assets differ from the checked files")
    print("Verified signed draft", VERSION, REVISION)
    print("Publication and installation held for native migration, backend and operator verification.")


if __name__ == "__main__":
    prepare()
