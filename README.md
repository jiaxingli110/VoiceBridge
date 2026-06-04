# VoiceBridge

VoiceBridge is a Windows desktop real-time voice translation assistant. It can listen to microphone input or system audio, transcribe speech locally with faster-whisper, and translate between English, Chinese, and Japanese with a local NLLB CTranslate2 model.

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

## Notes

The repository intentionally ignores generated/runtime folders such as `node_modules/`, `dist/`, and `local_server/models/`. Local model files and packaged Electron runtime files are large build artifacts and should be downloaded or generated locally.
