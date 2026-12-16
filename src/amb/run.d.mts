export function runAMB(options: {
  question: string; jobId: string; model: string; temperature: number; system: string; budget: number;
  report: (text: string) => void;
  generate: (instructions: string, input: string) => Promise<{text: string; finish: string | null}>;
}): Promise<{json: string; finish: string}>;
