// Frame runner for the sherpa-onnx Silero VAD model (silero_vad.onnx, the v4
// interface: x [1, 512], recurrent h and c [2, 1, 64]). The dictation speech
// gate (localSpeechGate.js) calls the runner once per frame; each runner keeps
// its own recurrent state, so one recording never leaks into the next.
// Shared by the ONNX worker and the gate's fixture harness.

const STATE_SHAPE = [2, 1, 64];
const STATE_SIZE = 2 * 64;

function createSileroRunnerFactory(ort, session) {
  return () => {
    let h = new ort.Tensor("float32", new Float32Array(STATE_SIZE), STATE_SHAPE);
    let c = new ort.Tensor("float32", new Float32Array(STATE_SIZE), STATE_SHAPE);
    return async (frame) => {
      const x = new ort.Tensor("float32", frame, [1, frame.length]);
      const out = await session.run({ x, h, c });
      h = out.new_h;
      c = out.new_c;
      return out.prob.data[0];
    };
  };
}

module.exports = { createSileroRunnerFactory };
