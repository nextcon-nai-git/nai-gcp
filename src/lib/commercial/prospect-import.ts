import Papa from "papaparse";

export function prospectKey(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const stage = "Situação para o NAI";
const company = "Empresa ou unidade";
const history = "Histórico do contato";
const evidence = "Evidências";

export function parseProspects(csv: string) {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (header) => header.trim(),
    transform: (value) => value.trim(),
  });
  if (
    parsed.errors.length ||
    ![stage, company, history, evidence].every((h) => parsed.meta.fields?.includes(h))
  )
    throw new Error(
      "Confira as colunas Situação para o NAI, Empresa ou unidade, Histórico do contato e Evidências."
    );
  const prospects = [];
  let pending = 0;
  for (const [index, row] of parsed.data.entries()) {
    if (row[stage] === "Verificar recebimento do formulário") {
      pending++;
      continue;
    }
    if (
      row[stage] !== "Prospecção" ||
      !prospectKey(row[company] || "") ||
      !row[history] ||
      !row[evidence]
    )
      throw new Error(`Confira a empresa, a etapa e a evidência na linha ${index + 2}.`);
    const name = row[company];
    const description = [
      row[history],
      row["Grupo operador"],
      row["E-mails usados"],
      [row["Primeiro registro"], row["Último registro"]].filter(Boolean).join(" a "),
      row["Detalhes"],
      row["Portal"],
      row[evidence],
    ]
      .filter(Boolean)
      .join("\n");
    const contactEmail =
      (row["E-mails usados"] || "")
        .split(",")
        .map((email) => email.trim())
        .find(Boolean) || "";
    const emailThreadUrl =
      row[evidence].split(" | ").find((url) => url.startsWith("https://mail.google.com/")) || "";
    if (name.length > 300 || description.length > 100000)
      throw new Error(`Registro muito longo na linha ${index + 2}.`);
    prospects.push({
      name,
      key: prospectKey(name),
      description,
      contactEmail,
      emailThreadUrl,
      location: row["Município/UF"] || "",
    });
  }
  return { prospects, pending };
}
