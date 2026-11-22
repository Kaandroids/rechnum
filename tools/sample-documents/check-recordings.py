#!/usr/bin/env python3
"""Says which sample documents have a recorded answer of the model, and which recordings belong to no sample.

    python3 tools/sample-documents/generate.py
    python3 tools/sample-documents/check-recordings.py

The backend finds a recording by the bytes of a file (its SHA-256). After a change to the generator, or on a machine
whose zlib packs differently, the generated files get other bytes and their recordings are no longer found: record
them again with tools/ask-model.sh <pdf> --record. Exits with 1 if a recording belongs to no sample.
"""

import hashlib
import pathlib
import sys

root = pathlib.Path(__file__).resolve().parent.parent.parent
samples = {hashlib.sha256(file.read_bytes()).hexdigest(): file.name for file in sorted((root / "tools/sample-documents/out").iterdir())}
stale = 0
for prompt in sorted((root / "backend/src/main/resources/analysis/recorded").iterdir()):
    recorded = {file.stem for file in prompt.glob("*.json")}
    print(prompt.name)
    for digest, name in samples.items():
        print(f"  {'recorded' if digest in recorded else 'no answer'}  {name}")
    for digest in sorted(recorded - samples.keys()):
        stale += 1
        print(f"  no sample  {digest}.json")
sys.exit(1 if stale else 0)
