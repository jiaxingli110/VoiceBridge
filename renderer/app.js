const LOCAL_SERVER = "http://127.0.0.1:18765";

const state = {
  stream: null,
  audioContext: null,
  sourceNode: null,
  processorNode: null,
  isListening: false,
  isPaused: false,
  isSending: false,
  pendingChunks: [],
  utterances: [],
  generation: 0,
  controller: null,
  starting: false,
  startToken: 0,
  settings: { backend: "hy-mt", terms: {} },
  segmenter: null,
  pendingTranslations: [],
  translationSending: false,
  translationController: null,
};

const els = {
  appShell: document.querySelector(".app-shell"),
  supportText: document.querySelector("#supportText"),
  sourceLang: document.querySelector("#sourceLang"),
  targetLang: document.querySelector("#targetLang"),
  inputSource: document.querySelector("#inputSource"),
  swapLangBtn: document.querySelector("#swapLangBtn"),
  recognitionStatus: document.querySelector("#recognitionStatus"),
  recognitionMode: document.querySelector("#recognitionMode"),
  providerLabel: document.querySelector("#providerLabel"),
  settingsBtn: document.querySelector("#settingsBtn"),
  settingsDrawer: document.querySelector("#settingsDrawer"),
  closeSettingsBtn: document.querySelector("#closeSettingsBtn"),
  saveSettingsBtn: document.querySelector("#saveSettingsBtn"),
  micBtn: document.querySelector("#micBtn"),
  pauseBtn: document.querySelector("#pauseBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  newSessionBtn: document.querySelector("#newSessionBtn"),
  connectionText: document.querySelector("#connectionText"),
  interimBox: document.querySelector("#interimBox"),
  translationPreview: document.querySelector("#translationPreview"),
  sourceList: document.querySelector("#sourceList"),
  targetList: document.querySelector("#targetList"),
  liveTag: document.querySelector("#liveTag"),
  localBackend: document.querySelector("#localBackend"),
  terminology: document.querySelector("#terminology"),
  settingsFeedback: document.querySelector("#settingsFeedback"),
};

function setConnectionText(message) {
  const text = String(message || "");
  els.connectionText.textContent = text;
  els.connectionText.title = text;
}

function setStatus(mode, text) {
  els.recognitionStatus.className = `status-pill ${mode}`;
  els.recognitionStatus.querySelector("strong").textContent = text;
}

function updateListeningUi() {
  els.appShell.classList.toggle("is-listening", state.isListening && !state.isPaused);
  els.micBtn.classList.toggle("active", state.isListening && !state.isPaused);
  els.pauseBtn.disabled = !state.isListening;

  if (state.isListening && !state.isPaused) {
    setStatus("listening", state.isSending ? "识别中" : state.translationSending ? "翻译中" : "监听中");
    els.liveTag.textContent = "Live";
    els.liveTag.classList.add("active");
    els.micBtn.setAttribute("aria-label", "停止监听");
    return;
  }

  if (state.isPaused) {
    setStatus("paused", "已暂停");
    els.liveTag.textContent = "Paused";
    els.liveTag.classList.remove("active");
    els.micBtn.setAttribute("aria-label", "继续监听");
    return;
  }

  setStatus("idle", "Ready");
  els.liveTag.textContent = "Ready";
  els.liveTag.classList.remove("active");
  els.micBtn.setAttribute("aria-label", "开始监听");
}

async function checkLocalServer() {
  try {
    const response = await fetch(`${LOCAL_SERVER}/health`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const tuning = data.tuning ? ` · ${data.tuning}` : "";
    els.supportText.textContent = `本地模型服务已连接：${data.asr_model}${tuning}`;
    els.recognitionMode.textContent = "本地模型";
    els.providerLabel.textContent = data.translate_backend || "nllb";
    setConnectionText(data.models_loaded?.asr ? "本地模型已加载" : "服务已连接，首次识别需要加载模型");
    return true;
  } catch {
    els.supportText.textContent = "本地模型服务未启动";
    els.recognitionMode.textContent = "本地模型";
    els.providerLabel.textContent = "等待本地服务";
    setConnectionText("请先启动本地模型服务");
    return false;
  }
}

async function startLocalTranslation() {
  if (state.starting) return;
  state.starting = true;
  const startToken = ++state.startToken;
  try {
  if (!(await checkLocalServer())) {
    return;
  }

  setConnectionText("正在准备识别和翻译模型，首次启动可能较慢…");
  const warmed = await fetch(`${LOCAL_SERVER}/warmup?backend=${encodeURIComponent(state.settings.backend)}`, { method: "POST" });
  if (!warmed.ok) {
    setConnectionText("模型准备失败，请检查本地服务日志");
    return;
  }
  if (startToken !== state.startToken) return;

  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    setConnectionText("当前运行时不支持麦克风录音");
    return;
  }

  try {
    state.stream = await getInputStream();
    if (startToken !== state.startToken) {
      state.stream.getTracks().forEach(track => track.stop());
      state.stream = null;
      return;
    }

    state.audioContext = new AudioContext({ sampleRate: 48000 });
    state.sourceNode = state.audioContext.createMediaStreamSource(state.stream);
    state.processorNode = state.audioContext.createScriptProcessor(4096, 1, 1);
    const generation = state.generation;
    const sourceLang = els.sourceLang.value;
    const targetLang = els.targetLang.value;
    state.segmenter = new AudioSegmenter({
      infer: async samples => {
        const response = await fetch(`${LOCAL_SERVER}/vad`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" },
          body: samples, signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error(`语音检测失败 ${response.status}`);
        return (await response.json()).probabilities;
      },
      onChunk: ({ samples, overlapSeconds, revision, group }) => {
        if (generation !== state.generation) return;
        enqueueAudio(samples, overlapSeconds, sourceLang, targetLang, generation, revision, `${startToken}:${group}`);
      },
      onError: error => {
        if (generation !== state.generation) return;
        if (state.isListening && !state.isPaused) stopLocalTranslation({ pause: true });
        setConnectionText(error.message || "语音检测失败，已暂停");
      },
    });
    state.processorNode.onaudioprocess = (event) => {
      if (!state.isListening || state.isPaused) return;
      const input = event.inputBuffer.getChannelData(0);
      const pcm = downsampleTo16Bit(input, state.audioContext.sampleRate, 16000);
      state.segmenter?.push(Float32Array.from(pcm, value => value / 32768));
    };
    state.sourceNode.connect(state.processorNode);
    state.processorNode.connect(state.audioContext.destination);

    state.isListening = true;
    state.isPaused = false;
    els.interimBox.textContent = "正在听，说话后会连续输出原文。";
    els.translationPreview.textContent = "译文会跟随本地模型输出。";
    setConnectionText(`${getInputSourceLabel()}已连接，会按较完整的短句识别`);
    updateListeningUi();
  } catch (error) {
    state.stream?.getTracks().forEach((track) => track.stop());
    state.processorNode?.disconnect();
    state.sourceNode?.disconnect();
    state.audioContext?.close();
    setConnectionText(error.message || `无法打开${getInputSourceLabel()}`);
  }
  } catch (error) {
    setConnectionText(error.message || "无法准备本地模型");
  } finally {
    state.starting = false;
  }
}

async function getInputStream() {
  if (els.inputSource.value === "system") {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("当前桌面环境不支持电脑声音捕获");
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    stream.getVideoTracks().forEach((track) => track.stop());
    if (!stream.getAudioTracks().length) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("没有获取到电脑声音，请检查 Windows/Electron 的系统音频捕获权限");
    }
    return stream;
  }

  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
}

function getInputSourceLabel() {
  return els.inputSource.value === "system" ? "电脑声音" : "麦克风";
}

function stopLocalTranslation({ pause = false } = {}) {
  state.startToken += 1;
  state.isPaused = pause;
  const segmenter = state.segmenter;
  state.segmenter = null;
  segmenter?.finish().catch(error => setConnectionText(error.message));
  state.processorNode?.disconnect();
  state.sourceNode?.disconnect();
  state.processorNode = null;
  state.sourceNode = null;
  state.audioContext?.close();
  state.audioContext = null;
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  if (!pause) {
    state.isListening = false;
  }
  setConnectionText(pause ? "已暂停" : `${getInputSourceLabel()}已停止`);
  updateListeningUi();
}

function enqueueAudio(samples, overlapSeconds, sourceLang, targetLang, generation, revision = false, group = null) {
  const wavBlob = encodeWav(samples, 16000, 16000);
  state.pendingChunks.push({ audio: wavBlob, sourceLang, targetLang, generation, overlapSeconds,
    revision, group, settings: { backend: state.settings.backend, terms: { ...state.settings.terms } } });
  if (state.pendingChunks.length >= 3) setConnectionText(`正在处理，积压 ${state.pendingChunks.length} 段语音`);
  flushNextChunk();
  if (state.pendingChunks.length + state.pendingTranslations.length >= 8 && state.isListening && !state.isPaused) {
    stopLocalTranslation({ pause: true });
    setConnectionText("处理积压较多，已暂停收音；已有语音会继续处理");
  }
}

function encodeWav(samples, inputSampleRate, outputSampleRate) {
  const pcm = downsampleTo16Bit(samples, inputSampleRate, outputSampleRate);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outputSampleRate, true);
  view.setUint32(28, outputSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, pcm.length * 2, true);
  let offset = 44;
  for (const sample of pcm) {
    view.setInt16(offset, sample, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function downsampleTo16Bit(samples, inputSampleRate, outputSampleRate) {
  if (inputSampleRate === outputSampleRate) {
    return floatTo16Bit(samples);
  }
  const ratio = inputSampleRate / outputSampleRate;
  const outputLength = Math.floor(samples.length / ratio);
  const result = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(Math.floor((index + 1) * ratio), samples.length);
    let sum = 0;
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) {
      sum += samples[inputIndex];
    }
    result[index] = sum / Math.max(1, end - start);
  }
  return floatTo16Bit(result);
}

function floatTo16Bit(samples) {
  const result = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    result[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return result;
}

function writeAscii(view, offset, text) {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

async function flushNextChunk() {
  if (state.isSending || !state.pendingChunks.length) return;
  const chunk = state.pendingChunks.shift();
  if (chunk.generation !== state.generation) {
    window.setTimeout(flushNextChunk, 0);
    return;
  }
  state.isSending = true;
  const controller = new AbortController();
  state.controller = controller;
  updateListeningUi();

  const form = new FormData();
  form.append("audio", chunk.audio, "speech.wav");
  form.append("source_lang", chunk.sourceLang);
  form.append("target_lang", chunk.targetLang);
  form.append("recognize_only", "true");
  form.append("overlap_seconds", String(chunk.overlapSeconds || 0));
  form.append("source_context", chunk.revision ? "" : getRecentSourceContext());

  try {
    const response = await fetch(`${LOCAL_SERVER}/transcribe-translate`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = "";
      try {
        const data = await response.json();
        detail = data.detail ? `：${data.detail}` : "";
      } catch {
        detail = "";
      }
      throw new Error(`本地服务返回 ${response.status}${detail}`);
    }
    const data = await response.json();
    if (chunk.generation !== state.generation) return;
    if (data.source) {
      const latest = state.utterances.at(-1);
      const previous = chunk.revision && latest?.group === chunk.group ? latest : null;
      const context = (previous ? state.utterances.slice(0, -1).slice(-3).map(row => row.sourceText).join(" ") : getRecentSourceContext()).slice(-1200);
      const item = previous || addUtterance(data.source, "翻译中…");
      item.sourceText = data.source;
      item.targetText = "翻译中…";
      item.version = (item.version || 0) + 1;
      item.group = chunk.group;
      renderUtterances();
      state.pendingTranslations.push({ chunk, item, context, version: item.version, recognitionMs: data.timings_ms?.recognition });
      flushNextTranslation();
    } else {
      setConnectionText("未检测到清晰语音，继续监听");
    }
  } catch (error) {
    if (chunk.generation !== state.generation || error.name === "AbortError") return;
    const message = error.message || "本地识别失败";
    if (message.includes("Failed to fetch")) {
      setConnectionText("本地模型服务未启动或已退出，请重新运行 dist\\VoiceBridge.exe");
      stopLocalTranslation({ pause: true });
    } else {
      setConnectionText(message);
    }
  } finally {
    state.controller = null;
    state.isSending = false;
    updateListeningUi();
    window.setTimeout(flushNextChunk, 10);
  }
}

async function flushNextTranslation() {
  if (state.translationSending || !state.pendingTranslations.length) return;
  const { chunk, item, context, recognitionMs, version } = state.pendingTranslations.shift();
  if (chunk.generation !== state.generation || item.version !== version) {
    window.setTimeout(flushNextTranslation, 0);
    return;
  }
  state.translationSending = true;
  updateListeningUi();
  const controller = new AbortController();
  state.translationController = controller;
  try {
    const response = await fetch(`${LOCAL_SERVER}/translate`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify({ text: item.sourceText, source_lang: chunk.sourceLang,
        target_lang: chunk.targetLang, context, backend: chunk.settings?.backend || state.settings.backend,
        terms: chunk.settings?.terms || state.settings.terms }),
    });
    if (!response.ok) throw new Error(`翻译服务返回 ${response.status}`);
    const result = await response.json();
    if (chunk.generation !== state.generation || item.version !== version) return;
    item.targetText = result.target;
    renderUtterances();
    setConnectionText(`${result.backend}${result.warning ? "（已回退）" : ""} · 识别 ${recognitionMs ?? "?"} ms · 翻译 ${result.timings_ms?.translation ?? "?"} ms · 待处理 ${state.pendingChunks.length + state.pendingTranslations.length} 段`);
  } catch (error) {
    if (chunk.generation !== state.generation || item.version !== version || error.name === "AbortError") return;
    item.targetText = "翻译失败，请检查模型服务";
    renderUtterances();
    setConnectionText(error.message);
  } finally {
    state.translationController = null;
    state.translationSending = false;
    updateListeningUi();
    window.setTimeout(flushNextTranslation, 0);
  }
}

function addUtterance(sourceText, targetText) {
  const item = {
    id: crypto.randomUUID(),
    sourceText,
    targetText,
    createdAt: new Date(),
  };
  state.utterances.push(item);
  renderUtterances();
  return item;
}

function getRecentSourceContext() {
  return state.utterances
    .slice(-4)
    .map((item) => item.sourceText)
    .filter(Boolean)
    .join(" ")
    .slice(-500);
}

function renderUtterances() {
  els.sourceList.innerHTML = "";
  els.targetList.innerHTML = "";
  const sourceText = state.utterances.map((item) => item.sourceText).filter(Boolean).join("\n");
  const targetText = state.utterances.map((item) => item.targetText).filter(Boolean).join("\n");
  els.interimBox.textContent = sourceText || "点击下方麦克风开始说话。";
  els.translationPreview.textContent = targetText || "译文会实时出现在这里。";
  els.interimBox.scrollTop = els.interimBox.scrollHeight;
  els.translationPreview.scrollTop = els.translationPreview.scrollHeight;
}

function clearSession() {
  if (state.isListening || state.starting) stopLocalTranslation({ pause: true });
  state.generation += 1;
  state.controller?.abort();
  state.translationController?.abort();
  state.pendingChunks = [];
  state.pendingTranslations = [];
  state.utterances = [];
  renderUtterances();
  els.interimBox.textContent = "点击下方麦克风开始说话。";
  els.translationPreview.textContent = "译文会实时出现在这里。";
}

function exportTranscript() {
  if (!state.utterances.length) {
    setConnectionText("暂无可导出的内容");
    return;
  }
  const lines = [...state.utterances]
    .map((item) => `[${item.createdAt.toLocaleString()}]\n原文：${item.sourceText}\n译文：${item.targetText}`)
    .join("\n\n");
  const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `voicebridge-${Date.now()}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

function openSettings() {
  els.settingsDrawer.classList.add("open");
  els.settingsDrawer.setAttribute("aria-hidden", "false");
}

function closeSettings() {
  els.settingsDrawer.classList.remove("open");
  els.settingsDrawer.setAttribute("aria-hidden", "true");
}

function saveSettings() {
  const terms = {};
  for (const line of els.terminology.value.split(/\r?\n/).filter(line => line.trim())) {
    const split = line.indexOf("=");
    if (split <= 0 || !line.slice(split + 1).trim()) {
      els.settingsFeedback.textContent = "术语格式不正确，请使用：原词=译词";
      return;
    }
    terms[line.slice(0, split).trim()] = line.slice(split + 1).trim();
  }
  if (Object.keys(terms).length > 100) {
    els.settingsFeedback.textContent = "术语表最多支持 100 项";
    return;
  }
  const settings = { backend: els.localBackend.value, terms };
  try {
    localStorage.setItem("voicebridge-local-settings", JSON.stringify(settings));
    state.settings = settings;
    els.settingsFeedback.textContent = "已保存，新语音片段使用新设置";
    closeSettings();
  } catch {
    els.settingsFeedback.textContent = "设置未能保存，请检查本地存储权限";
  }
}

function loadSettings() {
  try {
    const settings = JSON.parse(localStorage.getItem("voicebridge-local-settings") || "null");
    if (settings && ["hy-mt", "nllb"].includes(settings.backend) && settings.terms && typeof settings.terms === "object") {
      state.settings = settings;
    }
  } catch { /* Keep defaults if local preferences are unavailable. */ }
  els.localBackend.value = state.settings.backend;
  els.terminology.value = Object.entries(state.settings.terms).map(([key, value]) => `${key}=${value}`).join("\n");
}

function swapLanguages() {
  if (state.isListening) stopLocalTranslation({ pause: true });
  clearSession();
  const sourceTranslateCode = getSelectedSourceTranslateCode();
  const targetCode = els.targetLang.value;
  const sourceOption = [...els.sourceLang.options].find((option) => option.dataset.translate === targetCode);
  if (sourceOption) els.sourceLang.value = sourceOption.value;
  els.targetLang.value = sourceTranslateCode;
}

function getSelectedSourceTranslateCode() {
  return els.sourceLang.selectedOptions[0]?.dataset.translate || "en";
}

function bindEvents() {
  els.micBtn.addEventListener("click", () => {
    if (state.starting) {
      stopLocalTranslation();
      return;
    }
    if (state.isListening && !state.isPaused) {
      stopLocalTranslation();
      return;
    }
    startLocalTranslation();
  });
  els.pauseBtn.addEventListener("click", () => {
    if (!state.isListening) return;
    stopLocalTranslation({ pause: true });
  });
  els.clearBtn.addEventListener("click", clearSession);
  els.newSessionBtn.addEventListener("click", clearSession);
  els.exportBtn.addEventListener("click", exportTranscript);
  els.settingsBtn.addEventListener("click", openSettings);
  els.closeSettingsBtn.addEventListener("click", closeSettings);
  els.saveSettingsBtn.addEventListener("click", saveSettings);
  els.swapLangBtn.addEventListener("click", swapLanguages);
  els.sourceLang.addEventListener("change", () => {
    if (state.isListening) stopLocalTranslation({ pause: true });
    clearSession();
  });
  els.targetLang.addEventListener("change", () => {
    if (state.isListening) stopLocalTranslation({ pause: true });
    clearSession();
  });
  els.inputSource.addEventListener("change", () => {
    if (state.isListening) stopLocalTranslation({ pause: true });
  });
}

function init() {
  loadSettings();
  bindEvents();
  clearSession();
  updateListeningUi();
  checkLocalServer();
}

init();
