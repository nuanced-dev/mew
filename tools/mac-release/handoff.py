"""Transport the draft to read-only hosted jobs. Only ciphertext leaves the publisher."""
from pathlib import Path
import os
import re
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import time
from zipfile import ZIP_STORED, ZipFile

from package import digest, read_json
from policy import REPO, github, require, trusted
from sign import DELIVERY, run

# Official arm64 tools, used only on fresh Macs. Keep them out of the product.
ARCHIVE = "https://github.com/FiloSottile/age/releases/download/v1.4.0/age-v1.4.0-darwin-arm64.tar.gz"
ARCHIVE_SHA = "4df1e454ac5385da12332df159e74c1c834cd59aac80dc084d0dcac3a9ce4876"
BINARIES = {"age":"07af3c9eb6db71ff3a59ab89a08fa7af08bd80bbf4d8295b1c5fe0a61de2dc81",
            "age-keygen":"950cb06b5860ead929d6723d71e9aa126ff6a70f49ed3c7084a1e416dd78f152"}
RECIPIENT = Path("out/recipient.txt")
SEALED = Path("out/checked.age")
RESULT = Path("out/qualification.txt")


def tools(folder):
    archive = folder / "age.tar.gz"
    run("pinned transfer tool download", "/usr/bin/curl", "--disable", "-fsSL", "--proto", "=https",
        "--proto-redir", "=https", "--max-filesize", "20000000", "--max-time", "90", "-o", archive, ARCHIVE)
    require(digest(archive.read_bytes()) == ARCHIVE_SHA, "Transfer tool archive changed")
    with tarfile.open(archive) as package:
        for name, expected in BINARIES.items():
            member = package.getmember("age/" + name)
            require(member.isfile(), "Missing transfer tool")
            data = package.extractfile(member).read()
            require(digest(data) == expected, "Transfer tool changed")
            target = folder / name
            with target.open("xb") as stream:
                stream.write(data)
            target.chmod(0o700)


def recipient(data):
    require(re.fullmatch(rb"age1pq1[a-z0-9]{1952}\n", data), "Unexpected recipient format")
    return data.decode().strip()


def enroll(keygen, identity):
    require(not identity.exists(), "Require an ephemeral verifier identity")
    run("verifier setup", keygen, "-o", identity)
    public = run("verifier enrollment", keygen, "-y", identity)
    recipient(public)
    with RECIPIENT.open("xb") as stream:
        stream.write(public)


def seal(age, folder, files, hashes, recipients):
    require(len(set(recipients)) == 2, "Require distinct verification runners")
    clear = folder / "checked.zip"
    with ZipFile(clear, "x", compression=ZIP_STORED) as archive:
        for file in files:
            data = file.read_bytes()
            require(digest(data) == hashes[file.name], "Draft changed before transfer")
            archive.writestr(file.name, data)
    run("sealing the verified draft", age, "-r", recipients[0], "-r", recipients[1], "-o", SEALED, clear)
    with SEALED.open("rb") as stream:
        require(stream.readline(64) == b"age-encryption.org/v1\n", "Unsealed transfer refused")


def unpack(age, folder, identity, files, hashes):
    clear = folder / "received.zip"
    try:
        run("opening the verified draft", age, "-d", "-i", identity, "-o", clear, SEALED)
    finally:
        identity.unlink(missing_ok=True)
    DELIVERY.mkdir()
    with ZipFile(clear) as archive:
        require(archive.namelist() == [file.name for file in files], "Unexpected transfer contents")
        for file in files:
            member = archive.getinfo(file.name)
            require(member.compress_type == ZIP_STORED and 0 < member.file_size <= 512*1024*1024,
                    "Invalid transfer size")
            data = archive.read(member)
            require(digest(data) == hashes[file.name], "Transfer differs from protected signing")
            with file.open("xb") as stream:
                stream.write(data)


def current_jobs():
    return github(f"/actions/runs/{int(os.environ['GITHUB_RUN_ID'])}/attempts/1/jobs?per_page=100")


def artifacts(names, peers, timeout):
    # v4+ artifacts become available while the jobs are still running.
    identifier = int(os.environ["GITHUB_RUN_ID"])
    end = time.monotonic() + timeout
    while True:
        response = github(f"/actions/runs/{identifier}/artifacts?per_page=100")
        rows = response["artifacts"]
        # Concurrent uploads can change the count during a listing. Never
        # consume a partial snapshot, even if it contains the requested name.
        complete = response["total_count"] == len(rows)
        records = {row["name"]: row for row in rows if row["name"] in names}
        require(len(records) == sum(row["name"] in names for row in rows), "Duplicate handoff")
        if complete and records.keys() == set(names):
            for record in records.values():
                source = record["workflow_run"]
                require(source["id"] == identifier and source["head_sha"] == os.environ["GITHUB_SHA"] and
                        source["head_branch"] == "main" and not record["expired"], "Wrong handoff run")
            return records
        require(time.monotonic() < end, "Missing delivery artifact" if complete else "Incomplete handoff listing")
        require(not any(job["name"] in peers and job["status"] == "completed" and job["conclusion"] != "success"
                        for job in current_jobs()["jobs"]), "A required delivery job stopped")
        time.sleep(10)


def fetch(record, expected, limit):
    require(0 < record["size_in_bytes"] <= limit + 16384, "Unexpected handoff archive size")
    with TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as directory:
        path = Path(directory) / "transfer.zip"
        with path.open("xb") as stream:
            result = subprocess.run(["gh", "api", f"repos/{REPO}/actions/artifacts/{int(record['id'])}/zip"],
                                    stdout=stream, stderr=subprocess.DEVNULL, timeout=180)
        require(result.returncode == 0 and path.stat().st_size == record["size_in_bytes"] and
                "sha256:" + digest(path.read_bytes()) == record["digest"], "Handoff digest mismatch")
        with ZipFile(path) as archive:
            require(archive.namelist() == [expected.name] and archive.getinfo(expected.name).file_size <= limit,
                    "Unexpected handoff file")
            return archive.read(expected.name)


def results(gates, *, wait):
    end = time.monotonic() + (1200 if wait else 0)
    while True:
        jobs = current_jobs()
        rows = [j for j in jobs["jobs"] if j["name"] in gates]
        require(not any(j["status"] == "completed" and j["conclusion"] != "success" for j in rows),
                "Independent verification failed")
        if len(rows) == len(gates) and all(j["status"] == "completed" for j in rows):
            break
        require(time.monotonic() < end, "Incomplete delivery jobs")
        time.sleep(15)
    names = {name: "result-" + name for name in gates}
    records = artifacts(names.values(), gates, 0)
    return jobs, {output: fetch(records[names[name]], RESULT, 65).decode().strip() for name, output in gates.items()}


def main(operation):
    from publish import FILES, GATES, SIGNED
    env = os.environ
    trusted(env, "mac-release.yml", "workflow_dispatch")
    job = env["GITHUB_JOB"]
    require((operation == "seal" and job == "publish") or
            (operation in ("enroll", "receive") and job in GATES), "Unexpected transfer role")
    os.umask(0o077)
    root = Path(env["RUNNER_TEMP"])
    identity = root / "mew-verifier.identity"
    hashes = read_json(SIGNED)["assets"]
    with TemporaryDirectory(dir=root) as directory:
        folder = Path(directory)
        if operation == "enroll":
            tools(folder)
            enroll(folder / "age-keygen", identity)
        elif operation == "seal":
            names = ["recipient-" + name for name in GATES]
            keys = artifacts(names, GATES, 600)
            recipients = [recipient(fetch(keys[name], RECIPIENT, 2048)) for name in names]
            tools(folder)
            seal(folder / "age", folder, FILES, hashes, recipients)
        else:
            delivery = artifacts(["sealed-delivery"], ["publish"], 900)
            with SEALED.open("xb") as stream:
                stream.write(fetch(delivery["sealed-delivery"], SEALED, 1100*1024*1024))
            tools(folder)
            unpack(folder / "age", folder, identity, FILES, hashes)
    print("Checked the run-scoped delivery handoff")


if __name__ == "__main__":
    main(sys.argv[1])
