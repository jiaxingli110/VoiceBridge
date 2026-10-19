# Realtime Translation Trial

Tested on 2026-10-19 with RTX 5060 Ti 16 GB, faster-whisper large-v3-turbo (INT8/FP16), NLLB-600M (INT8), and official HY-MT1.5-1.8B GGUF Q4_K_M through local Ollama.

## Observations

- Four English-to-Chinese sanity cases, warm translation only: NLLB 37-101 ms; HY-MT 74-162 ms. This is a single run, not a throughput or accuracy benchmark.
- NLLB translated "It's on the house" as "这是房子的代价". HY-MT with restaurant context produced "这是免费的。".
- NLLB interpreted deployment rollback as postponing deployment. HY-MT produced "如果错误率超过5%，请回滚到上一个版本。".
- A 10.1129-second synthetic English WAV was recognized correctly. Warm ASR took 232 ms, translation 173 ms, total 406 ms excluding capture and transport. The cold run took 19,156 ms. These are whole-file measurements, not live subtitle latency.
- Real HTTP `/translate` smoke test returned HY-MT, no fallback, and a correct translation in 102 ms.
- Automatic Ollama chat-template conversion for the official GGUF was malformed. Raw generation with the official model's user/assistant delimiters fixed invalid output. The official Chinese contextual-translation prompt also prevented translation of context labels.

## Implemented

- Retain short replies and a short pre-roll; submit on a 550 ms quiet interval, with a 6-second hard cap.
- Continue server-side Silero VAD, reduced minimum speech duration to 150 ms.
- Separate recognition and translation HTTP requests so originals appear first.
- Preserve pending audio on stop/pause; discard stale responses on clear/language changes.
- Snapshot source/target languages on queued chunks; pause capture at eight queued chunks.
- Default HY-MT with explicit NLLB fallback; context and terminology-capable translation API.
- Serialize shared tokenizer access and keep synchronous inference off the ASGI event loop.
- Add model preparation before capture and distinguish server availability from ASR loading.

## Follow-up Implementation and Verification

- Added `/vad` with actual Silero inference over rolling local PCM batches, replacing client energy threshold endpointing.
- Split recognition and translation into independent ordered queues. Tests verify subsequent recognition starts before preceding translation completes.
- Forced-boundary testing initially produced duplicated words with overlap timestamps alone. Bounded complete-phrase re-decoding now revises the prior utterance and its translation. Version guards prevent old translations from overwriting revisions. The revised eight-second continuous test contains the complete expected text with no duplicated final words.
- Natural-pause test split the 10-second English sample into two utterances; ASR took 212/257 ms and translation 204/136 ms. These are inference times, excluding capture, endpoint waiting and transport.
- Added desktop backend choice and persisted terminology editor; hidden Electron checks verified script loading and settings across reload. Settings screenshot is stored locally in `work/settings-preview.png`.
- Real HTTP silence VAD test passed. Translation sanity samples passed for Chinese-to-English, Japanese-to-Chinese, English-to-Japanese and terminology constraints. Translation times in that run were 109-340 ms; this is not a broad accuracy evaluation.
- Model warmup now exercises CUDA decoding and Silero, not only weight loading.

## Remaining Evaluation

- Noise, quiet speech and real microphone/loopback timing require longer field recordings. Current audio tests use a synthetic clear English sample.
- Revision windows are bounded to approximately 18 seconds. Longer continuous speech still falls back to overlap timestamps; this boundary needs more evaluation.
- Qwen3-ASR and Hy-MT2 are not installed or evaluated in this trial.
- No broad Chinese/Japanese ASR, accent, noisy-room, or packaged Electron end-to-end quality test has been completed. Multilingual text translation has only small sanity checks.
