"""Offline checks for the production request filter."""
import runpy
import tempfile
from pathlib import Path
from unittest.mock import patch

main = runpy.run_path(str(Path(__file__).with_name("poll-release.py")))["main"]
state = main.__globals__
run = dict(id=123, run_attempt=2, head_repository=dict(full_name=state["REPO"]),
           head_branch="main", head_sha="abcdef", status="in_progress")
jobs = [
    dict(name="request-false-" + "-".join(["a" * 64] * 3), conclusion="success"),
    dict(name="confirm", status="in_progress", conclusion=None),
]
state["fetch"] = lambda path: dict(workflow_runs=[run], jobs=jobs, sha="abcdef")
with tempfile.TemporaryDirectory() as tmp, patch("subprocess.run") as launch, \
        patch("shutil.disk_usage") as usage:
    usage.return_value.used = 1
    usage.return_value.free = 5
    state["STATE"] = Path(tmp)
    run["head_branch"] = "N"
    main()
    launch.assert_not_called()
    run["head_branch"] = "main"
    jobs[0]["conclusion"] = "failure"
    main()
    launch.assert_not_called()
    jobs[0]["conclusion"] = "success"
    jobs[0]["steps"] = [dict(name="web-" + "b" * 64, conclusion="success")]
    with patch("pathlib.Path.exists", lambda p: not str(p).startswith("/root/") and p.is_file()):
        main()
        main()
        launch.assert_called_once()
        assert launch.call_args.args[0][1:3] == ["123-2", "false"]
        assert launch.call_args.args[0][-1] == "b" * 64
        run["run_attempt"] = 3
        jobs[0]["steps"] = []
        main()
        assert launch.call_args.args[0][-1] == ""
print("Branch, failure, approval and deduplication tests passed")
