# ShowAI

## [⬇️ Download for Mac](https://github.com/Aidan-AutoMatch/ShowAI/releases/latest/download/Show-mac.zip)

Apple silicon Macs only (M1 or newer), about 720 MB. Unzip it and drag Show into Applications. When macOS blocks it, go to System Settings > Privacy & Security and click **Open Anyway**.

Show any AI what you mean. Press a key, talk and point at your screen, press it again, and paste one picture into your AI. The app is called **Show**.

This is an early version, built and tried on Apple silicon Macs (M1 or newer). The code has some Windows paths, but they are untested.

## How it works

1. Press **Control S**.
2. Talk and point at what you mean. A recording stops by itself after 60 seconds.
3. Press **Control S** again.
4. Paste (**Command V**) into your AI.

Speech is turned into text on your computer. The last 20 pictures are kept so you can copy them again.

## Run from source

You need [Node.js](https://nodejs.org).

```bash
npm install
npm start
```

The first start downloads the speech model (Whisper large v3 turbo, about 700 MB) into `models/`. Wait for the download to finish before your first recording.

macOS asks for Screen Recording and Microphone access. After you allow them, quit and reopen the app.

## Build the app

Run `npm start` once first, so that `models/` holds the model. The build puts it inside the app.

```bash
node package-mac.mjs   # installs Show.app in ~/Applications
node package-zip.mjs   # makes dist/Show-mac.zip to share
```

The app is signed ad hoc and is not notarized, so macOS blocks it the first time. See [INSTALL.txt](INSTALL.txt).

## Self-test

`npm test` runs a fake screen and voice through the whole app. No recording is included: add your own as `test/voice.wav` (16 kHz, mono, 16-bit) first.

## Third-party software

The dependencies keep their own licenses. Among them, `libvips` (installed with `sharp`) is LGPL-3.0-or-later. The speech model is downloaded from [Hugging Face](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped) and is not part of this repository. If you share a built app, include the license notices for the software and model inside it.

## License

[MIT](LICENSE)
