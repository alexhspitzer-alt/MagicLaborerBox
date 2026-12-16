import { RouteAbstention, settings } from "./routing.mjs";

const options = (model, device, progress_callback) => ({
  revision: model.revision, device, dtype: settings.dtype, progress_callback,
});

export function createSpecialists({ device = "wasm", onProgress, onError, cacheDir, wasmPaths } = {}) {
  let encoder;
  let reranker;
  let library;
  const runtime = () => {
    library ??= import("@huggingface/transformers").then((modules) => {
      modules.env.allowLocalModels = false;
      modules.env.backends.onnx.wasm.numThreads = 1;
      if (cacheDir) modules.env.cacheDir = cacheDir;
      if (wasmPaths) modules.env.backends.onnx.wasm.wasmPaths = wasmPaths;
      return modules;
    }).catch((error) => {
      library = undefined;
      throw error;
    });
    return library;
  };

  function loadEncoder() {
    encoder ??= runtime().then(({ pipeline }) => pipeline(
      "feature-extraction", settings.encoder.id, options(settings.encoder, device, onProgress),
    )).catch((error) => {
      encoder = undefined;
      throw error;
    });
    return encoder;
  }

  function loadReranker() {
    reranker ??= runtime().then(async ({ AutoModelForSequenceClassification, AutoTokenizer }) => {
      const config = options(settings.reranker, device, onProgress);
      const tokenizer = await AutoTokenizer.from_pretrained(settings.reranker.id, config);
      const model = await AutoModelForSequenceClassification.from_pretrained(settings.reranker.id, config);
      return { tokenizer, model };
    }).catch((error) => {
      reranker = undefined;
      throw error;
    });
    return reranker;
  }

  function requireShort(tokenizer, text, limit, reason) {
    const ids = tokenizer.encode(text, { add_special_tokens: false });
    if (ids.length > limit) throw new RouteAbstention(reason);
  }

  return {
    backend: device,
    onError,
    loadEncoder,
    loadReranker,
    async validateInput(text, limit) {
      const pipe = await loadEncoder();
      requireShort(pipe.tokenizer, text, limit, "input_too_long");
    },
    async embed(texts, limit) {
      const pipe = await loadEncoder();
      const rows = [];
      for (const text of texts) {
        requireShort(pipe.tokenizer, text, limit, "input_too_long");
        const tensor = await pipe(text, { pooling: "mean", normalize: true });
        rows.push(Float32Array.from(tensor.data, Number));
      }
      return rows;
    },
    async rerank(query, profiles) {
      const { tokenizer, model } = await loadReranker();
      requireShort(tokenizer, query, settings.question_tokens, "input_too_long");
      for (const profile of profiles) requireShort(tokenizer, profile, settings.profile_tokens, "input_too_long");
      const inputs = tokenizer(profiles.map(() => query), {
        text_pair: profiles, padding: true, truncation: false,
      });
      const result = await model(inputs);
      return Array.from(result.logits.data, Number);
    },
  };
}
