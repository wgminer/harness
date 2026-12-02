# HarnessSpeech

macOS 14+ CLI helper for on-device speech transcription with NVIDIA Parakeet via [FluidAudio](https://github.com/FluidInference/FluidAudio). English uses Parakeet TDT v2; other locales use the multilingual Ultra model. Models live under `--models-dir` (FluidAudio's default cache when omitted). Transcription never downloads: it exits `6` until `--prepare` has fetched and compiled the models.

Built by `scripts/build-speech-helper.sh` and shipped as `resources/HarnessSpeech`.

Usage:

```bash
HarnessSpeech /path/to/recording.wav [--locale en_US] [--models-dir <path>]
HarnessSpeech --prepare [--models-dir <path>]   # download + compile models
HarnessSpeech --check [--models-dir <path>]     # exit 0 if models are on disk
```

Exit codes: `0` success, `4` no speech, `5` audio not ready, `6` models not downloaded.
