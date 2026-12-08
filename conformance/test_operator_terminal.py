"""Drive the real proxy and harmless upstream through a private POSIX terminal."""
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import subprocess
import time
import tempfile
import sys

root = Path(__file__).resolve().parents[1]
command = ["node", str(root / "examples/execution-demo.mjs"), "--human"]


def review(choice, expected, argv=command, request=None):
    pid, terminal = pty.fork()
    if pid == 0:
        if request:
            os.dup2(os.open(request, os.O_RDONLY), 0)
        os.execvp(argv[0], argv)
    output = b""
    answered = False
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if not select.select([terminal], [], [], 0.25)[0]:
                continue
            try:
                chunk = os.read(terminal, 8192)
            except OSError:
                break
            if not chunk:
                break
            output += chunk
            match = re.search(rb"Type (?:execute|resume) ([0-9a-f]{6}),", output)
            if match and not answered:
                assert choice is not None, output
                os.write(terminal, choice.replace(b"CODE", match[1]) + b"\n")
                answered = True
        assert answered == (choice is not None) and expected in output, output
    finally:
        os.close(terminal)
        if not os.waitpid(pid, os.WNOHANG)[0]:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(pid, 0)


review(b"execute CODE", b"Executed: Hello, Trigger.")
review(b"reject CODE", b"No execution.")
review(b"", b"No execution.")
review(b"execute", b"No execution.")
detached = subprocess.run(command, capture_output=True, start_new_session=True, timeout=10, check=True)
assert b"No execution." in detached.stdout
print("Operator execute, reject, defer, invalid input and absent terminal: PASS")

# Reissue a valid independent approval for the same capability. The operator's
# local decision must survive both a replacement receipt and a proxy restart.
with tempfile.TemporaryDirectory() as temp:
    store = Path(temp)
    claims = store / "claims"
    claims.mkdir()
    request = store / "request"
    request.write_text(json.dumps({"jsonrpc":"2.0","id":1,"method":"tools/call",
                                   "params":{"name":"hello","arguments":{"name":"Trigger"}}}) + "\n")
    fixture = """
      import { demoApproval } from './examples/execution-demo.mjs';
      const f = demoApproval();
      console.log(JSON.stringify({receipt:f.receipt,state:f.state,
        key:f.publicKey.export({type:'spki', format:'pem'})}));
    """
    def issue():
        data = json.loads(subprocess.check_output(["node","--input-type=module","-e",fixture],cwd=root))
        for key, value in data.items():
            (store / key).write_text(value if key == "key" else json.dumps(value))
        return ["node", str(root/"bin/trigger-mcp-proxy.mjs"), "--mode","enforce","--human-trigger",
                "--receipt",str(store/"receipt"),"--trust-state",str(store/"state"),
                "--replay-dir",str(claims),"--public-key",str(store/"key"),"--key-id","demo-operator",
                "--require-signature","--resource",data["receipt"]["resource"],
                "--policy-version",data["receipt"]["policy_version"],
                "--","node",str(root/"examples/mcp-demo-server.mjs")]

    review(b"reject CODE", b"operator rejected receipt", issue(), request)
    argv = issue()
    review(None, b"operator review in progress or paused", argv, request)
    decision = json.loads(next(claims.glob("choice-*.json")).read_text())
    resume = [sys.executable, str(root/"bin/operator-choice.py"),"--resume",str(claims),decision["id"]]
    review(b"resume CODE", b"Reopened for a new review.", resume)
    review(b"execute CODE", b"Hello, Trigger.", argv, request)
print("Operator veto, reissue, manual resume and fresh review: PASS")
