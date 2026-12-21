import { useState } from "react";
import { Button } from "@/components/ui/button";
import { checkSources, sources, type CheckResult } from "./source-check";

const pageSize = 20;
const example = `Chave;Fonte
V-000001;PGR
V-000001;PCMSO
V-000001;EXAMES
V-000001;FOLHA
V-000002;PGR
V-000002;FOLHA`;

function SourceResults({ result }: { result: Exclude<CheckResult, { error: string }> }) {
  const [filter, setFilter] = useState("todas");
  const [page, setPage] = useState(0);
  const rows = result.rows.filter((row) => {
    if (filter === "todas") return true;
    if (filter === "lacunas") return row.missing.length > 0;
    if (filter === "fora") return row.outsideBaseline;
    return row.missing.some((source) => source === filter);
  });
  const pages = Math.ceil(rows.length / pageSize);
  return (
    <div className="space-y-3 border-t pt-4">
      <p role="status">
        De {result.rows.length} chaves distintas, {result.rows.length - result.gaps} aparecem nas
        quatro fontes e {result.gaps} têm lacunas. Linhas repetidas ignoradas na contagem de
        vínculos: {result.duplicates}.
      </p>
      <p className="text-sm">
        {result.baseline
          ? `Chaves da BASE: ${result.baseline}. Fora da BASE: ${result.outside}. A listagem inclui ambos os grupos.`
          : "Sem BASE, a lista considera apenas as chaves presentes em pelo menos uma das quatro fontes."}
      </p>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Exibir chaves
        <select
          className="rounded-md border bg-background p-2"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setPage(0);
          }}
        >
          <option value="todas">Todas</option>
          <option value="lacunas">Com lacunas</option>
          {sources.map((source) => (
            <option value={source} key={source}>
              Sem {source}
            </option>
          ))}
          {result.baseline > 0 && <option value="fora">Fora da BASE</option>}
        </select>
      </label>
      <p aria-live="polite" className="text-sm">
        {rows.length} de {result.rows.length} chaves
      </p>
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Fontes não informadas por chave</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-2">
                  Chave
                </th>
                <th scope="col" className="p-2">
                  Fontes não informadas
                </th>
                {result.baseline > 0 && (
                  <th scope="col" className="p-2">
                    Na BASE
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.slice(page * pageSize, (page + 1) * pageSize).map((row) => (
                <tr key={row.key} className="border-b">
                  <th scope="row" className="whitespace-nowrap p-2 font-mono font-medium">
                    {row.key}
                  </th>
                  <td className="p-2">{row.missing.join(", ") || "Quatro fontes informadas"}</td>
                  {result.baseline > 0 && (
                    <td className="p-2">{row.outsideBaseline ? "Não" : "Sim"}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>Nenhuma chave neste filtro.</p>
      )}
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            Anterior
          </Button>
          <span aria-live="polite">
            Página {page + 1} de {pages}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={page + 1 === pages}
            onClick={() => setPage(page + 1)}
          >
            Próxima
          </Button>
        </div>
      )}
      <p className="text-sm">
        O resultado mostra só a presença de chaves no texto. Confira documentos, períodos e vínculos
        nas fontes originais. Uma lacuna não comprova irregularidade.
      </p>
    </div>
  );
}

export function SourcePanel() {
  const [input, setInput] = useState("");
  const [bulkLines, setBulkLines] = useState(0);
  const [result, setResult] = useState<CheckResult | null>(null);
  function edit(value: string) {
    if (value.length > 1_000_000) {
      setInput("");
      setBulkLines(0);
      setResult(checkSources(value));
      return;
    }
    const lines = value.split(/\r\n?|\n/);
    setBulkLines(lines.length > 1000 || value.length > 24000 ? lines.length : 0);
    setInput(value);
    setResult(null);
  }
  return (
    <section
      aria-labelledby="local-check"
      className="space-y-4 rounded-xl border bg-card p-4 text-card-foreground"
    >
      <h2 id="local-check" className="text-xl font-semibold">
        Conferência local de vínculos
      </h2>
      <p id="source-instructions" className="text-sm">
        Use uma empresa e um período por vez. Atribua a cada vínculo uma chave fictícia com V- e
        seis dígitos. Repita a mesma chave em cada fonte em que o vínculo foi localizado. Não cole
        nomes, CPF, valores ou dados clínicos. O NAI processa estas linhas no navegador, sem
        salvá-las ou enviá-las. Ao trocar de empresa, a lista e os resultados são descartados.
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">Como montar a lista e exemplo</summary>
        <p className="my-2">
          Cole duas colunas da planilha ou separe os campos por ponto e vírgula. O cabeçalho é
          opcional. Use PGR, PCMSO, EXAMES ou FOLHA em letras maiúsculas. Para identificar vínculos
          ausentes das quatro fontes, acrescente uma linha com BASE para cada chave da relação
          esperada.
        </p>
        <pre className="rounded-md bg-muted p-3 text-muted-foreground">{example}</pre>
        <p className="mt-2">
          Neste exemplo, faltam PCMSO e EXAMES para V-000002. Limite de 50.000 linhas e 1 milhão de
          caracteres.
        </p>
      </details>
      <label htmlFor="source-pairs" className="block text-sm font-medium">
        Chave e fonte, uma combinação por linha
      </label>
      <textarea
        id="source-pairs"
        aria-describedby="source-instructions"
        aria-invalid={!!result && "error" in result}
        className="w-full rounded-md border bg-background p-3 font-mono text-sm"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        rows={6}
        readOnly={bulkLines > 0}
        value={bulkLines ? "" : input}
        placeholder={bulkLines ? "Lote em memória para conferência" : example}
        onPaste={(event) => {
          if (bulkLines) {
            event.preventDefault();
            return;
          }
          const text = event.clipboardData.getData("text/plain");
          const { selectionStart, selectionEnd } = event.currentTarget;
          const next = input.slice(0, selectionStart) + text + input.slice(selectionEnd);
          // Avoid inserting thousands of editable nodes before React can process the batch.
          if (next.length > 24000 || next.split(/\r\n?|\n/, 1001).length > 1000) {
            event.preventDefault();
            edit(next);
          }
        }}
        onChange={(event) => edit(event.target.value)}
      />
      {bulkLines > 0 && (
        <p role="status" className="text-sm">
          Lote recebido com {bulkLines} linhas, incluindo eventuais linhas em branco. A conferência
          usa o texto completo. Para substituir a lista, use Limpar dados e cole o novo lote.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          disabled={!input.trim()}
          onClick={() => setResult(checkSources(input))}
        >
          Conferir vínculos
        </Button>
        <Button type="button" variant="outline" disabled={!input} onClick={() => edit("")}>
          Limpar dados
        </Button>
      </div>
      {result &&
        ("error" in result ? (
          <p role="alert">{result.error} A conferência não foi executada.</p>
        ) : (
          <SourceResults result={result} />
        ))}
    </section>
  );
}
