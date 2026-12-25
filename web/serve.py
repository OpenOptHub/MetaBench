"""Serve the built OpenOptHub website and published dataset files over HTTP."""

import argparse
from functools import partial
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
RELEASE_FILE = re.compile(
    r"releases/([A-Za-z0-9][A-Za-z0-9._-]{0,99})/"
    r"(?:(?:index|manifest|provenance|leaderboards)\.json|SHA256SUMS|"
    r"[a-z0-9_]+/d[0-9]+/f[0-9]+/(?:i[0-9]+/)?p[0-9]+/"
    r"(?:summary\.json|convergence\.json|runs\.csv\.gz))"
)


def public_file(root, parts):
    path = root.joinpath(*parts)
    try:
        if path.resolve() == path and path.is_file():
            return path
    except (OSError, RuntimeError):
        pass
    return None


class RequestHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, data_root, web_root, base, **kwargs):
        self.data_root = data_root
        self.web_root = web_root
        self.base = base
        super().__init__(*args, **kwargs)

    def do_GET(self):
        self.serve(send_body=True)

    def do_HEAD(self):
        self.serve(send_body=False)

    def serve(self, send_body):
        try:
            path = unquote(urlsplit(self.path).path, errors="strict")
        except ValueError:
            self.send_error(HTTPStatus.BAD_REQUEST)
            return
        if path == "/healthz":
            body = b'{"status":"ok"}\n'
            self.send_headers("application/json", len(body), "no-store")
            if send_body:
                self.wfile.write(body)
            return

        if self.base:
            if not path.startswith(self.base + "/"):
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            path = path[len(self.base):]
        relative_path = path[1:]
        if path.endswith("/"):
            relative_path += "index.html"
        parts = relative_path.split("/")
        if not path.startswith("/") or any(
            not part or part.startswith(".") or "\\" in part or "\x00" in part
            for part in parts
        ):
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        cache = "no-cache"
        if parts[0] == "data":
            relative = "/".join(parts[1:])
            if relative != "releases.json":
                match = RELEASE_FILE.fullmatch(relative)
                if not match or not self.release_is_registered(match[1]):
                    self.send_error(HTTPStatus.NOT_FOUND)
                    return
                cache = "public, max-age=31536000, immutable"
            file = public_file(self.data_root, parts[1:])
        else:
            file = public_file(self.web_root, parts)

        if file is None:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        try:
            stream = file.open("rb")
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        with stream:
            content_type = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
            if file.name == "runs.csv.gz":
                content_type = "application/gzip"
            elif file.suffix == ".mjs":
                content_type = "text/javascript"
            self.send_headers(content_type, os.fstat(stream.fileno()).st_size, cache)
            if send_body:
                try:
                    shutil.copyfileobj(stream, self.wfile)
                except (BrokenPipeError, ConnectionResetError):
                    pass

    def release_is_registered(self, release_id):
        catalog = public_file(self.data_root, ["releases.json"])
        if catalog is None:
            return False
        try:
            releases = json.loads(catalog.read_bytes())["releases"]
        except (OSError, ValueError, KeyError, TypeError):
            return False
        return isinstance(releases, list) and any(
            isinstance(release, dict) and release.get("release_id") == release_id
            for release in releases
        )

    def send_headers(self, content_type, length, cache):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--data-root", type=Path, default=ROOT / "example-public-data")
    parser.add_argument("--web-root", type=Path, default=ROOT / "dist")
    parser.add_argument("--base", default="", help="Repository path used for the built site")
    args = parser.parse_args()
    data_root = args.data_root.resolve()
    web_root = args.web_root.resolve()
    base = "/" + args.base.strip("/") if args.base.strip("/") else ""
    if base and not re.fullmatch(r"/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*", base):
        parser.error("--base must be a URL path such as /MetaBench")
    if public_file(web_root, ["index.html"]) is None:
        parser.error(f"Build the website first. Missing index.html in {web_root}")
    if data_root.is_relative_to(web_root) or web_root.is_relative_to(data_root):
        parser.error("Dataset and website roots must be separate")
    if public_file(data_root, ["releases.json"]) is None:
        parser.error(f"Missing release catalog: {data_root / 'releases.json'}")

    handler = partial(RequestHandler, data_root=data_root, web_root=web_root, base=base)
    with ThreadingHTTPServer((args.host, args.port), handler) as server:
        host, port = server.server_address
        print(f"Serving {data_root} at http://{host}:{port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
