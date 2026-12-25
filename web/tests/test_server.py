"""Exercise the server CLI against published pilot data on loopback."""

import gzip
from http.client import HTTPConnection
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PILOT = "/data/releases/pilot-002"
GROUP = PILOT + "/cec2022/d0010/f01/p0030"


def check_server(data_root):
    command = [
        sys.executable, "-B", str(ROOT / "serve.py"), "--port", "0",
        "--data-root", str(data_root),
    ]
    with subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE, text=True) as server:
        try:
            address = server.stdout.readline().strip()
            assert "http://127.0.0.1:" in address, address
            port = int(address.rsplit(":", 1)[1])
            connection = HTTPConnection("127.0.0.1", port, timeout=5)

            def request(path, method="GET", status=200):
                connection.request(method, path)
                response = connection.getresponse()
                body = response.read()
                assert response.status == status, (path, response.status)
                return response, body

            try:
                assert b"OpenOptBench" in request("/")[1]
                assert json.loads(request("/healthz")[1])["status"] == "ok"
                assert request("/frontend-ranking.mjs")[0].getheader("Content-Type") == "text/javascript"
                catalog, body = request("/data/releases.json?refresh=1")
                assert json.loads(body)["latest"] == "pilot-002"
                assert catalog.getheader("Cache-Control") == "no-cache"
                index, body = request(PILOT + "/index.json")
                assert json.loads(body)["coverage"]["observed_runs"] == 18
                assert "immutable" in index.getheader("Cache-Control")

                _, body = request(GROUP + "/summary.json")
                assert json.loads(body)["rows"]
                _, body = request(GROUP + "/convergence.json")
                assert json.loads(body)["x_axis"] == "function_evaluations"
                archive, body = request(GROUP + "/runs.csv.gz")
                assert archive.getheader("Content-Type") == "application/gzip"
                assert archive.getheader("Content-Encoding") is None
                assert gzip.decompress(body).startswith(b"task_id,")
                head, empty = request(GROUP + "/runs.csv.gz", method="HEAD")
                assert not empty and int(head.getheader("Content-Length")) == len(body)

                for path in (
                    "/serve.py", "/build_pages.py", "/data/releases/", "/data/private.sqlite",
                    "/data/releases/orphan/index.json",
                    "/data/releases/.staging-test/index.json",
                    "/data/releases/pilot-002/manifest.json",
                    "/data/%2e%2e/hpc/identity.py",
                ):
                    request(path, status=404)
            finally:
                connection.close()
        finally:
            server.terminate()
            server.wait(timeout=5)


def main():
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        data = root / "public"
        shutil.copytree(ROOT / "example-public-data", data)
        (data / "private.sqlite").write_text("private fixture")
        for release_id in ("orphan", ".staging-test"):
            release = data / "releases" / release_id
            release.mkdir()
            (release / "index.json").write_text("{}")
        external = root / "external.json"
        external.write_text("{}")
        manifest = data / "releases/pilot-002/manifest.json"
        manifest.unlink()
        manifest.symlink_to(external)
        check_server(data)
    print("Server CLI, public dataset routes, archive download and private paths: PASS")


if __name__ == "__main__":
    main()
