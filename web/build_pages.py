"""Build the OpenOptHub website with its locked Astro toolchain."""

import argparse
import os
from pathlib import Path
import subprocess
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--catalog-url", help="HTTPS URL of an externally hosted releases.json")
    parser.add_argument("--base", help="GitHub Pages repository path, for example /MetaBench")
    parser.add_argument("--site", help="Pages origin, for example https://openopthub.github.io")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.exists():
        parser.error(f"Choose a new output directory: {output}")
    if any(output.is_relative_to(ROOT / directory) for directory in ("src", "public", "example-public-data")):
        parser.error("Choose an output directory outside the site and data sources")
    env = os.environ.copy()
    if args.catalog_url:
        catalog = urlsplit(args.catalog_url)
        if catalog.scheme != "https" or not catalog.hostname or catalog.username or catalog.fragment:
            parser.error("--catalog-url must be a public HTTPS URL")
        env["PUBLIC_CATALOG_URL"] = args.catalog_url
    if args.site:
        env["PAGES_SITE"] = args.site
    if args.base:
        env["PAGES_BASE"] = args.base
    subprocess.run(["npm", "run", "build", "--", "--outDir", str(output)], cwd=ROOT, env=env, check=True)


if __name__ == "__main__":
    main()
