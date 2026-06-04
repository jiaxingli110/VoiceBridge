const LOCAL_SERVER = "http://127.0.0.1:8765";
const CHUNK_MS = 5000;
const MIN_AUDIO_SECONDS = 1.8;
const RMS_GATE = 0.014;
const PEAK_GATE = 0.06;

const state = {
  recorder: null,
  stream: null,
  audioContext: null,
  sourceNode: null,
  processorNode: null,
  recordingTimer: null,
  audioBuffers: [],
  isListening: false,
  isPaused: false,
  isSending: false,
  pendingChunks: [],
  utterances: [],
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
    setStatus("listening", state.isSending ? "识别中" : "监听中");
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
    els.providerLabel.textContent = data.tuning || "faster-whisper + NLLB";
    setConnectionText("本地模型就绪");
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
  if (!(await checkLocalServer())) {
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    setConnectionText("当前运行时不支持麦克风录音");
    return;
  }

  try {
    state.stream = await getInputStream();

    state.audioContext = new AudioContext({ sampleRate: 48000 });
    state.sourceNode = state.audioContext.createMediaStreamSource(state.stream);
    state.processorNode = state.audioContext.createScriptProcessor(4096, 1, 1);
    state.audioBuffers = [];
    state.processorNode.onaudioprocess = (event) => {
      if (!state.isListening || state.isPaused) return;
      const input = event.inputBuffer.getChannelData(0);
      state.audioBuffers.push(new Float32Array(input));
    };
    state.sourceNode.connect(state.processorNode);
    state.processorNode.connect(state.audioContext.destination);

    state.isListening = true;
    state.isPaused = false;
    state.pendingChunks = [];
    state.recordingTimer = window.setInterval(queueWavChunk, CHUNK_MS);
    els.interimBox.textContent = "正在听，说话后会连续输出原文。";
    els.translationPreview.textContent = "译文会跟随本地模型输出。";
    setConnectionText(`${getInputSourceLabel()}已连接，会按较完整的短句识别`);
    updateListeningUi();
  } catch (error) {
    setConnectionText(error.message || `无法打开${getInputSourceLabel()}`);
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
  state.isPaused = pause;
  queueWavChunk();
  if (state.recordingTimer) window.clearInterval(state.recordingTimer);
  state.recordingTimer = null;
  state.processorNode?.disconnect();
  state.sourceNode?.disconnect();
  state.processorNode = null;
  state.sourceNode = null;
  state.audioContext?.close();
  state.audioContext = null;
  state.audioBuffers = [];
  state.stream?.getTracks().forEach((track) => track.stop());
  state.stream = null;
  state.pendingChunks = [];
  state.isSending = false;
  if (!pause) {
    state.isListening = false;
  }
  setConnectionText(pause ? "已暂停" : `${getInputSourceLabel()}已停止`);
  updateListeningUi();
}

function queueWavChunk() {
  if (!state.audioBuffers.length || !state.audioContext) return;
  const samples = mergeBuffers(state.audioBuffers);
  state.audioBuffers = [];
  const duration = samples.length / state.audioContext.sampleRate;
  if (duration < MIN_AUDIO_SECONDS || !hasAudibleSignal(samples)) {
    return;
  }
  const wavBlob = encodeWav(samples, state.audioContext.sampleRate, 16000);
  state.pendingChunks.push(wavBlob);
  flushNextChunk();
}

function mergeBuffers(buffers) {
  const length = buffers.reduce((total, buffer) => total + buffer.length, 0);
  const samples = new Float32Array(length);
  let offset = 0;
  for (const buffer of buffers) {
    samples.set(buffer, offset);
    offset += buffer.length;
  }
  return samples;
}

function hasAudibleSignal(samples) {
  if (!samples.length) return false;
  let sum = 0;
  let peak = 0;
  let activeSamples = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.abs(samples[index]);
    peak = Math.max(peak, value);
    if (value > 0.018) activeSamples += 1;
    sum += value * value;
  }
  const rms = Math.sqrt(sum / samples.length);
  const activeRatio = activeSamples / samples.length;
  return rms > RMS_GATE && peak > PEAK_GATE && activeRatio > 0.012;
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
  state.isSending = true;
  updateListeningUi();

  const form = new FormData();
  form.append("audio", chunk, "speech.wav");
  form.append("source_lang", els.sourceLang.value);
  form.append("target_lang", els.targetLang.value);
  form.append("source_context", getRecentSourceContext());

  try {
    const response = await fetch(`${LOCAL_SERVER}/transcribe-translate`, {
      method: "POST",
      body: form,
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
    if (data.source) {
      addUtterance(data.source, data.target || "");
      setConnectionText("本地识别完成，继续监听");
    } else {
      setConnectionText("未检测到清晰语音，继续监听");
    }
  } catch (error) {
    const message = error.message || "本地识别失败";
    if (message.includes("Failed to fetch")) {
      setConnectionText("本地模型服务未启动或已退出，请重新运行 dist\\VoiceBridge.exe");
      stopLocalTranslation({ pause: true });
    } else {
      setConnectionText(message);
    }
  } finally {
    state.isSending = false;
    updateListeningUi();
    window.setTimeout(flushNextChunk, 10);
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

function swapLanguages() {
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
  els.saveSettingsBtn.addEventListener("click", closeSettings);
  els.swapLangBtn.addEventListener("click", swapLanguages);
  els.sourceLang.addEventListener("change", () => {
    if (state.isListening) stopLocalTranslation({ pause: true });
  });
  els.inputSource.addEventListener("change", () => {
    if (state.isListening) stopLocalTranslation({ pause: true });
  });
}

function init() {
  bindEvents();
  clearSession();
  updateListeningUi();
  checkLocalServer();
}

init();
