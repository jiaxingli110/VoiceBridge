const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { app, BrowserWindow, Menu, shell, session, ipcMain, desktopCapturer } = require("electron");

const isDev = !app.isPackaged;
const appRoot = isDev
  ? path.join(__dirname, "..")
  : path.resolve(process.resourcesPath, "..", "..", "..");
const localServerUrl = "http://127.0.0.1:18765/health";
const pythonPath =
  process.env.VOICEBRIDGE_PYTHON ||
  "C:\\Users\\Administrator\\miniconda3\\envs\\langchain_qwen_16g\\python.exe";
let localServerProcess = null;

app.commandLine.appendSwitch("disable-logging");
app.commandLine.appendSwitch("log-level", "3");
app.setAppUserModelId("com.voicebridge.desktop");

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 1040,
    minHeight: 720,
    title: "VoiceBridge Desktop",
    icon: path.join(__dirname, "..", "assets", "app-icon.ico"),
    backgroundColor: "#f6f8fb",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.loadFile(path.join(appRoot, "renderer", "index.html"));

  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (isDev) {
    window.webContents.on("before-input-event", (event, input) => {
      if (input.control && input.shift && input.key.toLowerCase() === "i") {
        window.webContents.openDevTools({ mode: "detach" });
      }
    });
  }

  return window;
}

function installPermissionHandlers() {
  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const allowed = ["media", "microphone", "display-capture"];
      callback(allowed.includes(permission));
    },
  );

  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    const allowed = ["media", "microphone", "display-capture"];
    return allowed.includes(permission);
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ["screen"] });
      callback({ video: sources[0], audio: "loopback" });
    } catch {
      callback({});
    }
  });
}

function installRealtimeHandlers() {
  ipcMain.handle("voicebridge:create-realtime-secret", async (_event, request) => {
    const apiKey = String(request?.apiKey || "").trim();
    const body = request?.body;

    if (!apiKey) {
      throw new Error("请先填写 OpenAI API Key");
    }

    const response = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      let detail = "";
      try {
        const data = await response.json();
        detail = data.error?.message ? `：${data.error.message}` : "";
      } catch {
        detail = "";
      }

      if (response.status === 401) {
        throw new Error(`OpenAI API Key 无效、已过期，或账号没有权限${detail}`);
      }

      if (response.status === 429) {
        throw new Error(`OpenAI 额度不足或请求过于频繁${detail}`);
      }

      throw new Error(`Realtime 授权失败：${response.status}${detail}`);
    }

    const data = await response.json();
    const secret = data.value || data.client_secret?.value || data.client_secret;
    if (!secret) {
      throw new Error("Realtime 授权成功但没有收到 client secret");
    }

    return secret;
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  installPermissionHandlers();
  installRealtimeHandlers();
  ensureLocalServer();
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  if (localServerProcess && !localServerProcess.killed) {
    localServerProcess.kill();
  }
});

function ensureLocalServer() {
  checkLocalServer().then((healthy) => {
    if (healthy) return;
    localServerProcess = spawn(
      pythonPath,
      ["-m", "uvicorn", "local_server.server:app", "--host", "127.0.0.1", "--port", "18765", "--log-level", "info"],
      {
        cwd: appRoot,
        detached: false,
        stdio: "ignore",
        windowsHide: true,
      },
    );
    localServerProcess.unref();
  });
}

function checkLocalServer() {
  return new Promise((resolve) => {
    const request = http.get(localServerUrl, { timeout: 1500 }, (response) => {
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
    request.on("error", () => resolve(false));
  });
}
