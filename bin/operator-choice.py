"""Read a live operator decision or reopen an explicitly paused capability."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import sys
import termios
import unicodedata
from uuid import UUID


def prompt(review, verbs):
    challenge = secrets.token_hex(3)
    rendered = json.dumps(review, ensure_ascii=False, indent=2)
    visible = "".join(
        json.dumps(char)[1:-1] if char != "\n" and unicodedata.category(char)
        in {"Cc", "Cf", "Cs", "Zl", "Zp"} else char for char in rendered
    )
    with open("/dev/tty", "r", encoding="utf-8") as terminal, open("/dev/tty", "w") as display:
        # Independent proxies sharing one console must never overlap their questions.
        fcntl.flock(terminal, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if len(visible) > 8192 or len(visible.splitlines()) > 100:
            print("Review exceeds display limit. Deferred.", file=display, flush=True)
            return "defer"
        termios.tcflush(terminal, termios.TCIFLUSH)
        print(visible, file=display)
        phrases = {f"{verb} {challenge}\n": verb for verb in verbs}
        print("Type " + ", ".join(s.strip() for s in phrases) + ", or defer [default]:",
              file=display, flush=True)
        return phrases.get(terminal.readline(128), "defer")


def resume(store, choice_id):
    if str(UUID(choice_id)) != choice_id:
        raise ValueError("invalid choice ID")
    record = json.loads((store / f"choice-{choice_id}.json").read_text())
    if (record["id"] != choice_id or record["choice"] not in {"reject", "defer"}
            or not re.fullmatch(r"review-[a-f0-9]{64}", record["review"])):
        raise ValueError("no resumable decision")
    review = store / record["review"]
    marker = review / choice_id
    if not marker.is_file():
        raise ValueError("choice is no longer pending")
    if prompt(record, ["resume"]) == "resume":
        marker.unlink()
        review.rmdir()
        fd = os.open(store, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
        print("Reopened for a new review.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--resume", nargs=2, metavar=("REPLAY_DIR", "CHOICE_ID"))
    args = parser.parse_args()
    if args.resume:
        resume(Path(args.resume[0]), args.resume[1])
    else:
        print(prompt(json.load(sys.stdin), ["execute", "reject"]))
