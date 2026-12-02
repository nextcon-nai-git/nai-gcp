import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/require-auth";
import { AuthError, forbidden } from "@/lib/auth/errors";
import { getPgrAi, getPgrAiConfiguration } from "@/services/pgr-ai-provider";
import { aiFailureCode, aiFailureMessage, aiFailureReason } from "@/lib/ai-failure";
import { privateFailure, privateHeaders } from "@/lib/http/private-api";
import { abortable } from "@/lib/abortable";
import { PgrAiConfigurationSchema } from "@/lib/ai-diagnostic";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (user.role !== "SUPER_ADMIN")
      throw forbidden("Diagnóstico disponível para a administração.");
    const configuration = PgrAiConfigurationSchema.parse(getPgrAiConfiguration());
    const runtime = getPgrAi();
    if (!runtime)
      return NextResponse.json(
        {
          ok: false,
          code: "NOT_CONFIGURED",
          message:
            configuration.provider === "disabled"
              ? "A IA documental está desativada na configuração do serviço."
              : "Provedor de IA documental não configurado.",
          configuration,
        },
        { headers: privateHeaders }
      );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await abortable(
        runtime.generate({
          prompt: "Responda somente OK. Teste de disponibilidade, sem dados pessoais.",
          config: { maxOutputTokens: 128 },
          abortSignal: controller.signal,
        }),
        controller.signal
      );
      const responded = typeof result.text === "string" && result.text.trim().length > 0;
      return NextResponse.json(
        {
          ok: responded,
          code: responded ? "RESPONDED" : "EMPTY_RESPONSE",
          message: responded
            ? "O provedor documental respondeu ao teste. Isto não certifica a análise de documentos nem os demais motores de IA."
            : "O provedor não retornou conteúdo no teste. A disponibilidade da IA documental não foi confirmada.",
          configuration,
        },
        { headers: privateHeaders }
      );
    } catch (error) {
      const code = aiFailureCode(error);
      return NextResponse.json(
        {
          ok: false,
          code,
          message: aiFailureMessage(code),
          configuration,
          providerReason: aiFailureReason(error),
        },
        { headers: privateHeaders }
      );
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    if (error instanceof AuthError) return privateFailure(error);
    return NextResponse.json(
      { ok: false, code: "UNAVAILABLE", message: "Diagnóstico indisponível." },
      { status: 503, headers: privateHeaders }
    );
  }
}
