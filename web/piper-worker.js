const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.17.3/dist/';
const PHONEMIZER = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/';
let runtime;
let active;
let phonemes = [];

function getRuntime() {
  if (!runtime) {
    runtime = (async () => {
      importScripts(ORT + 'ort.wasm.min.js', PHONEMIZER + 'piper_phonemize.js');
      ort.env.wasm.wasmPaths = ORT;
      ort.env.wasm.numThreads = 1;
      return createPiperPhonemize({
        locateFile: (file) => PHONEMIZER + file,
        print: (line) => phonemes.push(JSON.parse(line)),
      });
    })().catch((error) => { runtime = undefined; throw error; });
  }
  return runtime;
}

async function read(source, method) {
  if (source instanceof Blob) return source[method]();
  const response = await fetch(source);
  if (!response.ok) throw new Error('Could not load the voice file (HTTP ' + response.status + ').');
  return response[method]();
}

async function loadVoice(voice) {
  if (active?.id === voice.id) return active;
  if (active) await active.session.release();
  active = undefined;
  const [bytes, raw] = await Promise.all([read(voice.model, 'arrayBuffer'), read(voice.config, 'text')]);
  const config = JSON.parse(raw);
  if (!config.espeak?.voice || !config.audio?.sample_rate || !config.phoneme_id_map?.['$']
      || (config.phoneme_type && config.phoneme_type !== 'espeak')) {
    throw new Error('Choose a Piper voice with a standard eSpeak configuration.');
  }
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  active = { id: voice.id, config, session };
  return active;
}

function wavBytes(pcm, rate) {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const word = (offset, text) => [...text].forEach((letter, i) => view.setUint8(offset + i, letter.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); word(8, 'WAVE');
  word(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  word(36, 'data'); view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), true);
  }
  return buffer;
}

function waveform(pcm) {
  const peaks = [];
  for (let i = 0; i < 100; i++) {
    let peak = 0;
    for (let j = Math.floor(i * pcm.length / 100); j < Math.floor((i + 1) * pcm.length / 100); j++) {
      peak = Math.max(peak, Math.abs(pcm[j]));
    }
    peaks.push(peak);
  }
  return peaks;
}

async function synthesize(text, speed, voice) {
  postMessage({ status: 'Loading speech runtime and voice…' });
  const phonemizer = await getRuntime();
  const { config, session } = await loadVoice(voice);
  const rate = config.audio.sample_rate;
  const settings = config.inference ?? {};
  phonemes = [];
  const result = phonemizer.callMain(['--espeak_data', '/espeak-ng-data', '--language', config.espeak.voice,
    '--input', JSON.stringify([{ text }])]);
  if (result || !phonemes.length) throw new Error('The phonemizer could not read this text.');
  const eos = config.phoneme_id_map['$'][0];
  const sentences = [];
  for (const item of phonemes) {
    let sentence = [];
    for (const id of item.phoneme_ids) {
      sentence.push(id);
      if (id === eos) { sentences.push(sentence); sentence = []; }
    }
    if (sentence.length) sentences.push(sentence);
  }
  if (!sentences.length) throw new Error('No speech was found in this text.');
  const chunks = [];
  for (const [index, ids] of sentences.entries()) {
    postMessage({ status: 'Generating sentence ' + (index + 1) + ' of ' + sentences.length + '…' });
    const feeds = {
      input: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
      scales: new ort.Tensor('float32', Float32Array.of(settings.noise_scale ?? .667,
        (settings.length_scale ?? 1) / speed, settings.noise_w ?? .8), [3]),
    };
    if (session.inputNames.includes('sid')) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.of(0n), [1]);
    }
    const { output } = await session.run(feeds);
    chunks.push(output.data);
  }
  const gap = Math.round(rate * .18);
  const pcm = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0) + gap * (chunks.length - 1));
  let offset = 0;
  for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length + gap; }
  if (!pcm.length) throw new Error('The voice returned no audio.');
  return { bytes: wavBytes(pcm, rate), peaks: waveform(pcm), seconds: pcm.length / rate };
}

self.onmessage = async ({ data }) => {
  try {
    const result = await synthesize(data.text, data.speed, data.voice);
    postMessage(result, [result.bytes]);
  } catch (error) {
    postMessage({ error: error.message || 'Speech generation failed.' });
  }
};
