const assert = require('node:assert/strict');
const { AudioSegmenter } = require('../renderer/audio-segmenter.js');
async function segment(probabilities) {
  const output = [];
  let cursor = 0;
  const vad = new AudioSegmenter({
    infer: async input => {
      const n = Math.min(8, probabilities.length - cursor);
      const result = Array(input.length / 512).fill(0);
      result.splice(result.length - n, n, ...probabilities.slice(cursor, cursor + n));
      cursor += n;
      return result;
    },
    onChunk: chunk => output.push(chunk), onError: error => { throw error; },
  });
  // Drive batches at a pace that lets each local VAD inference complete.
  for (let i = 0; i < probabilities.length; i += 8) {
    vad.push(new Float32Array(Math.min(8, probabilities.length - i) * 512).fill(0.02));
    await vad.running;
  }
  await vad.finish();
  return output;
}
(async () => {
  assert.equal((await segment(Array(80).fill(0))).length, 0, 'noise classified as non-speech must not emit');
  const short = await segment([...Array(8).fill(0), ...Array(7).fill(0.9), ...Array(20).fill(0)]);
  assert.equal(short.length, 1, '224 ms answer must survive VAD');
  const long = await segment(Array(220).fill(0.9));
  assert.equal(long.length, 2);
  assert.equal(long[1].revision, true);
  assert.equal(long[1].overlapSeconds, 0);
  assert.equal(long[1].samples.length, 220 * 512, 'revision includes the complete phrase without losing boundary words');
  assert.equal((await segment([0.9, 0.9, 0, 0, 0])).length, 0, 'brief clicks must not emit');
  console.log('Neural segmentation boundary checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
