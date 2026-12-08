# Android TTS

A project for pluggable offline text-to-speech voices. This first version contains the browser player in `web/`. The open-source training pipeline and the Android engine will live alongside it when they are ready.

## Web player

Serve the site from this repository:

```sh
python3 -m http.server 8766 --bind 127.0.0.1 --directory web
```

Open [localhost:8766](http://127.0.0.1:8766/). Pick a bundled catalog entry or load a Piper ONNX file and its JSON configuration from your device. The web worker runs standard eSpeak Piper voices using ONNX Runtime Web and Piper WASM. The first synthesis needs network access for the runtime and any remote voice files. The app sends text and imported models to the browser worker for local inference.

Change `web/voices.json` to add a supported voice. Each entry needs an ID, a name, an ONNX URL, and a config URL. The description, voice source link, and example WAV are optional. Relative URLs resolve from the Pages project path. Remote model hosts need to allow cross-origin fetches. A Release can also supply a model and config for download and local import.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys only `web/` to [bitplane.github.io/android-tts](https://bitplane.github.io/android-tts/). Set **Settings → Pages → Source** to **GitHub Actions** in the GitHub repository. The site has no build step.

The optional `web/demo-voices.json` catalog and its assets can live in a separate local commit. Dropping that commit leaves the public catalog and player intact. Files deployed in the Pages web directory are publicly downloadable.
