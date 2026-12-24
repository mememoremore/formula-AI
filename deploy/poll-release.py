"""Read a pending, verified GitHub Actions request using the public repository API."""
import json
import os
import re
import shutil
import subprocess
import syslog
from pathlib import Path
from urllib.request import urlopen

REPO = "mememoremore/formula-AI"
API = f"https://api.github.com/repos/{REPO}"
STATE = Path("/var/lib/formula-release")
REQUEST = re.compile(r"request-(true|false)-([a-f0-9]{64})-([a-f0-9]{64})-([a-f0-9]{64})")
WEB = re.compile(r"web-([a-f0-9]{64})")


def fetch(path):
    with urlopen(API + path, timeout=15) as response:
        return json.load(response)


def main():
    disk = shutil.disk_usage("/home/ubuntu/formula-ai")
    if disk.used / (disk.used + disk.free) >= 0.85:
        syslog.syslog(syslog.LOG_WARNING, "Formula AI disk usage reached 85%")
    runs = fetch("/actions/workflows/release.yml/runs?branch=main&event=workflow_dispatch&per_page=1")
    for run in runs["workflow_runs"]:
        if (run["status"] != "in_progress" or run["head_branch"] != "main"
                or run["head_repository"]["full_name"] != REPO):
            return
        attempt = f'{run["id"]}-{run["run_attempt"]}'
        marker = STATE / "attempt"
        if marker.exists() and marker.read_text().strip() == attempt:
            return

        jobs = fetch(f'/actions/runs/{run["id"]}/attempts/{run["run_attempt"]}/jobs')["jobs"]
        valid = [
            (job, match) for job in jobs
            if job["conclusion"] == "success" and (match := REQUEST.fullmatch(job["name"]))
        ]
        if len(valid) != 1 or not any(j["name"] == "confirm" and j["status"] == "in_progress" for j in jobs):
            return
        if fetch("/commits/main")["sha"] != run["head_sha"]:
            return

        job, request = valid[0]
        bundles = [
            match[1] for step in job.get("steps", [])
            if step["conclusion"] == "success" and (match := WEB.fullmatch(step["name"]))
        ]
        bundle = bundles[0] if len(bundles) == 1 else ""

        # A failed migration needs operator review. Never retry it on the next timer tick.
        marker.write_text(attempt)
        subprocess.run(["/usr/local/lib/formula-release/upgrade.sh", attempt, *request.groups(), bundle],
                       check=True, stdin=subprocess.DEVNULL)


if __name__ == "__main__":
    os.umask(0o077)
    main()
