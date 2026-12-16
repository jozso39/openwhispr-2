---
paths:
  - "model-registry/**"
  - "src/models/**"
  - "src/helpers/*Server.js"
  - "src/helpers/sidecar*"
  - "src/helpers/whisper*"
  - "src/helpers/parakeet*"
  - "src/helpers/llama*"
  - "src/helpers/localModelPolicyGate.js"
  - "src/helpers/onnxWorker*"
  - "src/workers/**"
  - "scripts/download-*"
---

# Local models and sidecar processes

See [docs/architecture-reference.md](../../docs/architecture-reference.md), §8 Model Registry and the Helper Modules entries for the files you touch.

- **Model registry.** The catalog source is `model-registry/`. `src/models/modelRegistryData.json` and the reader files beside it are generated, so run `npm run model-registry:sync` and never edit them by hand. `npm run model-registry:verify` is part of `quality-check`.
- **Policy gate.** Every local engine must be registered with `localModelPolicyGate.js` in `ipcHandlers.js`'s gate setup, or it runs unenforced. `POLICY_*` refusals are terminal: no retry, no fallback to another engine or the cloud.
- **New sidecar binaries:**
  - add a download script in `scripts/` and include it in the `prebuild*` scripts;
  - spawn with `detached: process.platform !== "win32"`;
  - call `sidecarPidFile.write(name, pid)` right after spawn, and `clear(name)` on close;
  - add the binary to `EXPECTED_BINARY_FRAGMENTS` in `sidecarReaper.js`;
  - register its stop with `sidecarRegistry.register(name, stop)`.
- **llama-server is shared** and holds one model. A restart waits until the server isn't busy (`busyWaitMs`) and throws `LOCAL_MODEL_BUSY` rather than cutting off work.
- **ONNX inference** runs only in the utility process (`onnxWorkerClient.js` → `src/workers/onnxWorker.js`), never in main.
- **Model files** live in `~/.cache/openwhispr/{whisper-models,parakeet-models,models}/`. They're shared by every dev instance on the machine.
