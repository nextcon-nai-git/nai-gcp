"""Compare the two active NAI Firebase releases with the checked-out rule sources."""

import argparse
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

PROJECT = "studio-8439299034-125c7"
BUCKET = f"{PROJECT}.firebasestorage.app"
TARGETS = (
    ("firestore:rules", "cloud.firestore", "firestore.rules"),
    ("storage", f"firebase.storage/{BUCKET}", "storage.rules"),
)


def read_resource(name):
    request = Request(
        f"https://firebaserules.googleapis.com/v1/{name}",
        headers={"Authorization": f"Bearer {os.environ['RULES_ACCESS_TOKEN']}"},
    )
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect(root, read=read_resource):
    rows = []
    for target, release_id, filename in TARGETS:
        release_path = f"projects/{PROJECT}/releases/{release_id}"
        row = {"target": target, "release": release_path, "status": "error"}
        rows.append(row)
        try:
            row["expected"] = digest((root / filename).read_bytes())
            release = read(release_path)
            name = release["name"]
            owner, separator, identifier = name.partition("/releases/")
            if not separator or identifier != release_id or not re.fullmatch(
                rf"projects/(?:{re.escape(PROJECT)}|[0-9]+)", owner
            ):
                raise ValueError("unexpected release name")
            ruleset = release["rulesetName"]
            if not re.fullmatch(re.escape(owner) + r"/rulesets/[a-zA-Z0-9_-]+", ruleset):
                raise ValueError("unexpected ruleset name")
            row.update(ruleset=ruleset, updated=release["updateTime"])
            active = read(ruleset)
            if active["name"] != ruleset:
                raise ValueError("ruleset response does not match the release")
            files = active["source"]["files"]
            if not isinstance(files, list) or len(files) != 1 or not isinstance(files[0].get("content"), str):
                raise ValueError("expected one UTF-8 source file")
            row["actual"] = digest(files[0]["content"].encode("utf-8"))
            row["status"] = "match" if row["actual"] == row["expected"] else "drift"
        except (HTTPError, URLError, TimeoutError, OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            # Never print credentials or remote response bodies to the Actions log.
            row["error"] = f"HTTP {exc.code}" if isinstance(exc, HTTPError) else type(exc).__name__
    return rows


def summarize(mode, rows):
    report = json.dumps({"mode": mode, "commit": os.environ.get("GITHUB_SHA"), "releases": rows}, indent=2)
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
            summary.write(f"\n### Firebase Rules · {mode}\n\n```json\n{report}\n```\n")


def check(mode, root, read=read_resource, sleep=time.sleep):
    # The control plane can briefly return the previous release immediately after publication.
    delays = (0, 5, 10, 20) if mode == "after" else (0,)
    for delay in delays:
        if delay:
            sleep(delay)
        rows = inspect(root, read)
        if all(row["status"] == "match" for row in rows):
            break
    summarize(mode, rows)
    if any(row["status"] == "error" for row in rows):
        return 1
    targets = ",".join(row["target"] for row in rows if row["status"] == "drift")
    if mode == "plan" and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as outputs:
            outputs.write(f"targets={targets}\n")
    return int(bool(targets) and mode != "plan")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("plan", "verify", "after"))
    args = parser.parse_args()
    sys.exit(check(args.mode, Path.cwd()))
