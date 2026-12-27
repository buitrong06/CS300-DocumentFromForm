"""Run a script under coverage.py for `E2E_COVERAGE=1` runs (cwd: apps/api).

`coverage run` writes its data at exit, but Playwright kills the server on Windows, so this saves
every 3 seconds. Settings come from [tool.coverage] in apps/api/pyproject.toml.
"""

import os
import runpy
import sys
import threading

import coverage

OUT = os.path.join(os.path.dirname(__file__), "../../coverage/system")
cov = coverage.Coverage(data_file=os.path.join(OUT, f"api.{os.getpid()}"))
cov.start()


def save_often() -> None:
    while not threading.Event().wait(3):
        cov.save()


threading.Thread(target=save_often, daemon=True).start()
sys.path[0] = os.getcwd()
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")
