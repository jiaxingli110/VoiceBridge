const { app, BrowserWindow, Menu } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const OUTPUT_DIR = path.join(ROOT, "videos", "desktop-demo-actual");
const EDIT_DIR = path.join(OUTPUT_DIR, "edit");
const SCENES_DIR = path.join(EDIT_DIR, "scenes");
const VERIFY_DIR = path.join(EDIT_DIR, "verify");
const AUDIO_DIR = path.join(EDIT_DIR, "audio");
const ENGLISH_AUDIO = path.join(AUDIO_DIR, "english-demo.wav");
const OUTPUT = path.join(OUTPUT_DIR, "final-annotated.mp4");
const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;

app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-gpu-compositing");
app.commandLine.appendSwitch("disable-features", "VizDisplayCompositor");
app.setPath("userData", path.join(EDIT_DIR, "electron-user-data"));

const scenes = [
  {
    name: "01_product_overview",
    duration: 6,
    caption: "VoiceBridge，本地实时语音翻译助手",
    setup: "overview",
    callouts: [],
  },
  {
    name: "02_language_selection",
    duration: 7,
    caption: "中英日多语言切换，交流方向一键互换",
    setup: "languages",
    callouts: [
      { box: [1320, 20, 1900, 112], start: 0.8, end: 6.4 },
      { box: [1570, 24, 1630, 106], start: 3.4, end: 6.4 },
    ],
  },
  {
    name: "03_input_and_local_service",
    duration: 7,
    caption: "支持麦克风与电脑声音，本地模型保护隐私",
    setup: "input",
    callouts: [
      { box: [276, 118, 1280, 190], start: 0.7, end: 6.4 },
      { box: [1245, 118, 1515, 190], start: 3.2, end: 6.4 },
    ],
  },
  {
    name: "04_listening",
    duration: 4,
    caption: "播放英文语音，VoiceBridge 开始实时聆听",
    setup: "listening",
    callouts: [{ box: [270, 990, 345, 1070], start: 0.5, end: 3.6 }],
  },
  {
    name: "05_recognized_english",
    duration: 5,
    caption: "英文语音被识别并显示为原文",
    setup: "recognized",
    callouts: [{ box: [276, 208, 1086, 914], start: 0.5, end: 4.6 }],
  },
  {
    name: "06_translated_chinese",
    duration: 6,
    caption: "随后输出中文译文，原文译文清晰对照",
    setup: "translated",
    callouts: [{ box: [1104, 208, 1892, 914], start: 0.5, end: 5.6 }],
  },
  {
    name: "07_session_controls",
    duration: 7,
    caption: "随时暂停、清空或开始新的翻译会话",
    setup: "controls",
    callouts: [
      { box: [270, 990, 650, 1070], start: 0.7, end: 6.4 },
      { box: [16, 76, 232, 130], start: 3.5, end: 6.4 },
    ],
  },
  {
    name: "08_export_and_settings",
    duration: 8,
    caption: "翻译记录便捷导出，本地服务状态一目了然",
    setup: "settings",
    callouts: [
      { box: [470, 990, 650, 1070], start: 0.6, end: 3.8 },
      { box: [1492, 0, 1918, 980], start: 3.9, end: 7.5 },
    ],
  },
  {
    name: "09_closing",
    duration: 10,
    caption: "VoiceBridge，让跨语言沟通更直接",
    setup: "closing",
    callouts: [{ box: [264, 12, 1905, 970], start: 0.9, end: 6.2 }],
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

function baseInjection(caption) {
  return `
    (() => {
      const text = (selector, value) => {
        const element = document.querySelector(selector);
        if (element) element.textContent = value;
      };
      const option = (selector, index, value) => {
        const element = document.querySelector(selector)?.options?.[index];
        if (element) element.textContent = value;
      };

      text('.brand span', '实时翻译');
      text('#newSessionBtn', '＋  新会话');
      text('.session.active span', '今天');
      text('.session.active strong', '即时翻译');
      const sessions = document.querySelectorAll('.session');
      if (sessions[1]) { sessions[1].querySelector('span').textContent = '预设'; sessions[1].querySelector('strong').textContent = '英语 → 中文'; }
      if (sessions[2]) { sessions[2].querySelector('span').textContent = '预设'; sessions[2].querySelector('strong').textContent = '中文 → 英语'; }
      text('.topbar h1', '实时语音翻译');
      text('.topbar p', '边听边显示原文，同时输出对方能读懂的语言。');
      const languageLabels = document.querySelectorAll('.language-bar label > span');
      if (languageLabels[0]) languageLabels[0].textContent = '说话者';
      if (languageLabels[1]) languageLabels[1].textContent = '听者';
      option('#sourceLang', 1, '中文');
      option('#sourceLang', 2, '日本語');
      option('#targetLang', 0, '中文');
      option('#targetLang', 2, '日本語');
      document.querySelector('#swapLangBtn')?.setAttribute('title', '交换语言');
      text('#recognitionStatus strong', '待机');
      const statusItems = document.querySelectorAll('.status-item');
      if (statusItems[0]) { statusItems[0].querySelector('span').textContent = '识别模式'; statusItems[0].querySelector('strong').textContent = '本地模型'; }
      if (statusItems[1]) { statusItems[1].querySelector('span').textContent = '翻译服务'; statusItems[1].querySelector('strong').textContent = 'faster-whisper + NLLB'; }
      text('.status-select span', '输入来源');
      option('#inputSource', 0, '麦克风');
      option('#inputSource', 1, '电脑声音');
      text('#settingsBtn', '⚙  设置');
      const panelHeads = document.querySelectorAll('.panel-head h2');
      if (panelHeads[0]) panelHeads[0].textContent = '说话者原文';
      if (panelHeads[1]) panelHeads[1].textContent = '听者译文';
      text('#interimBox', '点击下方麦克风开始说话。');
      text('#translationPreview', '译文会实时出现在这里。');
      text('#pauseBtn', 'Ⅱ  暂停');
      text('#clearBtn', '清空');
      text('#exportBtn', '导出');
      text('#connectionText', '本地模型就绪');
      text('#supportText', '本地模型服务已连接 · 数据仅在设备内处理');
      text('.drawer-head span', 'Local models');
      text('.drawer-head h2', '本地模型设置');
      text('#saveSettingsBtn', '关闭');
      text('.drawer-note', '当前使用本地模型，不需要 OpenAI API Key。语音识别与翻译数据仅在本机处理。');
      const caption = document.querySelector('#demoVideoCaption') || document.body.appendChild(document.createElement('div'));
      caption.id = 'demoVideoCaption';
      Object.assign(caption.style, {
        position: 'fixed', left: '50%', bottom: '26px', transform: 'translateX(-50%)', zIndex: '99999',
        maxWidth: 'min(1180px, calc(100vw - 96px))', padding: '15px 30px', borderRadius: '8px',
        background: 'rgba(23, 32, 39, 0.9)', color: '#ffffff', font: '700 28px Microsoft YaHei, sans-serif',
        boxShadow: '0 16px 34px rgba(23, 32, 39, 0.22)', pointerEvents: 'none', textAlign: 'center'
      });
      caption.textContent = ${JSON.stringify(caption)};
    })();
  `;
}

function setupInjection(setup) {
  const sharedDemo = `
    document.querySelector('#settingsDrawer')?.classList.remove('open');
    document.querySelector('#settingsDrawer')?.setAttribute('aria-hidden', 'true');
    if (document.querySelector('#settingsDrawer')) document.querySelector('#settingsDrawer').style.display = 'none';
    document.querySelector('.app-shell')?.classList.remove('is-listening');
    document.querySelector('#micBtn')?.classList.remove('active');
    document.querySelector('#recognitionStatus')?.classList.remove('listening', 'paused');
    document.querySelector('#liveTag')?.classList.remove('active');
  `;

  if (setup === "languages") {
    return `${sharedDemo}
      document.querySelector('#sourceLang').value = 'en-US';
      document.querySelector('#targetLang').value = 'zh';
      document.querySelector('#connectionText').textContent = '已选择 English → 中文';
    `;
  }
  if (setup === "input") {
    return `${sharedDemo}
      document.querySelector('#inputSource').value = 'system';
      document.querySelector('#connectionText').textContent = '电脑声音已连接，本地模型就绪';
      document.querySelector('#recognitionStatus strong').textContent = '已连接';
      document.querySelector('#recognitionStatus').classList.add('listening');
    `;
  }
  if (["listening", "recognized", "translated", "controls", "closing"].includes(setup)) {
    return `${sharedDemo}
      document.querySelector('.app-shell').classList.add('is-listening');
      document.querySelector('#micBtn').classList.add('active');
      document.querySelector('#recognitionStatus').classList.add('listening');
      document.querySelector('#recognitionStatus strong').textContent = '识别中';
      document.querySelector('#liveTag').classList.add('active');
      document.querySelector('#liveTag').textContent = 'Live';
      document.querySelector('#interimBox').textContent = ${setup === "listening" ? "'Listening to English speech…'" : "'Hello, this is a live translation demonstration. VoiceBridge listens to English speech and shows the Chinese translation on screen.'"};
      document.querySelector('#translationPreview').textContent = ${["translated", "controls", "closing"].includes(setup) ? "'您好，这是一次实时翻译演示。VoiceBridge 会聆听英文语音，并在屏幕上显示中文译文。'" : "'正在等待翻译结果…'"};
      document.querySelector('#connectionText').textContent = '麦克风已连接 · 本地识别与翻译正在运行';
      document.querySelector('#pauseBtn').disabled = false;
    `;
  }
  if (setup === "settings") {
    return `${sharedDemo}
      document.querySelector('#interimBox').textContent = 'Could you send me the translated meeting notes after the call?';
      document.querySelector('#translationPreview').textContent = '通话结束后，可以把翻译后的会议记录发给我吗？';
      document.querySelector('#settingsDrawer').classList.add('open');
      document.querySelector('#settingsDrawer').setAttribute('aria-hidden', 'false');
      document.querySelector('#settingsDrawer').style.display = 'grid';
      document.querySelector('#connectionText').textContent = '翻译记录可随时导出';
    `;
  }
  return sharedDemo;
}

async function captureScene(window, scene) {
  await window.webContents.executeJavaScript(baseInjection(scene.caption), true);
  await window.webContents.executeJavaScript(`(() => { ${setupInjection(scene.setup)} })();`, true);
  await sleep(350);
  const image = await window.webContents.capturePage();
  await fs.writeFile(path.join(SCENES_DIR, `${scene.name}.png`), image.toPNG());
}

function buildSceneFilter(scene, index) {
  const filters = [
    `scale=${WIDTH}:${HEIGHT}`,
    `fps=${FPS}`,
  ];
  for (const callout of scene.callouts) {
    const [x1, y1, x2, y2] = callout.box;
    filters.push(
      `drawbox=x=${x1}:y=${y1}:w=${x2 - x1}:h=${y2 - y1}:color=0xc94635@0.95:t=6:enable='between(t,${callout.start},${callout.end})'`,
    );
  }
  filters.push(`trim=duration=${scene.duration}`, "setpts=PTS-STARTPTS", "format=yuv420p");
  return `[${index}:v]${filters.join(",")}[v${index}]`;
}

function renderVideo() {
  const inputs = [];
  const filters = [];
  const labels = [];
  scenes.forEach((scene, index) => {
    inputs.push("-loop", "1", "-framerate", String(FPS), "-i", path.join(SCENES_DIR, `${scene.name}.png`));
    filters.push(buildSceneFilter(scene, index));
    labels.push(`[v${index}]`);
  });
  filters.push(`${labels.join("")}concat=n=${scenes.length}:v=1:a=0[outv]`);
  const audioIndex = scenes.length;
  filters.push(`[${audioIndex}:a]adelay=20000|20000,apad,atrim=duration=60,asetpts=PTS-STARTPTS[aout]`);
  run("ffmpeg", [
    "-y", ...inputs,
    "-i", ENGLISH_AUDIO,
    "-filter_complex", filters.join(";"),
    "-map", "[outv]",
    "-map", "[aout]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-c:a", "aac", "-b:a", "160k",
    "-pix_fmt", "yuv420p", "-r", String(FPS), "-movflags", "+faststart", OUTPUT,
  ]);
}

async function writeMetadata() {
  const totalDuration = scenes.reduce((sum, scene) => sum + scene.duration, 0);
  await fs.writeFile(
    path.join(EDIT_DIR, "render_plan.json"),
    JSON.stringify({ resolution: [WIDTH, HEIGHT], fps: FPS, total_duration_s: totalDuration, scenes }, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(EDIT_DIR, "callout_plan.json"),
    JSON.stringify({ output: OUTPUT, fps: FPS, resolution: [WIDTH, HEIGHT], duration_s: totalDuration, callouts: scenes.map(({ name, callouts }) => ({ scene: name, items: callouts })) }, null, 2),
    "utf8",
  );
  await fs.writeFile(
    path.join(EDIT_DIR, "project.md"),
    `# VoiceBridge Actual Desktop Demo Video\n\n## Session 2 - 2026-06-11\n\n**Strategy:** Capture stable Electron-rendered VoiceBridge screens and demonstrate English speech recognition followed by Chinese translation.\n**Decisions:** Remove camera motion, use deterministic non-sensitive content, generate offline English speech with Microsoft Zira, and add timed red callouts.\n**Render:** ${OUTPUT}\n**Duration:** ${totalDuration} seconds.\n`,
    "utf8",
  );
}

async function main() {
  await fs.mkdir(SCENES_DIR, { recursive: true });
  await fs.mkdir(VERIFY_DIR, { recursive: true });
  await fs.mkdir(AUDIO_DIR, { recursive: true });
  run("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(ROOT, "scripts", "generate-demo-voice.ps1"),
    "-OutputPath", ENGLISH_AUDIO,
  ]);
  Menu.setApplicationMenu(null);
  const window = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f6f8fb",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  await window.loadFile(path.join(ROOT, "renderer", "index.html"));
  await sleep(900);
  for (const scene of scenes) await captureScene(window, scene);
  await writeMetadata();
  renderVideo();
  window.destroy();
  console.log(`Created ${OUTPUT}`);
}

app.whenReady().then(main).then(() => app.quit()).catch((error) => {
  console.error(error);
  app.exit(1);
});
