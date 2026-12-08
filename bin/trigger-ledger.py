#!/usr/bin/env python3
"""Single-host durable claim ledger. Accept one JSON request on stdin."""
import argparse
import json
import sqlite3
import sys


def handle(db, request, writer):
    op = request["op"]
    authority, receipt = (request[k] for k in ("authority", "receipt"))
    if not all(isinstance(s, str) and s for s in (authority, receipt)):
        raise ValueError("invalid identity")
    with db:
        if op == "claim" and writer == "claim":
            nonce = request["nonce"]
            if not isinstance(nonce, str) or not nonce:
                raise ValueError("invalid nonce")
            db.execute("INSERT INTO claims(authority, receipt, nonce) VALUES (?, ?, ?)",
                       (authority, receipt, nonce))
        elif op == "resolve" and writer == "resolve":
            status, evidence = request["status"], request["evidence"]
            if status not in ("applied", "not-applied") or not isinstance(evidence, str) or not evidence.strip():
                raise ValueError("invalid outcome or evidence")
            db.execute("""UPDATE claims SET status=?, evidence=?
                          WHERE authority=? AND receipt=? AND status='unknown'""",
                       (status, evidence, authority, receipt))
        elif op != "status":
            raise ValueError("operation unavailable")
        row = db.execute("SELECT status,evidence FROM claims WHERE authority=? AND receipt=?",
                         (authority, receipt)).fetchone()
        if not row:
            raise ValueError("unknown receipt")
        if op == "resolve" and row != (status, evidence):
            raise ValueError("conflicting outcome")
    return {"ok": True, "status": row[0], "evidence": row[1]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("database")
    parser.add_argument("role", choices=["init", "claim", "resolve", "status"])
    args = parser.parse_args()
    if args.role == "init":
        import os
        fd = os.open(args.database, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
    from pathlib import Path
    with sqlite3.connect(Path(args.database).resolve().as_uri() + "?mode=rw", uri=True) as db:
        db.execute("PRAGMA synchronous=FULL")
        if args.role == "init":
            db.execute("""CREATE TABLE claims(authority TEXT NOT NULL, receipt TEXT NOT NULL,
                       nonce TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unknown', evidence TEXT,
                       PRIMARY KEY(authority, receipt), UNIQUE(authority, nonce))""")
            return
        line = sys.stdin.buffer.readline(65537)
        if len(line) > 65536:
            raise ValueError("request too large")
        print(json.dumps(handle(db, json.loads(line), args.role)))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, sqlite3.Error) as error:
        sys.exit(str(error))
