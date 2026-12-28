import type { OrcamentoOutput } from "@/ai/flows/nai-quote-flow";
import type { SSTService } from "@/lib/services-data";

export function serviceQuantity(value = "") {
  const quantity = Number(value);
  return /^\d*$/.test(value) && Number.isSafeInteger(quantity) ? quantity : null;
}

export function summarizeScope(services: SSTService[], quantities: Record<string, string>) {
  const items: string[] = [];
  let count = 0;
  for (const service of services) {
    const quantity = serviceQuantity(quantities[service.id]);
    if (quantity === null) {
      return {
        count: null,
        scope: null,
        error: `Confira a quantidade de ${service.name}. Use um número inteiro de 0 em diante, sem separadores.`,
      };
    }
    if (!Number.isSafeInteger(count + quantity)) {
      return { count: null, scope: null, error: "O total de itens excede o limite de precisão." };
    }
    if (quantity > 0) {
      count += quantity;
      items.push(`${service.name} — ${quantity} (${service.unit})`);
    }
  }
  return { count, scope: items.join("\n"), error: null };
}

// Match the rounding shown by Intl in both the proposal and the PDF, including 1.005.
const decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumFractionDigits: 2 });

function price(value: number) {
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100))) {
    return null;
  }
  return value === 0 ? 0 : Number(decimal.format(value));
}

export function normalizePackagePrices(packages: OrcamentoOutput["pacotes"]) {
  const reviewed: typeof packages = [];
  for (const item of packages) {
    const setup = price(item.valorImplementacao);
    const monthly = item.valorMensal == null ? undefined : price(item.valorMensal);
    if (setup === null || monthly === null) return null;
    reviewed.push({
      ...item,
      valorImplementacao: setup,
      ...(monthly === undefined ? {} : { valorMensal: monthly }),
    });
  }
  return reviewed;
}
