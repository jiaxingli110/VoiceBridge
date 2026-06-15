const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(__dirname, "create-desktop-demo-video.cjs"),
  "utf8",
);

assert.equal(source.includes("zoompan="), false, "demo video must not use zoompan");
assert.match(source, /english-demo\.wav/, "demo video must generate an English voice track");
assert.match(source, /04_listening/, "demo must show listening before recognition");
assert.match(source, /05_recognized_english/, "demo must show recognized English text");
assert.match(source, /06_translated_chinese/, "demo must show the Chinese translation afterward");
assert.match(source, /adelay=/, "English speech must be placed on the 60-second timeline");

console.log("desktop demo video source checks passed");
