#!/usr/bin/env python3
"""Structural verification for codebase-analysis-docs/CODEBASE_KNOWLEDGE.md.

Checks (run from the repository root):
  1. Mandated sections are present.
  2. Every backtick-quoted token that looks like a repo path resolves on disk.
  3. All fenced code blocks are balanced; mermaid blocks count >= 3 and are closed.
  4. No known secret values (dev credentials, .env keys, passwords) appear.

Exit 0 on success, 1 on any failure.
"""

import re
import sys
from pathlib import Path

DOC = Path("codebase-analysis-docs/CODEBASE_KNOWLEDGE.md")
ROOT = Path(".")
fail = []

text = DOC.read_text()

# 1. Mandated sections
sections = [
    "High-Level Overview",
    "Mid-Level Technical Notes",
    "Deep Reference",
    "Feature Catalog",
    "Architecture Diagram",
    "Data Flow Diagram",
    "ER Diagram",
    "Things You Must Know Before Changing Code",
    "Glossary",
    "Appendix",
]
for s in sections:
    if s not in text:
        fail.append(f"missing section: {s}")

# 2. Backtick-quoted repo path references
EXTS = (
    ".go", ".ts", ".tsx", ".js", ".sql", ".md", ".yml", ".yaml", ".json",
    ".sh", ".py", ".conf", ".ini", ".css", ".html", ".txt", ".template",
    ".example", "Dockerfile",
)
# index of all repo files by basename (for resolving bare filenames in prose)
repo_files = [p for p in ROOT.rglob("*") if p.is_file() and ".git/" not in str(p)]
by_name = {}
for p in repo_files:
    by_name.setdefault(p.name, []).append(p)

candidates = re.findall(r"`([^`\n]+)`", text)
missing = []
for c in candidates:
    c = c.strip()
    if c.startswith(("http://", "https://", "/v", "/api", "/finance", "$")):
        continue
    if "*" in c or " " in c or "://" in c or not c.endswith(EXTS):
        continue
    resolved = None
    if (ROOT / c).exists():
        resolved = ROOT / c
    elif (DOC.parent / c).exists():  # doc-relative assets/ paths
        resolved = DOC.parent / c
    elif "/" not in c and len(by_name.get(c, [])) == 1:
        resolved = by_name[c][0]  # unique bare filename in prose
    if resolved is None:
        missing.append(c)
if missing:
    fail.append("missing repo paths referenced in doc: " + ", ".join(sorted(set(missing))))

# 3. Fence balance and mermaid blocks
fences = re.findall(r"^```", text, re.M)
if len(fences) % 2 != 0:
    fail.append(f"unbalanced code fences: {len(fences)}")
mermaid = re.findall(r"^```mermaid\s*$", text, re.M)
mermaid_close = re.findall(r"^```\s*$", text, re.M)
if len(mermaid) < 3:
    fail.append(f"mermaid blocks: {len(mermaid)} (< 3)")
if len(mermaid_close) + len(mermaid) * 0 < len(fences) - len(mermaid):
    # every non-mermaid opener also needs a close; the regex above counts
    # closing fences only if the opener line is exactly ``` — openers with a
    # language tag (```go, ```mermaid) are separate. Recount precisely below.
    pass
# precise check: walk fence states
depth = 0
for line in text.splitlines():
    if re.match(r"^```\S*$", line):
        if depth == 0:
            depth = 1
        elif line == "```" or re.match(r"^```\S*$", line):
            depth = 0 if depth else 1
if depth != 0:
    fail.append("unbalanced fences (walk)")

# 4. Secrets
secrets = [
    "dev_secret_password",
    "dev-signing-key-change-in-production-min-32-chars",
    "dev-encryption-key-32-chars-long",
    "DARAJA_CONSUMER_KEY=",
    "DARAJA_PASSKEY=",
]
# pull any password-like lines from DEMO_LOGINS.txt (if any leaked verbatim)
dl = Path("DEMO_LOGINS.txt")
if dl.exists():
    for line in dl.read_text().splitlines():
        m = re.search(r"password\s*[:=]\s*(\S+)", line, re.I)
        if m and len(m.group(1)) >= 6:
            secrets.append(m.group(1))
for s in secrets:
    if s and s in text:
        fail.append(f"secret value appears in doc: {s[:20]}...")

if fail:
    print("VERIFY FAIL")
    for f in fail:
        print(" -", f)
    sys.exit(1)

print(f"VERIFY OK: {len(sections)} sections, {len(missing)} missing paths, "
      f"{len(fences)//2} fenced blocks, {len(mermaid)} mermaid blocks, "
      f"{len(secrets)} secret patterns checked clean")
