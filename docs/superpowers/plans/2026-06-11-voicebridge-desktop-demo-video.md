# VoiceBridge Desktop Demo Video Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Generate a verified 60-second VoiceBridge desktop demonstration video matching the approved design.

**Architecture:** A dedicated Electron script loads the real renderer, normalizes visible Chinese labels, injects deterministic demonstration state, and captures seven scene images. The same script invokes ffmpeg to animate the scenes, place timed red callout boxes, concatenate the timeline, and export the final H.264 MP4.

**Tech Stack:** Electron 38, Node.js, ffmpeg/ffprobe, PowerShell verification.

---

### Task 1: Build the capture and render pipeline

**Files:**
- Create: `scripts/create-desktop-demo-video.cjs`

- [ ] **Step 1: Define the seven-scene timeline**

Add scene names, durations totaling 60 seconds, Chinese captions, UI setup callbacks, and callout rectangles.

- [ ] **Step 2: Capture deterministic real application scenes**

Load `renderer/index.html` in a hidden 1920x1080 Electron window, replace mojibake-facing labels with correct Chinese display text, add non-sensitive source/translation examples, and save PNG files under `videos/desktop-demo-actual/edit/scenes/`.

- [ ] **Step 3: Render the annotated video**

Invoke ffmpeg with one looped image input per scene, subtle zoom motion, timed red `drawbox` overlays, concat filters, H.264 encoding, `yuv420p`, 30 fps, and `+faststart`.

- [ ] **Step 4: Write production metadata**

Write `render_plan.json`, `callout_plan.json`, and `project.md` under `videos/desktop-demo-actual/edit/`.

### Task 2: Generate and verify the deliverable

**Files:**
- Create: `videos/desktop-demo-actual/final-annotated.mp4`
- Create: `videos/desktop-demo-actual/edit/verify/*.png`

- [ ] **Step 1: Run the Electron generation script**

Run: `node_modules\.bin\electron.cmd scripts\create-desktop-demo-video.cjs`

Expected: seven scene captures and `final-annotated.mp4` are created without errors.

- [ ] **Step 2: Verify media properties**

Run: `ffprobe -v error -show_entries format=duration:stream=codec_name,width,height,r_frame_rate,pix_fmt -of json videos\desktop-demo-actual\final-annotated.mp4`

Expected: H.264, 1920x1080, 30/1 fps, yuv420p, and 60.000 seconds.

- [ ] **Step 3: Extract representative verification frames**

Extract frames near 3, 10, 18, 29, 40, 48, and 56 seconds into `videos/desktop-demo-actual/edit/verify/` and inspect the contact sheet for readable captions, correct UI state, and visible callouts.

- [ ] **Step 4: Run repository checks**

Run: `npm.cmd run check`

Expected: all JavaScript syntax checks exit successfully.
