const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { AudioSegmenter } = require('../renderer/audio-segmenter.js');
const python = process.env.VOICEBRIDGE_PYTHON || 'C:\\Users\\Administrator\\miniconda3\\envs\\langchain_qwen_16g\\python.exe';
const base = 'http://127.0.0.1:18766';
const server = spawn(python, ['-m', 'uvicorn', 'local_server.server:app', '--host', '127.0.0.1', '--port', '18766'],
  { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
let errors = '';
server.stderr.on('data', data => { errors = (errors + data).slice(-5000); });

async function json(url, options) {
  const response = await fetch(base + url, { ...options, signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
  return response.json();
}
function wav(samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}
async function main() {
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) throw new Error(errors);
    try { await json('/health'); break; }
    catch { if (i === 149) throw new Error(errors); await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  await json('/warmup', { method: 'POST' });
  const continuous = process.argv.includes('--continuous');
  const filter = continuous ? ['-af', 'silenceremove=start_periods=1:start_threshold=-40dB:stop_periods=-1:stop_duration=0.05:stop_threshold=-40dB'] : [];
  const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', process.argv[2], ...filter, '-ar', '16000', '-ac', '1', '-f', 'f32le', '-'],
    { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  if (decoded.status !== 0) throw new Error(String(decoded.stderr));
  const speech = Float32Array.from({ length: decoded.stdout.length / 4 }, (_, i) => decoded.stdout.readFloatLE(i * 4));
  const audio = new Float32Array(speech.length + 32000);
  audio.set(speech);
  const results = [];
  let recognition = Promise.resolve();
  let translation = Promise.resolve();
  let failure;
  const vad = new AudioSegmenter({
    infer: async samples => (await json('/vad', { method: 'POST', body: samples })).probabilities,
    onError: error => { failure = error; },
    onChunk: chunk => {
      recognition = recognition.then(async () => {
        const form = new FormData();
        form.append('audio', new Blob([wav(chunk.samples)]), 'sample.wav');
        form.append('source_lang', 'en-US'); form.append('recognize_only', 'true');
        form.append('source_context', chunk.revision ? '' : results.map(row => row.source).join(' ').slice(-500));
        form.append('overlap_seconds', String(chunk.overlapSeconds));
        const result = await json('/transcribe-translate', { method: 'POST', body: form });
        result.overlap = chunk.overlapSeconds;
        result.revision = chunk.revision;
        const context = results.map(row => row.source).join(' ').slice(-1200);
        results.push(result);
        translation = translation.then(async () => {
          const target = await json('/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: result.source, source_lang: 'en-US', target_lang: 'zh', context }) });
          result.target = target.target;
          result.backend = target.backend;
          result.translationMs = target.timings_ms.translation;
        });
      }).catch(error => { failure = error; });
    },
  });
  for (let offset = 0; offset < audio.length; offset += 4096) {
    vad.push(audio.slice(offset, offset + 4096));
    await vad.running;
  }
  await vad.finish();
  await recognition;
  await translation;
  if (failure) throw failure;
  if (!results.length || results.some(row => !row.source || !row.target)) throw new Error('Missing transcript or translation');
  await fs.mkdir('work', { recursive: true });
  await fs.writeFile(continuous ? 'work/continuous-benchmark.json' : 'work/live-benchmark.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  server.kill();
  if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve));
});
