"""Compare warm NLLB and HY-MT translations using the same inputs."""
import json
import sys
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_server import server

CASES = [
    ("Yes, please.", ""),
    ("It's on the house.", "We are at a restaurant. The waiter offers us dessert."),
    ("Please roll back the deployment if the error rate exceeds five percent.", "We are discussing a software release."),
    ("She said it would be ready by Friday, but I haven't received it yet.", "Alice is preparing the quarterly report."),
]

results = []
for backend in ("nllb", "hy-mt"):
    server.TRANSLATE_BACKEND = backend
    for text, context in [("Hello.", ""), *CASES]:
        started = perf_counter()
        try:
            output = server.translate_text(text, "en-US", "zh", context)
            row = {"backend": backend, "source": text, "context": context,
                   "target": output, "ms": round((perf_counter() - started) * 1000),
                   "warmup": text == "Hello."}
        except Exception as exc:
            row = {"backend": backend, "source": text, "error": str(exc)}
        results.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)

output_path = Path(__file__).resolve().parents[1] / "work" / "translation-benchmark.json"
output_path.parent.mkdir(parents=True, exist_ok=True)
output_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
