export const sources = ["PGR", "PCMSO", "EXAMES", "FOLHA"] as const;
export type Source = (typeof sources)[number];

interface SourceRow {
  key: string;
  missing: Source[];
  outsideBaseline: boolean;
}
export type CheckResult =
  | { error: string }
  | {
      rows: SourceRow[];
      gaps: number;
      outside: number;
      baseline: number;
      duplicates: number;
    };

const validSources = new Set<string>([...sources, "BASE"]);

// The optional roster is a fifth input, never a substitute for one of the four sources.
export function checkSources(input: string): CheckResult {
  if (input.length > 1000000) {
    return { error: "O texto excede 1 milhão de caracteres. Separe os lotes por chave." };
  }
  const byKey = new Map<string, Set<string>>();
  let duplicates = 0;
  let baseline = 0;
  let count = 0;
  const lines = input.split(/\r\n?|\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const fields = line.split(/[;\t]/).map((field) => field.trim());
    if (fields.length !== 2) {
      return { error: `Linha ${index + 1}. Use apenas duas colunas, Chave e Fonte.` };
    }
    const [key, source] = fields;
    if (!count && /^chave$/i.test(key) && /^fonte$/i.test(source)) {
      count++;
      continue;
    }
    if (!/^V-\d{6}$/.test(key)) {
      return { error: `Linha ${index + 1}. Use uma chave fictícia no formato V-000001.` };
    }
    if (!validSources.has(source)) {
      return { error: `Linha ${index + 1}. Informe PGR, PCMSO, EXAMES, FOLHA ou BASE.` };
    }
    if (++count > 50000) {
      return { error: "Limite de 50.000 linhas, incluindo cabeçalho. Separe os lotes por chave." };
    }
    const seen = byKey.get(key) ?? new Set<string>();
    if (seen.has(source)) {
      duplicates++;
      continue;
    }
    if (source === "BASE") baseline++;
    seen.add(source);
    byKey.set(key, seen);
  }
  if (!byKey.size) return { error: "Cole ao menos uma linha de dados." };

  let gaps = 0;
  let outside = 0;
  const rows = Array.from(byKey, ([key, seen]) => {
    const missing = sources.filter((source) => !seen.has(source));
    if (missing.length) gaps++;
    const outsideBaseline = baseline > 0 && !seen.has("BASE");
    if (outsideBaseline) outside++;
    return { key, missing, outsideBaseline };
  });
  rows.sort((a, b) => a.key.localeCompare(b.key));
  return { rows, gaps, outside, baseline, duplicates };
}
