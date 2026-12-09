"""Checks the files of a Postmännche web client against its build.json and prints commit and digest.

Usage: verify-build.py <URL of the web client or a directory such as web/dist>

Compare the printed digest with the one in the release notes of the commit.
"""

import hashlib
import json
import sys
import urllib.request
from pathlib import Path


def reader(source):
    if source.startswith(("http://", "https://")):
        base = source if source.endswith("/") else source + "/"

        def read(path):
            with urllib.request.urlopen(base + path, timeout=60) as res:
                return res.read()

        return read
    root = Path(source)
    return lambda path: (root / path).read_bytes()


def digest(files):
    """SHA-256 of the file hashes in `sha256sum` format, sorted by path."""
    manifest = "".join(f"{sha}  {path}\n" for path, sha in sorted(files.items()))
    return hashlib.sha256(manifest.encode()).hexdigest()


def main(source):
    read = reader(source)
    build = json.loads(read("build.json"))
    served = {path: hashlib.sha256(read(path)).hexdigest() for path in build["files"]}
    print(f"commit: {build['commit'] or 'unknown'}{' (with local changes)' if build.get('modified') else ''}")
    print(f"digest: {digest(served)}")
    changed = [path for path, sha in sorted(served.items()) if build["files"][path] != sha]
    for path in changed:
        print(f"differs from build.json: {path}", file=sys.stderr)
    if digest(build["files"]) != build["digest"]:
        print("the digest in build.json does not match its file list", file=sys.stderr)
        return 1
    return 1 if changed else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
