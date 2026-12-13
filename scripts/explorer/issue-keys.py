"""Compare the explorer's machine-readable problem keys between issue updates.

The report keeps its keys in an `<!-- explorer-keys {...} -->` comment. The
workflow extracts the previous block from the open issue's body, the new one
from the fresh report, and phrases the run comment from the diff.
"""

import json
import re
import sys

KEYS_PATTERN = re.compile(r"<!-- explorer-keys (\{.*?\}) -->", re.DOTALL)


def read_keys(text: str) -> dict:
    match = KEYS_PATTERN.search(text)
    if not match:
        return {"model": [], "invariant": [], "layout": []}
    parsed = json.loads(match.group(1))
    return {kind: list(parsed.get(kind, [])) for kind in ("model", "invariant", "layout")}


def all_keys(keys: dict) -> set:
    return {f"{kind}|{key}" for kind, values in keys.items() for key in values}


def main() -> int:
    mode = sys.argv[1]
    if mode == "new":
        print(json.dumps(read_keys(open(sys.argv[2]).read()), sort_keys=True))
        return 0
    if mode == "old":
        text = open(sys.argv[2]).read()
        print(json.dumps(read_keys(text), sort_keys=True))
        return 0
    if mode == "summary":
        old = all_keys(json.loads(sys.argv[2]))
        new = all_keys(json.loads(sys.argv[3]))
        count = sys.argv[4]
        fresh = len(new - old)
        gone = len(old - new)
        print(f"{count} problem(s), {fresh} new, {gone} gone since the last run")
        return 0
    print(f"unknown mode {mode}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
