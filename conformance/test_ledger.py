import concurrent.futures
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ledger = Path(__file__).resolve().parents[1] / "bin/trigger-ledger.py"
with tempfile.TemporaryDirectory() as directory:
    command = [sys.executable, str(ledger), directory + "/ledger"]
    subprocess.run(command + ["init"], check=True)

    def run(role, op, **fields):
        request = {"authority": "a", "receipt": "r", "op": op, **fields}
        return subprocess.run(command + [role], input=json.dumps(request),
                              capture_output=True, text=True)

    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        claims = list(pool.map(lambda _: run("claim", "claim", nonce="n"), range(16)))
    assert sum(result.returncode == 0 for result in claims) == 1
    assert run("claim", "claim", receipt="another", nonce="n").returncode
    assert json.loads(run("status", "status").stdout)["status"] == "unknown"
    outcome = {"status": "applied", "evidence": "tx/42"}
    assert run("claim", "resolve", **outcome).returncode
    for _ in range(2):
        assert json.loads(run("resolve", "resolve", **outcome).stdout)["evidence"] == "tx/42"
    assert run("resolve", "resolve", status="not-applied", evidence="conflict").returncode
    assert json.loads(run("status", "status").stdout)["status"] == "applied"
    assert run("claim", "claim", nonce="new").returncode
print("Shared ledger concurrency, recovery and reconciliation: PASS")
