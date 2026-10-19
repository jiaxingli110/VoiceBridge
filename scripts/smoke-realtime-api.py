"""Run a disposable local API server and test real recognition/translation endpoints."""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
base = "http://127.0.0.1:18767"
process = subprocess.Popen([sys.executable, "-m", "uvicorn", "local_server.server:app",
                            "--host", "127.0.0.1", "--port", "18767"], cwd=root,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError("test server exited")
        try:
            with urllib.request.urlopen(base + "/health", timeout=1) as response:
                assert json.load(response)["translate_backend"] == "hy-mt"
            break
        except OSError:
            time.sleep(0.1)
    else:
        raise RuntimeError("server did not become ready")
    silence = bytes(4096 * 4)
    vad_request = urllib.request.Request(base + "/vad", data=silence,
                                         headers={"Content-Type": "application/octet-stream"})
    with urllib.request.urlopen(vad_request, timeout=20) as response:
        probabilities = json.load(response)["probabilities"]
    assert len(probabilities) == 8 and max(probabilities) < 0.5, probabilities
    request = urllib.request.Request(base + "/translate", data=json.dumps({
        "text": "It's on the house.", "context": "We are at a restaurant.",
        "source_lang": "en", "target_lang": "zh"
    }).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as response:
        result = json.load(response)
    assert result["backend"] == "hy-mt", result
    assert "免费" in result["target"], result
    print(json.dumps(result, ensure_ascii=True))
    print("Real HTTP neural VAD and translation smoke test passed")
finally:
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
