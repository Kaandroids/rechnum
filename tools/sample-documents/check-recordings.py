#!/usr/bin/env python3
"""Says which sample documents have a recorded answer of the model, and which recordings belong to no sample.

    python3 tools/sample-documents/generate.py
    python3 tools/sample-documents/check-recordings.py

The backend finds a recording by the bytes of a file (its SHA-256). After a change to the generator, or on a machine
whose zlib packs differently, the generated files get other bytes and their recordings are no longer found: record
them again with tools/ask-model.sh <pdf> --record. Exits with 1 if a recording belongs to no sample.

The descriptions of positions (describe) and the choices of their accounts (choose) are found by the positions call C
read and their candidates, not by a file: they are not listed here; PositionDescribingTest and the account
assignment's tests check that the samples have theirs.
"""

import hashlib
import pathlib
import sys

root = pathlib.Path(__file__).resolve().parent.parent.parent
samples = {hashlib.sha256(file.read_bytes()).hexdigest(): file.name for file in sorted((root / "tools/sample-documents/out").iterdir())}
stale = 0
# Found by the positions of a recording of call C, not by a file's bytes.
by_positions = {"describe", "choose"}
for prompt in sorted((root / "backend/src/main/resources/analysis/recorded").iterdir()):
    if prompt.name.rsplit("-v", 1)[0] in by_positions:
        continue
    recorded = {file.stem for file in prompt.glob("*.json")}
    print(prompt.name)
    for digest, name in samples.items():
        print(f"  {'recorded' if digest in recorded else 'no answer'}  {name}")
    for digest in sorted(recorded - samples.keys()):
        stale += 1
        print(f"  no sample  {digest}.json")
sys.exit(1 if stale else 0)
