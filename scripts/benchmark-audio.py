"""Exercise the actual Whisper -> translation pipeline with a local WAV."""
import json
import sys
from pathlib import Path
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_server import server

audio = Path(sys.argv[1])
results = []
for run in range(2):
    started = perf_counter()
    result = server.process_audio(str(audio), "en-US", "zh", "", recognize_only=True)
    recognized = perf_counter()
    translation = server.translate(server.TranslationRequest(text=result["source"]))
    result.update(translation)
    result["recognition_ms"] = round((recognized - started) * 1000)
    result["total_ms"] = round((perf_counter() - started) * 1000)
    result["run"] = run
    results.append(result)
    print(json.dumps(result, ensure_ascii=True), flush=True)
output = Path("work/audio-benchmark.json")
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
