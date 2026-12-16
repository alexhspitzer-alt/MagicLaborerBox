import catalog from "../fixtures/catalog.json?raw";
import schema from "../fixtures/route.schema.json?raw";
import ortModule from "../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url&no-inline";
import ortWasm from "../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url&no-inline";
import { createRouter } from "./routing.mjs";
import { createSpecialists } from "./models.mjs";

let modelError;
const specialists = createSpecialists({
  wasmPaths: { mjs: ortModule, wasm: ortWasm },
  onError: (error) => { modelError = error.message; },
  onProgress: ({ status, file }) => {
    if (status === "initiate" || status === "done") {
      self.postMessage({ type: "progress", text: status === "done" ? "Loaded " + file : "Loading " + file });
    }
  },
});
const router = createRouter(catalog, schema, specialists);
router.catch(() => {});


async function processRequest({action, question, texts, ...options}) {
  if (action === "score") {
    const { tokenizer } = await specialists.loadReranker();
    const short = texts.map(text => tokenizer.decode(
      tokenizer.encode(text, { add_special_tokens: false }).slice(0, 85),
      { skip_special_tokens: true }));
    const query = tokenizer.decode(tokenizer.encode(question, { add_special_tokens: false }).slice(0, 112), { skip_special_tokens: true });
    return specialists.rerank(query, short);
  }

  const route = await router;
  const record = await route({question,...options});
  if (record.status === "error") throw new Error(modelError || "Source ranking failed");
  return record;
}
self.onmessage = async ({data}) => {
  try { self.postMessage({value: await processRequest(data)}); }
  catch(error) { self.postMessage({error: String(error)}); }
};
