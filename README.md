# VoiceBridge

VoiceBridge is a Windows desktop real-time voice translation assistant. It listens to microphone input or system audio, transcribes speech locally with faster-whisper, and translates English, Chinese, and Japanese using HY-MT1.5-1.8B via local Ollama, with NLLB CTranslate2 fallback.

## Project Structure

- `renderer/` - HTML, CSS, and browser-side audio capture UI
- `desktop/` - Electron main process and preload bridge
- `local_server/` - FastAPI local ASR and translation service
- `assets/` - app icons
- `scripts/` - optional helper scripts for local debugging
- `tools/` - launcher source and build utilities

## Development

Install Electron dependencies:

```powershell
npm install
```

Start the local model service:

```powershell
.\scripts\启动本地模型服务.cmd
```

Run the desktop app:

```powershell
npm run start
```

Run syntax checks:

```powershell
npm run check
```

## Translation Setup

Install and start Ollama, then download the official quantized translation model:

```powershell
ollama pull hf.co/tencent/HY-MT1.5-1.8B-GGUF:Q4_K_M
```

The server uses HY-MT by default. Set `VOICEBRIDGE_TRANSLATE_BACKEND=nllb` before starting the server to use the previous backend. `VOICEBRIDGE_HY_MODEL` and `VOICEBRIDGE_OLLAMA_URL` override the Ollama model and URL. HY-MT failures fall back to NLLB; the client reports the actual backend and fallback status. Both models run locally after downloading.

HY-MT receives recent source context; `/translate` also accepts a `terms` dictionary for terminology. The bundled official HY-MT1.5 model uses its original raw prompt template because automatic Ollama template conversion produced invalid output in testing. Alternative model families require their own prompt adapter.

The desktop settings offer HY-MT/NLLB selection and a persistent terminology editor (`source=translation`, one entry per line). Changes apply to newly captured clips.

Capture sends 256 ms PCM batches to local `/vad`, using the bundled Silero neural model with rolling context. Roughly 576 ms of non-speech ends a phrase; pauses after four seconds are preferred, with a six-second provisional cap. Short replies of at least 160 ms of detected speech are retained. Continuous phrases are re-decoded from their beginning for bounded revision windows of about 18 seconds, replacing provisional originals/translations instead of concatenating duplicate boundary text. At the revision-window limit, a short overlap is filtered using word timestamps. Long monologues and noisy environments still need broader testing.

Recognition and translation have independent ordered queues: the next recognition can run while the previous translation is pending. Originals appear first, stale provisional translations cannot overwrite revised results, stop/pause drains queued audio, and clear/language changes invalidate old results. Eight queued clips pause capture instead of dropping speech silently. Clearing a session pauses capture; the microphone button resumes it. Clicking the microphone again during model preparation cancels that capture start.

Before capture, `/warmup` exercises CUDA decoding, neural VAD and the selected translation backend. `/health` distinguishes ASR loading from server availability. Models can still cold-load again after process restart or eviction.

Validation and reproducible benchmarks (use the Python environment with `local_server/requirements.txt` installed):

```powershell
node scripts/test-realtime.cjs
node scripts/test-audio-segmenter.cjs
python scripts/test-local-server.py
python scripts/benchmark-translation.py
python scripts/benchmark-audio.py path/to/english.wav
node scripts/benchmark-live.cjs path/to/english.wav
node scripts/benchmark-live.cjs path/to/english.wav --continuous
python scripts/benchmark-languages.py
```

Benchmarks write local results to `work/`. They are small sanity samples, not accuracy benchmarks or guarantees of microphone latency.

## Generated Files

The repository intentionally ignores generated/runtime folders such as `node_modules/`, `dist/`, and `local_server/models/`. Local model files and packaged Electron runtime files are large build artifacts and should be downloaded or generated locally.
