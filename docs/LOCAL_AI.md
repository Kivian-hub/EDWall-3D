[Русский](LOCAL_AI.ru.md) · **English**

# Optional local AI search

Tectum 3D's search works without any AI model: exact tag search, fuzzy search, rule-based natural-language queries, and NWD/Excel/SQLite search are built in. An optional local generative search can interpret freer questions when a small quantized model is installed.

## Requirements

- The optional `@huggingface/transformers@3.8.1` package is **not** a dependency of Tectum 3D.
- The verified Qwen3-0.6B ONNX weights are staged locally in `data/models/qwen3-0.6b`.
- No weights, packages, or telemetry are downloaded by the application at runtime.

## Installation

```sh
npm install --no-save @huggingface/transformers@3.8.1
```

Stage the five files from [Qwen3-0.6B-ONNX](https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX) with the hashes in [scripts/local-assets.json](../scripts/local-assets.json). A changed upstream file is rejected. Run `npm run test:extended` to exercise the optional path; the default test suite does not need the model.

The AI search worker loads the package lazily. If it is missing, the command palette and rule-based search continue to work, and the AI field explains that local AI is not installed.

## Privacy and failure behaviour

The optional model runs in a local Node.js worker thread inside the Desktop server (`server/ai-search-worker.mjs`), never in Portable HTML or the browser Live Demo. Prompts never leave your PC. If the model is unavailable, fails to load, or exceeds its context, Tectum 3D falls back to rule-based interpretation and says so in the status line. AI output is only a query suggestion: the user still confirms the resulting selection, and exact links and totals are never produced by the model.
