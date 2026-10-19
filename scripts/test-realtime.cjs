const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const elements = new Map();
function element() {
  return { textContent: '', value: 'en-US', options: [], selectedOptions: [],
    classList: { toggle() {}, add() {}, remove() {} },
    querySelector: () => element(), addEventListener() {}, setAttribute() {} };
}
const requests = [];
const sandbox = { console, Blob, FormData, AbortController, Float32Array, Int16Array,
  ArrayBuffer, DataView, Date, crypto: require('node:crypto').webcrypto,
  document: { querySelector: (selector) => {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  } }, window: { setTimeout() {} },
  fetch: (...args) => new Promise(resolve => requests.push({ args, resolve })) };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('renderer/app.js', 'utf8').replace(/init\(\);\s*$/, ''), sandbox);
const run = (code) => vm.runInContext(code, sandbox);
(async () => {
  run("state.pendingChunks.push({audio:new Blob(['audio']),sourceLang:'en-US',targetLang:'zh',generation:0})");
  const pending = run('flushNextChunk()');
  requests[0].resolve({ ok: true, json: async () => ({ source: 'Yes.', timings_ms: { recognition: 12 } }) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('state.utterances[0].sourceText'), 'Yes.');
  assert.equal(run('state.utterances[0].targetText'), '翻译中…');
  assert.equal(requests.length, 2);
  assert.equal(run('state.isSending'), false, 'translation must not block the next recognition');
  run("state.pendingChunks.push({audio:new Blob(['next']),sourceLang:'en-US',targetLang:'zh',generation:0})");
  const next = run('flushNextChunk()');
  assert.equal(requests.length, 3, 'next recognition starts while translation is pending');
  run('clearSession()');
  requests[1].resolve({ ok: true, json: async () => ({ target: '是。', backend: 'hy-mt' }) });
  await pending;
  requests[2].resolve({ ok: true, json: async () => ({ source: 'Old result' }) });
  await next;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('state.utterances.length'), 0, 'stale translation must not restore cleared text');
  assert.equal(run('state.isSending'), false);
  // A slower provisional translation cannot overwrite an ASR revision.
  run("state.pendingChunks.push({audio:new Blob(['phrase']),sourceLang:'en-US',targetLang:'zh',generation:state.generation,group:'phrase'})");
  let firstIndex = requests.length;
  const original = run('flushNextChunk()');
  requests[firstIndex].resolve({ok:true, json:async () => ({source:'Hello'})});
  await original;
  const originalTranslation = firstIndex + 1;
  run("state.pendingChunks.push({audio:new Blob(['full phrase']),sourceLang:'en-US',targetLang:'zh',generation:state.generation,group:'phrase',revision:true})");
  firstIndex = requests.length;
  const revision = run('flushNextChunk()');
  requests[firstIndex].resolve({ok:true, json:async () => ({source:'Hello world!'})});
  await revision;
  assert.equal(run('state.utterances.length'), 1);
  assert.equal(run('state.utterances[0].sourceText'), 'Hello world!');
  requests[originalTranslation].resolve({ok:true, json:async () => ({target:'OLD', backend:'hy-mt'})});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('state.utterances[0].targetText'), '翻译中…');
  const translatedRevision = run('flushNextTranslation()');
  requests.at(-1).resolve({ok:true, json:async () => ({target:'你好世界！', backend:'hy-mt'})});
  await translatedRevision;
  assert.equal(run('state.utterances[0].targetText'), '你好世界！');
  run("state.pendingChunks.push({audio:new Blob(['audio']),sourceLang:'en-US',targetLang:'zh',generation:state.generation})");
  run('stopLocalTranslation()');
  assert.equal(run('state.pendingChunks.length'), 1, 'stop must preserve pending audio');
  run('state.pendingChunks = []');
  const starting = run('startLocalTranslation()');
  requests.at(-1).resolve({ok:true, json:async () => ({asr_model:'test', models_loaded:{asr:true}})});
  await new Promise(resolve => setImmediate(resolve));
  const preparation = requests.at(-1);
  run('stopLocalTranslation()');
  preparation.resolve({ok:true});
  await starting;
  assert.equal(run('state.stream'), null, 'cancelled preparation must not open microphone');
  assert.equal(run('state.starting'), false);
  console.log('Realtime lifecycle checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
