# VoiceBridge Desktop Demo Video Design

## Goal

Create a concise Windows desktop demonstration video for VoiceBridge. The video should match the established presentation style used by the `perpetual_calendar` desktop demo: real application screens, clear Chinese captions, and restrained animated callouts.

## Output

- Runtime: exactly 60 seconds.
- Format: 1920x1080 landscape video at 30 fps, H.264, yuv420p.
- Audio: one offline English speech sample during the live translation segment; no background music.
- Style: real VoiceBridge desktop UI, concise bottom captions, subtle scene motion, and red animated highlight boxes.
- Output file: `videos/desktop-demo-actual/final-annotated.mp4`.

## Storyboard

1. Product overview, 0-6 seconds
   - Show the complete VoiceBridge desktop interface.
   - Caption: "VoiceBridge，本地实时语音翻译助手".

2. Language selection, 6-14 seconds
   - Highlight source language, target language, and the swap control.
   - Caption: "中英日多语言切换，交流方向一键互换".

3. Input and local service, 14-22 seconds
   - Highlight microphone/system-audio selection and local model status.
   - Caption: "支持麦克风与电脑声音，本地模型保护隐私".

4. Live recognition and translation, 22-36 seconds
   - Show a listening state with representative source text and translated text.
   - Highlight the original and translation panels in sequence.
   - Caption: "语音识别与翻译同步呈现，内容清晰对照".

5. Session controls, 36-44 seconds
   - Highlight pause, clear, and new-session controls.
   - Caption: "随时暂停、清空或开始新的翻译会话".

6. Export and settings, 44-53 seconds
   - Highlight transcript export, settings, and the local model drawer.
   - Caption: "翻译记录便捷导出，本地服务状态一目了然".

7. Closing, 53-60 seconds
   - Return to the complete desktop interface with populated translation panels.
   - Caption: "VoiceBridge，让跨语言沟通更直接".

## Production

- Capture the actual Electron-rendered application at 1920x1080.
- Inject deterministic, non-sensitive demonstration content into the renderer so the video does not depend on microphone access or model availability.
- Preserve the application's actual layout, colors, typography, and controls.
- Keep captured application frames spatially stable so controls and text do not shake.
- Stage the translation demonstration as listening, recognized English, then translated Chinese.
- Apply animated callouts after the base render and keep the bottom caption visible above all overlays.
- Store all generated files under `videos/desktop-demo-actual/edit/`, with the final deliverable one level above.

## Verification

- Confirm the final file is exactly 60 seconds, 1920x1080, 30 fps, H.264, and yuv420p.
- Inspect representative frames from every scene for readable Chinese text and correct callout placement.
- Confirm captions remain unobstructed and no private local data appears.
- Confirm the demonstrated controls match the current VoiceBridge interface.
