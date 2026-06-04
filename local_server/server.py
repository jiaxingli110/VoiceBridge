import os
import re
import site
import tempfile
import traceback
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
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from faster_whisper import WhisperModel
from huggingface_hub import snapshot_download
from transformers import AutoTokenizer


ASR_MODEL = os.environ.get("VOICEBRIDGE_ASR_MODEL", "large-v3-turbo")
TRANSLATE_MODEL = os.environ.get("VOICEBRIDGE_TRANSLATE_MODEL", "Tushe/nllb-200-600M-ct2-int8")
TUNING_VERSION = "caption-accuracy-v4"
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


def translate_text(text: str, source_lang: str, target_lang: str) -> str:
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


def clean_segment_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip(" \t\r\n,，.。!?！？")


def is_low_confidence_segment(segment) -> bool:
    text = clean_segment_text(segment.text)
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
        "tuning": TUNING_VERSION,
        "languages": ["en", "zh", "ja"],
    }


@app.post("/transcribe-translate")
async def transcribe_translate(
    audio: UploadFile = File(...),
    source_lang: str = Form("en-US"),
    target_lang: str = Form("zh"),
    source_context: str = Form(""),
):
    suffix = Path(audio.filename or "audio.webm").suffix or ".webm"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp:
        temp.write(await audio.read())
        temp_path = temp.name

    try:
        whisper_lang = map_lang(source_lang, "whisper")
        segments, info = get_asr_model().transcribe(
            temp_path,
            language=whisper_lang,
            vad_filter=True,
            vad_parameters={
                "threshold": 0.5,
                "min_speech_duration_ms": 300,
                "min_silence_duration_ms": 850,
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
        source_text = collect_source_text(segments)
        target_text = translate_text(source_text, source_lang, target_lang) if source_text else ""
        return {
            "source": source_text,
            "target": target_text,
            "detected_language": info.language,
            "duration": info.duration,
        }
    except Exception as exc:
        detail = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        LOG_FILE.write_text(detail, encoding="utf-8")
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        try:
            os.remove(temp_path)
        except OSError:
            pass
