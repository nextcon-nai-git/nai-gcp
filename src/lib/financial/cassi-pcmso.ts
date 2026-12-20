import { z } from "zod/v3";

const price = z.number().int().positive().max(999_999_999);
export const CassiPcmsoPrices = z
  .object({
    consultationCents: price,
    assessmentCents: price,
  })
  .strict();

export const CassiPcmsoReference = CassiPcmsoPrices.extend({
  version: z.literal(1),
  validFrom: z.literal("2026-05-01"),
  validThrough: z.literal("2027-04-30"),
  createdAt: z.string().datetime(),
});
export type CassiPcmsoReference = z.infer<typeof CassiPcmsoReference>;

export const procedures = [
  {
    key: "consultationCents",
    code: "1.01.01.012",
    title: "Consulta em consultório",
    scope:
      "EPS, admissional, demissional, mudança de risco, homologação de atestado, perícia e PAVAS.",
  },
  {
    key: "assessmentCents",
    code: "0.096.03.0151",
    title: "Avaliação clínica de saúde ocupacional",
    scope: "Retorno ao trabalho, avaliação de capacidade laborativa e de deficiência.",
  },
] as const;
