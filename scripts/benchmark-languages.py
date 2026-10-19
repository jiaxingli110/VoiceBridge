"""Small multilingual and terminology sanity check, not an accuracy benchmark."""
import json
import sys
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_server import server

cases = [
    ("zh-CN", "en", "如果错误率超过百分之五，请回滚到上一个版本。", {}),
    ("ja-JP", "zh", "会議の開始時間を午後三時に変更してください。", {}),
    ("en-US", "ja", "Please move the meeting to three in the afternoon.", {}),
    ("en-US", "zh", "VoiceBridge supports rollback.", {"VoiceBridge": "语桥", "rollback": "回滚"}),
]
results = []
for source, target, text, terms in cases:
    started = perf_counter()
    result = server.translate(server.TranslationRequest(text=text, source_lang=source,
                              target_lang=target, terms=terms, backend="hy-mt"))
    result.update(source=text, source_lang=source, target_lang=target,
                  total_ms=round((perf_counter() - started) * 1000))
    results.append(result)
    print(json.dumps(result, ensure_ascii=True), flush=True)
output = Path("work/languages-benchmark.json")
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
assert all(row["backend"] == "hy-mt" and row["target"] for row in results)
assert "语桥" in results[-1]["target"] and "回滚" in results[-1]["target"]
