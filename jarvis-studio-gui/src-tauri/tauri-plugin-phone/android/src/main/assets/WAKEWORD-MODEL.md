# `hey_astra.onnx` — Provenance, Architecture & Evaluation

Genuinely trained openWakeWord-compatible offline classifier for the **"Hey Astra"** wake phrase. Built from scratch on top of the bundled frozen feature extractors (`melspectrogram.onnx` and `embedding_model.onnx`). It is **not** a renamed or copied `hey_jarvis.onnx`.

## Artifact & ONNX Contract

| Field | Value |
| --- | --- |
| File | `hey_astra.onnx` (`858,813` bytes) |
| SHA-256 | `80c6d5dfae768752e84078a08006046227ae72fbb07cc3245feee10209eb2677` |
| Existing `hey_jarvis.onnx` SHA-256 | `94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb` |
| IR / Opset | IR version `7`, ONNX opset `13` (matches `hey_jarvis.onnx`) |
| Input | `x.1` — `float32[1, 16, 96]` (16 consecutive 96-dim `embedding_model.onnx` frames) |
| Output | `score` — `float32[1, 1]` (wake probability in `[0, 1]`) |
| Architecture | `Flatten(1536) → Linear(1536,128) → LayerNorm → ReLU → Dropout(0.25) → Linear(128,128) → LayerNorm → ReLU → Dropout(0.25) → Linear(128,1) → Sigmoid` |
| Feature scaling | `melspectrogram.onnx` output transformed via `mel / 10.0 + 2.0` |

## Training Data Provenance & Licences (Commercial-Compatible Only)

Synthesised locally using **Piper TTS** (`MIT` licence) with exclusively permissive / commercial-compatible voice datasets. Non-commercial (`CC BY-NC-SA`) and proprietary (`All Rights Reserved`) voices were explicitly excluded after checking each `MODEL_CARD`:

- **`en_US-libritts_r-medium`** — **CC BY 4.0** (48 training speakers, 12 strictly held-out test speakers)
- **`en_US-joe-medium`** — **CC0** (Public Domain, training)
- **`en_US-kristin-medium`** — **Public Domain** (LibriVox, training)
- **`en_GB-cori-medium`** — **CC BY 4.0** (NVIDIA Hi-Fi Multi-Speaker English TTS Dataset, Bakhturina et al. 2021, training)
- **`en_US-bryce-medium`** — **Public Domain** (strictly held-out test speaker)
- **`en_GB-alba-medium`** — **CC BY 4.0** (strictly held-out test speaker)
- **Feature backbone (`melspectrogram.onnx`, `embedding_model.onnx`)** — bundled openWakeWord assets (`Apache-2.0`).

Training dataset (v2): `4,383` positive windows (standalone `"Hey Astra"`, phonetic spellings, and `"Hey Astra, <command>"` tail-aligned clips across speaking speeds `0.76–1.28`, pitch/rate perturbations, early-reflection reverb, bandpass filtering, gain variation, and white/pink/brown/hum noise at `3–24 dB` SNR) and `7,008` negative windows (everyday speech, silence, noise, and 34 targeted confusable phrases including `"Hey Jarvis"`, `"Hey Astro"`, `"Made by Astro"`, `"Hey Astrid"`, `"Hey extra"`, `"Hey master"`, `"Hey Siri"`, `"Okay Google"`). Trained 30 epochs with AdamW + cosine LR, 5× false-positive BCE weighting, and 2 rounds of hard-negative mining.

## Held-Out Evaluation (Strictly Unseen Speakers)

Evaluated on **14 unseen speakers** (`bryce`, `alba`, and 12 unseen `libritts_r` speaker IDs) across fast (`0.82`), normal (`1.0`), and slow (`1.22`) speaking speeds (`42` positive clips, `32` negative clips including unseen confusables, `10` pure silence/noise clips):

| Threshold | Clean TPR | Clean FNR | Scale 32k TPR | Pink 10 dB TPR | White 5 dB TPR | Neg Clean FP | Neg Pink 10 dB FP | Noise/Silence FP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `0.35` | 100.0% | 0.0% | 97.62% | 100.0% | 88.10% | 2/32 (6.25%) | 1/32 (3.13%) | 0/10 (0.0%) |
| `0.50` | 100.0% | 0.0% | 97.62% | 97.62% | 88.10% | 2/32 (6.25%) | 1/32 (3.13%) | 0/10 (0.0%) |
| `0.65` | 97.62% | 2.38% | 97.62% | 95.24% | 88.10% | 2/32 (6.25%) | 1/32 (3.13%) | 0/10 (0.0%) |

### Cross-Check (`Hey Astra` vs `Hey Jarvis`)

| Unseen Speaker | `hey_astra` on "Hey Astra" | `hey_astra` on "Hey Jarvis" | `hey_jarvis` on "Hey Astra" | `hey_jarvis` on "Hey Jarvis" |
| --- | ---: | ---: | ---: | ---: |
| `bryce` (US-M, PD) | 0.996 | 0.000 | 0.000 | 0.999 |
| `alba` (UK-F, CC-BY-4.0) | 0.533 | 0.000 | 0.000 | 0.990 |
| `libritts_r #700` | 0.998 | 0.000 | 0.000 | 0.999 |
| `libritts_r #715` | 0.998 | 0.000 | 0.000 | 0.997 |

The two clean hard-negative triggers at threshold `0.35` were `"Hey Astrid"` (`0.878`) and `"Made by Astro"` (`0.820`). All other 30 negatives (including `"Hey Jarvis"`, `"Hey Astro"`, `"Hey extra"`, `"Hey astronaut"`, `"Hey Siri"`, `"Hey Alexa"`, `"Okay Google"`, and everyday sentences) scored below threshold. On Android, `wakeword.ts` runs transcript verification (`commandAfterWake(text, "astra")`) as a second stage, rejecting non-`"Hey Astra"` triggers before running a command.

## Known Limitations

- Trained on synthetic multi-speaker TTS audio with simulated noise/reverb rather than real recorded human voices in live rooms. Real-world accents, far-field TV chatter, and Samsung Galaxy A33 5G (`SM-A336E`) microphone acoustics must still be verified on-device.
- `"Hey Astrid"` and similar near-homophones can still pass the acoustic stage and rely on the transcript check (or future fine-tuning with real recordings / LibriSpeech negative audio).
