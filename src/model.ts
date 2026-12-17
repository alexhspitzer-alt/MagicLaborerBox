export const MODEL_ID = 'SmolLM2-360M-Instruct-q4f32_1-MLC';
export const CONTEXT_SIZE = 4096;
export const MAX_OUTPUT_TOKENS = 1024;
export type Mode = 'text' | 'image';
export type ModelOption = {
  id: string; name: string; mode: Mode; size: string; context: string; description: string;
  backend?: 'sd-turbo' | 'janus'; repo?: string; role?: string; requiresF16?: boolean;
  contextTokens?: number; maxOutputTokens?: number;
  cacheMiB: number; specialty?: string;
  lowMemory?: boolean; stagedLoading?: boolean;
};
const compactText = {
  context: '2,048 tokens · up to 512 output tokens',
  contextTokens: 2048, maxOutputTokens: 512, requiresF16: true, lowMemory: true,
};
function textOption(key: string, name: string, parameters: string, cacheMiB: number, specialty: string): ModelOption {
  const description = ({
    Base: 'Pretrained for continuation. The app still sends chat prompts, so instruction following may be unreliable.',
    Reasoning: 'Allow extra output tokens for intermediate reasoning.',
    Coding: 'Code generation, debugging and explanation.',
    Math: 'Tuned for mathematical problems.',
    Chat: 'Conversational responses and multi-turn dialogue.',
  } as Record<string, string>)[specialty] ?? 'General instruction following.';
  return { id: key + '-q4f32_1-MLC', mode: 'text', name, specialty, cacheMiB,
    size: parameters + ' · 4-bit', context: '4,096 tokens', description };
}

export const MODELS: ModelOption[] = [
  { id: MODEL_ID, name: 'SmolLM2 360M Instruct', mode: 'text', cacheMiB: 196, size: '360M · 4-bit · ~194 MiB weights', context: '4,096 tokens', description: 'Smallest download. A good starting point for constrained devices.' },
  { id: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 0.5B Instruct', mode: 'text', cacheMiB: 272, size: '0.5B · 4-bit · ~265 MiB weights', context: '4,096 tokens', description: 'Compact general-purpose instruction model.' },
  { id: 'Qwen3-0.6B-q4f32_1-MLC', name: 'Qwen3 0.6B', mode: 'text', cacheMiB: 331, size: '0.6B · 4-bit', context: '4,096 tokens', description: 'Small reasoning model. Thinking can use much of the output budget. For short answers or strict JSON, choose an Instruct model.' },
  { id: 'Llama-3.2-1B-Instruct-q4f32_1-MLC', name: 'Llama 3.2 1B Instruct', mode: 'text', cacheMiB: 672, size: '1B · 4-bit · ~663 MiB weights', context: '4,096 tokens', description: 'A larger alternative for everyday tasks.' },
  { id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 1.5B Instruct', mode: 'text', cacheMiB: 835, size: '1.5B · 4-bit · ~828 MiB weights', context: '4,096 tokens', description: 'A medium text option for everyday tasks.' },
  { id: 'Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 Coder 1.5B Instruct', mode: 'text', cacheMiB: 835, size: '1.5B · 4-bit', context: '4,096 tokens', description: 'Tuned for code generation and explanation.' },
  { id: 'SmolLM2-1.7B-Instruct-q4f32_1-MLC', name: 'SmolLM2 1.7B Instruct', mode: 'text', cacheMiB: 920, size: '1.7B · 4-bit', context: '4,096 tokens', description: 'A larger SmolLM2 option for instruction following.' },
  { id: 'Qwen2.5-3B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 3B Instruct', mode: 'text', cacheMiB: 1663, size: '3B · 4-bit · ~1,656 MiB weights', context: '4,096 tokens', description: 'A step up in text capability. Estimated GPU allocation: ~2,894 MB, plus browser overhead. Try this before the 7B model.' },
  { id: 'Llama-3.2-3B-Instruct-q4f32_1-MLC', name: 'Llama 3.2 3B Instruct', mode: 'text', cacheMiB: 1732, size: '3B · 4-bit · ~1,724 MiB weights', context: '4,096 tokens', description: 'An alternative larger instruct model. Estimated GPU allocation: ~2,952 MB, plus browser overhead.' },
  { id: 'Qwen2.5-7B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 7B Instruct', mode: 'text', cacheMiB: 4093, size: '7B · 4-bit · ~4,086 MiB weights', context: '4,096 tokens', description: 'Large text option. Estimated GPU allocation: ~5,900 MB, plus browser overhead; may exceed phone memory. Slow generations are allowed to finish.' },
  textOption('Qwen2.5-Coder-0.5B-Instruct', 'Qwen2.5 Coder 0.5B', '0.5B', 272, 'Coding'),
  textOption('Qwen2.5-Coder-3B-Instruct', 'Qwen2.5 Coder 3B', '3B', 1663, 'Coding'),
  textOption('Qwen2.5-Coder-7B-Instruct', 'Qwen2.5 Coder 7B', '7B', 4093, 'Coding'),
  textOption('Qwen2.5-Math-1.5B-Instruct', 'Qwen2.5 Math 1.5B', '1.5B', 835, 'Math'),
  textOption('Qwen2-Math-7B-Instruct', 'Qwen2 Math 7B', '7B', 4093, 'Math'),
  textOption('OLMo-2-0425-1B-Instruct', 'OLMo 2 1B Instruct', '1B', 780, 'Instruct'),
  textOption('stablelm-2-zephyr-1_6b', 'StableLM 2 Zephyr 1.6B', '1.6B', 905, 'Chat'),
  textOption('Hermes-3-Llama-3.2-3B', 'Hermes 3 Llama 3.2 3B', '3B', 1732, 'Chat'),
  textOption('Qwen3-1.7B', 'Qwen3 1.7B', '1.7B', 960, 'Reasoning'),
  textOption('Qwen3-4B', 'Qwen3 4B', '4B', 2240, 'Reasoning'),
  textOption('Qwen3-8B', 'Qwen3 8B', '8B', 4500, 'Reasoning'),
  textOption('DeepSeek-R1-Distill-Qwen-7B', 'DeepSeek R1 Distill Qwen 7B', '7B', 4093, 'Reasoning'),
  textOption('Ministral-3-3B-Base-2512', 'Ministral 3 3B Base', '3B', 2050, 'Base'),
  textOption('Ministral-3-3B-Reasoning-2512', 'Ministral 3 3B Reasoning', '3B', 2050, 'Reasoning'),
  textOption('Ministral-3-3B-Instruct-2512-BF16', 'Ministral 3 3B Instruct', '3B', 2050, 'Instruct'),
  textOption('Phi-4-mini-instruct', 'Phi 4 Mini 3.8B Instruct', '3.8B', 2200, 'Instruct'),
  textOption('gemma-2-2b-it', 'Gemma 2 2B Instruct', '2B', 1470, 'Instruct'),
  {
    id: 'gemma-2-2b-it-q4f16_1-MLC-4k', name: 'Gemma 2 2B Instruct · standard float16',
    mode: 'text', size: '2B · 4-bit', cacheMiB: 1470, context: '4,096 tokens',
    contextTokens: 4096, requiresF16: true,
    description: 'Standard context Gemma 2. Requires GPU float16.'
  },
  {
    id: 'phi-2-q4f32_1-MLC', name: 'Phi-2 2.7B · base',
    mode: 'text', size: '2.7B · 4-bit', cacheMiB: 1550, context: '2,048 tokens',
    contextTokens: 2048, specialty: 'Base',
    description: 'Pretrained continuation model. Download size is estimated. The app sends chat prompts, which may reduce instruction following.'
  },
  {
    id: 'phi-2-q4f16_1-MLC', name: 'Phi-2 2.7B · base float16',
    mode: 'text', size: '2.7B · 4-bit', cacheMiB: 1550, context: '2,048 tokens',
    contextTokens: 2048, specialty: 'Base', requiresF16: true,
    description: 'Pretrained continuation model using float16 computation. Download size is estimated. The app sends chat prompts, which may reduce instruction following.'
  },
  textOption('Mistral-7B-Instruct-v0.3', 'Mistral 7B Instruct v0.3', '7B', 3900, 'Instruct'),
  textOption('Llama-3.1-8B-Instruct', 'Llama 3.1 8B Instruct', '8B', 4500, 'Instruct'),
  { ...compactText, id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', name: 'SmolLM2 360M · low memory', mode: 'text', cacheMiB: 196, size: '360M · 4-bit', description: 'The lightest text option on devices with GPU float16. Good for short, simple jobs.' },
  { ...compactText, id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 0.5B · low memory', mode: 'text', cacheMiB: 272, size: '0.5B · 4-bit', description: 'General-purpose Qwen with 16-bit computation and a shorter context. Requires GPU float16.' },
  { ...compactText, id: 'gemma3-1b-it-q4f16_1-MLC', name: 'Gemma 3 1B · low memory', mode: 'text', cacheMiB: 573, size: '1B · 4-bit', description: 'Compact Gemma instruction model. Requires GPU float16.' },
  { id: 'TinyLlama-1.1B-Chat-v1.0-q4f32_1-MLC-1k', name: 'TinyLlama 1.1B · low memory', mode: 'text', cacheMiB: 593, size: '1.1B · 4-bit', context: '1,024 tokens · up to 256 output tokens', contextTokens: 1024, maxOutputTokens: 256, lowMemory: true, description: 'Short-context alternative for devices without GPU float16.' },
  { ...compactText, id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 1B · low memory', mode: 'text', cacheMiB: 672, size: '1B · 4-bit', description: 'The 1B Llama with 16-bit computation and a shorter context. Requires GPU float16.' },
  { ...compactText, id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 1.5B · low memory', mode: 'text', cacheMiB: 835, size: '1.5B · 4-bit', description: 'The 1.5B Qwen with 16-bit computation and a shorter context. Requires GPU float16.' },
  { ...compactText, id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 3B · lower memory', mode: 'text', cacheMiB: 1732, size: '3B · 4-bit · ~1,724 MiB weights', description: 'Uses 16-bit computation and a shorter context to reduce memory. Published GPU estimate at 4,096 tokens: ~2,264 MB. Browser overhead is additional. Requires GPU float16 support and a separate download.' },
  { id: 'sd-turbo', name: 'Stable Diffusion Turbo', mode: 'image', backend: 'sd-turbo', repo: 'schmuell/sd-turbo-ort-web', cacheMiB: 2396, size: '~2.34 GiB weights', context: '77 prompt tokens · 512 × 512 pixels', description: 'One diffusion step per image. Several GB of free memory recommended. Requires GPU float16 support.', requiresF16: true },
  { id: 'sd-turbo-low-memory', name: 'Stable Diffusion Turbo · low memory', mode: 'image', backend: 'sd-turbo', repo: 'schmuell/sd-turbo-ort-web', cacheMiB: 2396, size: '~2.34 GiB weights · shared SD-Turbo cache', context: '77 prompt tokens · 512 × 512 pixels', lowMemory: true, stagedLoading: true, requiresF16: true, description: 'Loads one network at a time and releases it before the next stage. Same image size and shared weights as SD-Turbo. Slower: networks reload from the local cache for every drawing. Several GB of free memory may still be needed. Requires GPU float16 support.' },
  { id: 'janus-pro-1b', name: 'Janus Pro 1B', mode: 'image', backend: 'janus', repo: 'onnx-community/Janus-Pro-1B-ONNX', role: '<|User|>', cacheMiB: 2150, size: '~2.1 GiB weights · mixed 4-bit / float32', context: '384 × 384 pixels · 576 image tokens', description: 'Draws an image token by token. Several GB of free memory recommended; slow generations are allowed.' },
  { id: 'janus-1.3b', name: 'Janus 1.3B', mode: 'image', backend: 'janus', repo: 'onnx-community/Janus-1.3B-ONNX', role: 'User', cacheMiB: 2150, size: '~2.1 GiB weights · mixed 4-bit / float32', context: '384 × 384 pixels · 576 image tokens', description: 'Original Janus image model. Several GB of free memory recommended; slow generations are allowed.' },
  {"id":"SmolLM2-1.7B-Instruct-q4f16_1-MLC","name":"SmolLM2 1.7B Instruct · low memory","mode":"text","cacheMiB":920,"size":"1.7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"A larger SmolLM2 option for instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen2.5-3B-Instruct-q4f16_1-MLC","name":"Qwen2.5 3B Instruct · low memory","mode":"text","cacheMiB":1663,"size":"3B · 4-bit · ~1,656 MiB weights","context":"2,048 tokens · up to 512 output tokens","description":"A step up in text capability. Estimated GPU allocation: ~2,894 MB, plus browser overhead. Try this before the 7B model. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen2.5-7B-Instruct-q4f16_1-MLC","name":"Qwen2.5 7B Instruct · low memory","mode":"text","cacheMiB":4093,"size":"7B · 4-bit · ~4,086 MiB weights","context":"2,048 tokens · up to 512 output tokens","description":"Large text option. Estimated GPU allocation: ~5,900 MB, plus browser overhead; may exceed phone memory. Slow generations are allowed to finish. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC","mode":"text","name":"Qwen2.5 Coder 3B · low memory","specialty":"Coding","cacheMiB":1663,"size":"3B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Code generation, debugging and explanation. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC","mode":"text","name":"Qwen2.5 Coder 7B · low memory","specialty":"Coding","cacheMiB":4093,"size":"7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Code generation, debugging and explanation. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen2-Math-7B-Instruct-q4f16_1-MLC","mode":"text","name":"Qwen2 Math 7B · low memory","specialty":"Math","cacheMiB":4093,"size":"7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Tuned for mathematical problems. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"stablelm-2-zephyr-1_6b-q4f16_1-MLC","mode":"text","name":"StableLM 2 Zephyr 1.6B · low memory","specialty":"Chat","cacheMiB":905,"size":"1.6B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Conversational responses and multi-turn dialogue. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Hermes-3-Llama-3.2-3B-q4f16_1-MLC","mode":"text","name":"Hermes 3 Llama 3.2 3B · low memory","specialty":"Chat","cacheMiB":1732,"size":"3B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Conversational responses and multi-turn dialogue. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen3-1.7B-q4f16_1-MLC","mode":"text","name":"Qwen3 1.7B · low memory","specialty":"Reasoning","cacheMiB":960,"size":"1.7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Allow extra output tokens for intermediate reasoning. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen3-4B-q4f16_1-MLC","mode":"text","name":"Qwen3 4B · low memory","specialty":"Reasoning","cacheMiB":2240,"size":"4B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Allow extra output tokens for intermediate reasoning. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Qwen3-8B-q4f16_1-MLC","mode":"text","name":"Qwen3 8B · low memory","specialty":"Reasoning","cacheMiB":4500,"size":"8B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Allow extra output tokens for intermediate reasoning. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC","mode":"text","name":"DeepSeek R1 Distill Qwen 7B · low memory","specialty":"Reasoning","cacheMiB":4093,"size":"7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Allow extra output tokens for intermediate reasoning. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Ministral-3-3B-Base-2512-q4f16_1-MLC","mode":"text","name":"Ministral 3 3B Base · low memory","specialty":"Base","cacheMiB":2050,"size":"3B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Pretrained for continuation. The app still sends chat prompts, so instruction following may be unreliable. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Ministral-3-3B-Reasoning-2512-q4f16_1-MLC","mode":"text","name":"Ministral 3 3B Reasoning · low memory","specialty":"Reasoning","cacheMiB":2050,"size":"3B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"Allow extra output tokens for intermediate reasoning. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC","mode":"text","name":"Ministral 3 3B Instruct · low memory","specialty":"Instruct","cacheMiB":2050,"size":"3B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"General instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Phi-4-mini-instruct-q4f16_1-MLC","mode":"text","name":"Phi 4 Mini 3.8B Instruct · low memory","specialty":"Instruct","cacheMiB":2200,"size":"3.8B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"General instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"gemma-2-2b-it-q4f16_1-MLC","mode":"text","name":"Gemma 2 2B Instruct · low memory","specialty":"Instruct","cacheMiB":1470,"size":"2B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"General instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Mistral-7B-Instruct-v0.3-q4f16_1-MLC","mode":"text","name":"Mistral 7B Instruct v0.3 · low memory","specialty":"Instruct","cacheMiB":3900,"size":"7B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"General instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
  {"id":"Llama-3.1-8B-Instruct-q4f16_1-MLC","mode":"text","name":"Llama 3.1 8B Instruct · low memory","specialty":"Instruct","cacheMiB":4500,"size":"8B · 4-bit","context":"2,048 tokens · up to 512 output tokens","description":"General instruction following. Uses float16 computation and a shorter context. Requires GPU float16 and a separate download.","contextTokens":2048,"maxOutputTokens":512,"requiresF16":true,"lowMemory":true},
];
export function getModel(id: string) {
  const model = MODELS.find(model => model.id === id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  return model;
}
