import { z } from "zod/v3";

// Only operational metadata belongs in a diagnostic response, never credential values.
export const PgrAiConfigurationSchema = z.object({
  provider: z.enum(["googleai", "vertex", "disabled", "unconfigured"]),
  model: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,199}$/)
    .nullable(),
  location: z.literal("global").nullable(),
  authentication: z.enum(["api_key", "application_default", "none"]),
  selection: z.enum(["automatic", "explicit"]),
});
export type PgrAiConfiguration = z.infer<typeof PgrAiConfigurationSchema>;

export const ProviderFailureReasonSchema = z.enum([
  "SERVICE_DISABLED",
  "API_KEY_INVALID",
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "IAM_PERMISSION_DENIED",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
  "BILLING_DISABLED",
]);
export type ProviderFailureReason = z.infer<typeof ProviderFailureReasonSchema>;
export const providerFailureReasonMessages: Record<ProviderFailureReason, string> = {
  SERVICE_DISABLED: "O provedor informou que a API solicitada está desativada.",
  API_KEY_INVALID: "O provedor informou que a chave de API é inválida.",
  API_KEY_SERVICE_BLOCKED: "O serviço solicitado foi bloqueado pelas restrições da chave de API.",
  API_KEY_HTTP_REFERRER_BLOCKED: "A origem HTTP foi bloqueada pelas restrições da chave de API.",
  API_KEY_IP_ADDRESS_BLOCKED:
    "O endereço de origem foi bloqueado pelas restrições da chave de API.",
  IAM_PERMISSION_DENIED: "O provedor informou que uma permissão IAM foi negada.",
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: "O token do serviço não inclui um escopo exigido pelo provedor.",
  BILLING_DISABLED: "O provedor informou que o faturamento associado está desativado.",
};

export const AiDiagnosticResponseSchema = z
  .object({
    ok: z.boolean(),
    code: z.enum([
      "RESPONDED",
      "EMPTY_RESPONSE",
      "NOT_CONFIGURED",
      "AUTHORIZATION",
      "QUOTA",
      "MODEL",
      "TIMEOUT",
      "FORMAT",
      "UNAVAILABLE",
    ]),
    message: z.string().trim().min(1).max(1000),
    configuration: PgrAiConfigurationSchema,
    providerReason: ProviderFailureReasonSchema.nullish(),
  })
  .refine((value) => value.ok === (value.code === "RESPONDED"), {
    message: "Resultado de diagnóstico inconsistente.",
  })
  .refine((value) => !value.ok || ["googleai", "vertex"].includes(value.configuration.provider), {
    message: "Resultado sem provedor configurado.",
  });
export type AiDiagnosticResponse = z.infer<typeof AiDiagnosticResponseSchema>;
