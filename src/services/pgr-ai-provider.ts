import "server-only";
import { genkit } from "genkit";
import { vertexAI } from "@genkit-ai/google-genai";
import { ai } from "@/ai/genkit";
import { firebaseConfig } from "@/firebase/config";
import type { PgrAiConfiguration } from "@/lib/ai-diagnostic";

let vertexRuntime: { key: string; runtime: ReturnType<typeof genkit> } | undefined;

export function getPgrAiConfiguration(): PgrAiConfiguration {
  if (process.env.PGR_AI_PROVIDER === "disabled")
    return {
      provider: "disabled",
      model: null,
      location: null,
      authentication: "none",
      selection: "explicit",
    };
  const explicitVertex = process.env.PGR_AI_PROVIDER === "vertex";
  const hasApiKey = Boolean(
    process.env.GOOGLE_GENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  );
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  if (!explicitVertex && hasApiKey)
    return {
      provider: "googleai",
      model,
      location: null,
      authentication: "api_key",
      selection: "automatic",
    };
  if (explicitVertex || process.env.K_SERVICE)
    return {
      provider: "vertex",
      model,
      location: "global",
      authentication: "application_default",
      selection: explicitVertex ? "explicit" : "automatic",
    };
  return {
    provider: "unconfigured",
    model: null,
    location: null,
    authentication: "none",
    selection: "automatic",
  };
}

// App Hosting uses its runtime service account (ADC), never a downloaded key.
export function getPgrAi() {
  const configuration = getPgrAiConfiguration();
  if (configuration.provider === "googleai") return ai;
  if (configuration.provider !== "vertex") return null;
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || firebaseConfig.projectId;
  const model = configuration.model || "gemini-3.8-flash";
  const key = JSON.stringify([projectId, model]);
  if (vertexRuntime?.key !== key)
    vertexRuntime = {
      key,
      runtime: genkit({
        plugins: [vertexAI({ projectId, location: "global" })],
        model: vertexAI.model(model),
      }),
    };
  return vertexRuntime.runtime;
}
