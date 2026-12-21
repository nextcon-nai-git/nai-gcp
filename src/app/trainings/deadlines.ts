export const labels = {
  overdue: "Vencido",
  today: "Vence hoje",
  soon: "Em até 30 dias",
  later: "Após 30 dias",
  missing: "Sem data",
} as const;

export type Bucket = keyof typeof labels;
type Entry = {
  line: number;
  code: string;
  course: string;
  date: string;
  bucket: Bucket;
  days: number | null;
};
type Review = {
  reference: string;
  entries: Entry[];
  issues: string[];
};
export const maxChars = 100_000;
export const maxRows = 500;

// Compare calendar days at UTC midnight, independent of browser time zone and DST.
function dayNumber(value: string) {
  const iso = value.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return null;
  const date = new Date(iso + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return date.getTime() / 86_400_000;
}

export function todayInBrazil(now = new Date()) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(now);
}

function bucket(days: number | null): Bucket {
  if (days === null) return "missing";
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  return days <= 30 ? "soon" : "later";
}

export function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function displayDate(value: string) {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
}

export function reviewDeadlines(raw: string, reference: string): Review {
  const entries: Entry[] = [];
  const issues: string[] = [];
  const result = { entries, issues, reference: displayDate(reference) };
  const start = dayNumber(reference);
  if (start === null) {
    issues.push("Informe uma data de referência válida.");
    return result;
  }
  if (raw.length > maxChars) {
    issues.push("O texto ultrapassa 100 mil caracteres. Divida a matriz em partes menores.");
    return result;
  }
  const rows = raw
    .split(/\r\n?|\n/)
    .map((text, i) => ({
      line: i + 1,
      cells: text.split(text.includes("\t") ? "\t" : ";").map((cell) => cell.trim()),
      blank: !text.trim(),
    }))
    .filter((row) => !row.blank);
  if (rows.length && normalizeText(rows[0].cells.join("|")) === "codigo|treinamento|vencimento") {
    rows.shift();
  }
  if (!rows.length || rows.length > maxRows) {
    issues.push("Cole de 1 a 500 linhas de dados por conferência.");
    return result;
  }
  const seen = new Map<string, number[]>();
  const candidates: { key: string; entry: Entry }[] = [];
  for (const { line, cells } of rows) {
    const [code, course, date] = cells;
    if (cells.length !== 3 || !code || !course) {
      issues.push(`Linha ${line} — use três colunas e preencha código e treinamento.`);
      continue;
    }
    if (code.length > 60 || course.length > 160) {
      issues.push(`Linha ${line} — limite de 60 caracteres para código e 160 para treinamento.`);
      continue;
    }
    const key = JSON.stringify([code.toLowerCase(), normalizeText(course)]);
    const lines = seen.get(key) || [];
    lines.push(line);
    seen.set(key, lines);
    const end = dayNumber(date);
    if (date && end === null) {
      issues.push(`Linha ${line} — vencimento inválido. Use DD/MM/AAAA ou AAAA-MM-DD.`);
      continue;
    }
    const days = end === null ? null : end - start;
    candidates.push({
      key,
      entry: { line, code, course, date: displayDate(date), days, bucket: bucket(days) },
    });
  }
  for (const lines of seen.values()) {
    if (lines.length > 1) {
      issues.push(
        `Linhas ${lines.join(", ")} — código e treinamento repetidos. Mantenha apenas o registro a conferir.`
      );
    }
  }
  for (const { key, entry } of candidates) {
    if (seen.get(key)?.length === 1) entries.push(entry);
  }
  entries.sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || a.line - b.line);
  return result;
}
