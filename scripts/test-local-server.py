import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from local_server import server


class LocalServerTests(unittest.TestCase):
    def test_punctuation_and_short_answers(self):
        self.assertEqual(server.collect_source_text([SimpleNamespace(text="Yes!")]), "Yes!")
        self.assertEqual(server.collect_source_text([SimpleNamespace(text="好的。")]), "好的。")

    def test_recognition_returns_before_translation(self):
        model = SimpleNamespace(transcribe=lambda *args, **kwargs: (
            iter([SimpleNamespace(text="Hello!")]), SimpleNamespace(language="en", duration=1)))
        with patch.object(server, "get_asr_model", return_value=model), patch.object(server, "translate_text") as translation:
            result = server.process_audio("unused.wav", "en", "zh", "", recognize_only=True)
        self.assertEqual(result["source"], "Hello!")
        self.assertEqual(result["target"], "")
        translation.assert_not_called()

    def test_fallback_is_explicit(self):
        with patch.object(server, "TRANSLATE_BACKEND", "hy-mt"), \
             patch.object(server, "translate_text", side_effect=OSError("offline")), \
             patch.object(server, "translate_nllb", return_value="你好"):
            result = server.translate(server.TranslationRequest(text="Hello"))
        self.assertEqual(result["backend"], "nllb")
        self.assertIsNotNone(result["warning"])

    def test_same_language_does_not_load_models(self):
        with patch.object(server, "get_translation_assets") as assets:
            self.assertEqual(server.translate_text("你好", "zh-CN", "zh"), "你好")
        assets.assert_not_called()

    def test_overlap_keeps_boundary_crossing_word(self):
        segment = SimpleNamespace(text="old new!", words=[
            SimpleNamespace(word="old", end=0.2),
            SimpleNamespace(word=" new!", end=0.4)])
        model = SimpleNamespace(transcribe=lambda *args, **kwargs: (
            iter([segment]), SimpleNamespace(language="en", duration=1)))
        with patch.object(server, "get_asr_model", return_value=model):
            result = server.process_audio("unused.wav", "en", "zh", "", True, 0.256)
        self.assertEqual(result["source"], "new!")


if __name__ == "__main__":
    unittest.main()
