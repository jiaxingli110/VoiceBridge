import os
import re
import site
import tempfile
import traceback
import json
from threading import Lock
from urllib.request import Request, urlopen
from time import perf_counter
from functools import lru_cache
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
MODEL_DIR = APP_DIR / "models"
CACHE_DIR = MODEL_DIR / "cache"
LOG_FILE = APP_DIR / "local_server.log"
CACHE_DIR.mkdir(parents=True, exist_ok=True)
os.environ.setdefault("HF_HOME", str(CACHE_DIR))
os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(CACHE_DIR / "hub"))
os.environ.setdefault("TRANSFORMERS_CACHE", str(CACHE_DIR / "transformers"))

if os.name == "nt":
    dll_dirs = []
    for site_dir in site.getsitepackages():
        for rel in (
            "nvidia/cublas/bin",
            "nvidia/cudnn/bin",
            "nvidia/cuda_runtime/bin",
            "nvidia/cuda_nvrtc/bin",
        ):
            dll_dir = Path(site_dir) / rel
            if dll_dir.exists():
                os.add_dll_directory(str(dll_dir))
                dll_dirs.append(str(dll_dir))
    if dll_dirs:
        os.environ["PATH"] = os.pathsep.join(dll_dirs + [os.environ.get("PATH", "")])

import ctranslate2
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request as FastAPIRequest
from starlette.concurrency import run_in_threadpool
from faster_whisper.vad import get_vad_model
import numpy as np
from fastapi.middleware.cors import CORSMiddleware
from faster_whisper import WhisperModel
from huggingface_hub import snapshot_download
from transformers import AutoTokenizer
from pydantic import BaseModel, Field
from typing import Literal


ASR_MODEL = os.environ.get("VOICEBRIDGE_ASR_MODEL", "large-v3-turbo")
TRANSLATE_MODEL = os.environ.get("VOICEBRIDGE_TRANSLATE_MODEL", "Tushe/nllb-200-600M-ct2-int8")
TUNING_VERSION = "realtime-context-v5"
TRANSLATE_BACKEND = os.environ.get("VOICEBRIDGE_TRANSLATE_BACKEND", "hy-mt")
HY_MODEL = os.environ.get("VOICEBRIDGE_HY_MODEL", "hf.co/tencent/HY-MT1.5-1.8B-GGUF:Q4_K_M")
OLLAMA_URL = os.environ.get("VOICEBRIDGE_OLLAMA_URL", "http://127.0.0.1:11434")
translation_lock = Lock()
recognition_lock = Lock()
HALLUCINATION_RE = re.compile(r"^(you\s*){1,}$|^(uh|um|hmm|啊|嗯|呃|えー|あの)[\s,.。！？!?-]*$", re.IGNORECASE)

LANG = {
    "en": {"whisper": "en", "nllb": "eng_Latn"},
    "en-US": {"whisper": "en", "nllb": "eng_Latn"},
    "zh": {"whisper": "zh", "nllb": "zho_Hans"},
    "zh-CN": {"whisper": "zh", "nllb": "zho_Hans"},
    "ja": {"whisper": "ja", "nllb": "jpn_Jpan"},
    "ja-JP": {"whisper": "ja", "nllb": "jpn_Jpan"},
}

app = FastAPI(title="VoiceBridge Local Server")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def get_asr_model():
    return WhisperModel(ASR_MODEL, device="cuda", compute_type="int8_float16")


@lru_cache(maxsize=1)
def get_translation_assets():
    model_path = snapshot_download(
        repo_id=TRANSLATE_MODEL,
        local_dir=MODEL_DIR / "nllb-ct2-int8",
        local_dir_use_symlinks=False,
        cache_dir=CACHE_DIR / "hub",
    )
    tokenizer = AutoTokenizer.from_pretrained(
        "facebook/nllb-200-distilled-600M",
        cache_dir=CACHE_DIR / "transformers",
    )
    translator = ctranslate2.Translator(model_path, device="cuda", compute_type="int8")
    return tokenizer, translator


def map_lang(value: str, field: str) -> str:
    return LANG.get(value, LANG["en"])[field]


def translate_nllb(text: str, source_lang: str, target_lang: str) -> str:
    if not text.strip():
        return ""

    src = map_lang(source_lang, "nllb")
    tgt = map_lang(target_lang, "nllb")
    if src == tgt:
        return text

    tokenizer, translator = get_translation_assets()
    tokenizer.src_lang = src
    source_tokens = tokenizer.convert_ids_to_tokens(tokenizer.encode(text))
    target_prefix = [tgt]
    results = translator.translate_batch(
        [source_tokens],
        target_prefix=[target_prefix],
        beam_size=3,
        max_decoding_length=160,
    )
    output_tokens = results[0].hypotheses[0]
    if output_tokens and output_tokens[0] == tgt:
        output_tokens = output_tokens[1:]
    return tokenizer.decode(tokenizer.convert_tokens_to_ids(output_tokens), skip_special_tokens=True).strip()


def translate_text(text: str, source_lang: str, target_lang: str, context: str = "", terms: dict | None = None, backend: str | None = None):
    if not text.strip() or map_lang(source_lang, "nllb") == map_lang(target_lang, "nllb"):
        return text
    with translation_lock:
        if (backend or TRANSLATE_BACKEND) == "hy-mt":
            language = {"eng_Latn": "英语", "zho_Hans": "中文", "jpn_Jpan": "日语"}[map_lang(target_lang, "nllb")]
            prompt = ""
            if terms:
                prompt += "参考下面的翻译：\n" + "\n".join(f"{src} 翻译成 {tgt}" for src, tgt in terms.items()) + "\n\n"
            if context:
                prompt += f"{context[-1200:]}\n参考上面的信息，把下面的文本翻译成{language}，注意不需要翻译上文，也不要额外解释：\n{text}"
            else:
                prompt += f"将以下文本翻译为{language}，注意只需要输出翻译后的结果，不要额外解释：\n{text}"
            # Ollama's automatic GGUF template conversion corrupts this model's prompt.
            raw_prompt = "<｜hy_begin▁of▁sentence｜><｜hy_User｜>" + prompt + "<｜hy_Assistant｜>"
            request = Request(OLLAMA_URL + "/api/generate", data=json.dumps({
                "model": HY_MODEL, "prompt": raw_prompt, "raw": True,
                "stream": False, "keep_alive": "10m",
                "options": {"temperature": 0, "num_ctx": 4096, "num_predict": 256,
                            "stop": ["<｜hy_place▁holder▁no▁2｜>", "<｜hy_place▁holder▁no▁8｜>"]},
            }).encode(), headers={"Content-Type": "application/json"})
            with urlopen(request, timeout=60) as response:
                result = json.load(response)
            output = result["response"].strip()
            if not output or result.get("done_reason") == "length":
                raise ValueError("HY-MT returned empty or truncated translation")
            return output
        return translate_nllb(text, source_lang, target_lang)


class TranslationRequest(BaseModel):
    text: str = Field(max_length=6000)
    source_lang: str = "en-US"
    target_lang: str = "zh"
    context: str = Field(default="", max_length=1200)
    terms: dict[str, str] = Field(default_factory=dict, max_length=100)
    backend: Literal["hy-mt", "nllb"] | None = None


@app.post("/translate")
def translate(request: TranslationRequest):
    started = perf_counter()
    backend = request.backend or TRANSLATE_BACKEND
    warning = None
    try:
        target = translate_text(request.text, request.source_lang, request.target_lang, request.context, request.terms, backend)
    except Exception as exc:
        if backend != "hy-mt":
            raise HTTPException(status_code=500, detail=str(exc)) from exc
        with translation_lock:
            target = translate_nllb(request.text, request.source_lang, request.target_lang)
        backend = "nllb"
        warning = "HY-MT unavailable; used NLLB fallback"
    return {"target": target, "backend": backend, "warning": warning,
            "timings_ms": {"translation": round((perf_counter() - started) * 1000)}}


def clean_segment_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def is_low_confidence_segment(segment) -> bool:
    text = clean_segment_text(segment.text).strip(" ,，.。!?！？")
    if not text:
        return True
    if HALLUCINATION_RE.match(text):
        return True
    if len(text) <= 3 and getattr(segment, "avg_logprob", 0.0) < -0.45:
        return True
    if getattr(segment, "no_speech_prob", 0.0) > 0.75:
        return True
    if getattr(segment, "avg_logprob", 0.0) < -1.0:
        return True
    words = text.lower().split()
    if len(words) >= 3 and len(set(words)) == 1:
        return True
    return False


def collect_source_text(segments) -> str:
    texts = []
    for segment in segments:
        if is_low_confidence_segment(segment):
            continue
        text = clean_segment_text(segment.text)
        if text:
            texts.append(text)
    return " ".join(texts).strip()


@app.get("/health")
def health():
    return {
        "ok": True,
        "asr_model": ASR_MODEL,
        "translate_model": TRANSLATE_MODEL,
        "translate_backend": TRANSLATE_BACKEND,
        "hy_model": HY_MODEL,
        "models_loaded": {"asr": bool(get_asr_model.cache_info().currsize), "nllb": bool(get_translation_assets.cache_info().currsize)},
        "tuning": TUNING_VERSION,
        "languages": ["en", "zh", "ja"],
    }


@app.post("/warmup")
def warmup(backend: Literal["hy-mt", "nllb"] | None = None):
    with recognition_lock:
        model = get_asr_model()
        # Exercise CUDA decoding too, rather than only constructing the model.
        list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en",
                              vad_filter=False, beam_size=1, without_timestamps=True)[0])
    get_vad_model()(np.zeros((1, 512), dtype=np.float32))
    result = translate(TranslationRequest(text="Hello.", source_lang="en", target_lang="zh", backend=backend))
    return {"ok": True, "backend": result["backend"], "warning": result["warning"]}


@app.post("/vad")
async def detect_speech(request: FastAPIRequest):
    # 16 kHz little-endian float PCM, at most two seconds per request.
    body = await request.body()
    if not body or len(body) % (512 * 4) or len(body) > 32768 * 4:
        raise HTTPException(status_code=400, detail="Expected up to 32768 float32 PCM samples in 512-sample frames")
    audio = np.frombuffer(body, dtype="<f4").copy()
    if not np.isfinite(audio).all():
        raise HTTPException(status_code=400, detail="Non-finite audio samples")
    probabilities = await run_in_threadpool(lambda: get_vad_model()(audio.reshape(1, -1)).reshape(-1).tolist())
    return {"probabilities": probabilities}


@app.post("/transcribe-translate")
def transcribe_translate(
    audio: UploadFile = File(...),
    source_lang: str = Form("en-US"),
    target_lang: str = Form("zh"),
    source_context: str = Form(""),
    recognize_only: bool = Form(False),
    overlap_seconds: float = Form(0, ge=0, le=0.5),
):
    suffix = Path(audio.filename or "audio.webm").suffix or ".webm"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp:
        temp.write(audio.file.read())
        temp_path = temp.name

    try:
        with recognition_lock:
            return process_audio(temp_path, source_lang, target_lang, source_context, recognize_only, overlap_seconds)
    except Exception as exc:
        detail = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        LOG_FILE.write_text(detail, encoding="utf-8")
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        try:
            os.remove(temp_path)
        except OSError:
            pass


def process_audio(temp_path, source_lang, target_lang, source_context, recognize_only=False, overlap_seconds=0):
    started = perf_counter()
    segments, info = get_asr_model().transcribe(
        temp_path,
        language=map_lang(source_lang, "whisper"),
        vad_filter=True,
        word_timestamps=overlap_seconds > 0,
        vad_parameters={
            "threshold": 0.5,
            "min_speech_duration_ms": 150,
            "min_silence_duration_ms": 550,
            "speech_pad_ms": 300,
        },
        beam_size=3,
        best_of=3,
        temperature=0.0,
        compression_ratio_threshold=2.0,
        log_prob_threshold=-0.8,
        no_speech_threshold=0.65,
        initial_prompt=source_context.strip()[-500:] or None,
        condition_on_previous_text=False,
        without_timestamps=True,
    )
    if overlap_seconds:
        # Remove only words fully inside the repeated audio, not text matches.
        kept = []
        for segment in segments:
            if is_low_confidence_segment(segment):
                continue
            kept.extend(word.word for word in (segment.words or []) if word.end > overlap_seconds)
        source_text = "".join(kept).strip()
    else:
        source_text = collect_source_text(segments)
    recognized = perf_counter()
    target_text = translate_text(source_text, source_lang, target_lang) if source_text and not recognize_only else ""
    translated = perf_counter()
    return {
        "source": source_text,
        "target": target_text,
        "detected_language": info.language,
        "duration": info.duration,
        "timings_ms": {
            "recognition": round((recognized - started) * 1000),
            "translation": round((translated - recognized) * 1000),
            "total": round((translated - started) * 1000),
        },
    }
