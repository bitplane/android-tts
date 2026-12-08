const get = (id) => document.getElementById(id);
const text = get('text');
const generate = get('generate');
const audio = get('player');
const download = get('download');
const speed = get('speed');
const presets = {
  narration: 'The rain had stopped by morning. We took the road north and followed it until the trees began to thin.',
  dialogue: 'Come sit down a minute. Tell me what you saw on the road, and take your time.',
  numbers: 'The next train leaves at 7:45. Tickets cost $12.50, and the station is three miles away.',
};
let voices = [];
let selected;
let worker;
let busy = false;
let audioUrl;

function status(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('error', error);
}

function syncControls() {
  get('characters').textContent = text.value.length + ' / 1500';
  get('speed-value').value = Number(speed.value).toFixed(2) + '×';
  generate.disabled = busy || !selected || !text.value.trim();
}

function renderVoices() {
  const list = voices.map((voice) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'voice';
    button.disabled = busy;
    button.setAttribute('aria-pressed', String(selected?.id === voice.id));
    const title = document.createElement('strong');
    title.textContent = voice.name;
    const description = document.createElement('small');
    description.textContent = voice.description;
    button.append(title, description);
    button.onclick = () => choose(voice);
    return button;
  });
  get('voices').replaceChildren(...list);
}

function choose(voice) {
  selected = voice;
  const link = get('voice-source');
  link.hidden = !voice.source;
  if (voice.source) link.href = voice.source;
  const sample = get('play-sample');
  sample.hidden = !voice.sample;
  renderVoices();
  syncControls();
  status('Ready to generate.');
}

function draw(peaks) {
  const canvas = get('waveform');
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!peaks?.length) return;
  context.fillStyle = '#8ed9dd';
  const step = canvas.width / peaks.length;
  for (let i = 0; i < peaks.length; i++) {
    const height = Math.max(2, Math.min(1, peaks[i]) * (canvas.height - 2));
    context.fillRect(i * step, (canvas.height - height) / 2, Math.max(1, step - 2), height);
  }
}

function play(url, title, peaks) {
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = url.startsWith('blob:') ? url : undefined;
  get('result').hidden = false;
  get('result-title').textContent = title;
  audio.src = url;
  download.href = url;
  draw(peaks);
  audio.play().catch(() => {});
}

function end() {
  busy = false;
  get('import-form').querySelector('button').disabled = false;
  renderVoices();
  syncControls();
}

generate.onclick = () => {
  if (generate.disabled) return;
  const voice = selected;
  audio.pause();
  busy = true;
  get('import-form').querySelector('button').disabled = true;
  renderVoices();
  syncControls();
  status('Starting synthesis…');
  worker ??= new Worker(new URL('./piper-worker.js', import.meta.url));
  worker.onmessage = ({ data }) => {
    if (data.status) return status(data.status);
    end();
    if (data.error) return status(data.error, true);
    play(URL.createObjectURL(new Blob([data.bytes], { type: 'audio/wav' })), voice.name, data.peaks);
    status(data.seconds.toFixed(1) + ' seconds generated.');
  };
  worker.onerror = () => {
    worker.terminate();
    worker = undefined;
    end();
    status('The browser speech runtime could not start.', true);
  };
  worker.postMessage({ voice, text: text.value.trim(), speed: Number(speed.value) });
};

get('play-sample').onclick = () => {
  if (selected?.sample && !busy) play(selected.sample, selected.name + ' sample');
};
text.oninput = syncControls;
speed.oninput = syncControls;
for (const button of document.querySelectorAll('[data-preset]')) {
  button.onclick = () => {
    text.value = presets[button.dataset.preset];
    syncControls();
  };
}
get('import-form').onsubmit = async (event) => {
  event.preventDefault();
  if (busy) return;
  const model = get('model').files[0];
  const config = get('config').files[0];
  if (!model || !config) return;
  try {
    const data = JSON.parse(await config.text());
    if (!data.espeak?.voice || !data.audio?.sample_rate || !data.phoneme_id_map?.['$']) {
      throw new Error('This file does not look like a Piper voice configuration.');
    }
    const voice = {
      id: 'local-' + crypto.randomUUID(), name: model.name.replace(/\.onnx$/i, ''),
      description: 'Local Piper model', model, config,
    };
    voices.push(voice);
    choose(voice);
    event.target.reset();
  } catch (error) {
    status(error.message, true);
  }
};

function withUrls(voice) {
  return {
    ...voice,
    model: new URL(voice.model, document.baseURI).href,
    config: new URL(voice.config, document.baseURI).href,
    sample: voice.sample ? new URL(voice.sample, document.baseURI).href : undefined,
  };
}

async function catalog(path, optional = false) {
  const response = await fetch(path);
  if (optional && !response.ok) return [];
  if (!response.ok) throw new Error('The voice catalog could not be loaded.');
  return (await response.json()).map(withUrls);
}

syncControls();
Promise.all([catalog('./voices.json'), catalog('./demo-voices.json', true)])
  .then(([standard, demos]) => {
    voices = [...demos, ...standard, ...voices];
    if (!selected) choose(voices[0]);
    else renderVoices();
  })
  .catch((error) => status(error.message, true));
