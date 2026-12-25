"""Build the static OpenOptBench site for GitHub Pages."""

import argparse
from html import escape
from pathlib import Path
import shutil
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
LOCAL_CATALOG = "./data/releases.json"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--catalog-url", help="HTTPS URL of an externally hosted releases.json")
    args = parser.parse_args()
    if args.catalog_url:
        try:
            catalog = urlsplit(args.catalog_url)
        except ValueError as exc:
            parser.error(str(exc))
        if catalog.scheme != "https" or not catalog.hostname or catalog.username or catalog.fragment:
            parser.error("--catalog-url must be a public HTTPS URL")

    output = args.output.resolve()
    web = ROOT / "public"
    pilot_data = ROOT / "example-public-data"
    if output.is_relative_to(web) or output.is_relative_to(pilot_data):
        parser.error("--output must be outside the website and pilot data source trees")
    if output.exists():
        parser.error(f"Choose a new output directory: {output}")

    ignore_hidden = shutil.ignore_patterns(".*")
    shutil.copytree(web, output, ignore=ignore_hidden)
    if args.catalog_url:
        index = output / "index.html"
        html = index.read_text(encoding="utf-8")
        link = f'href="{LOCAL_CATALOG}"'
        if html.count(link) != 1:
            raise ValueError(f"Expected one link to {LOCAL_CATALOG} in {web / 'index.html'}")
        index.write_text(
            html.replace(link, f'href="{escape(args.catalog_url, quote=True)}"'),
            encoding="utf-8",
        )
    else:
        shutil.copytree(pilot_data, output / "data", ignore=ignore_hidden)
    (output / ".nojekyll").touch()
    print(f"Built {output}")


if __name__ == "__main__":
    main()
