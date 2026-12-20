"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useUser } from "@/firebase";
import { getActionIdToken } from "@/lib/auth/action-token";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CassiPcmsoPrices, CassiPcmsoReference, procedures } from "@/lib/financial/cassi-pcmso";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function cents(value: FormDataEntryValue | null) {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,7})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}

export function PcmsoPrices() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  if (isUserLoading) return <p role="status">Verificando acesso aos preços…</p>;
  const finance =
    role === "SUPER_ADMIN" ||
    (role === "ADMIN" && !tenantId && (!companyId || companyId === "nextcon"));
  if (!user || userError || !finance)
    return (
      <p className="text-sm text-slate-300">
        A tabela do PCMSO é restrita à administração financeira.
      </p>
    );
  return <PricesSession key={JSON.stringify([user.uid, role, companyId, tenantId])} />;
}

function PricesSession() {
  const [reference, setReference] = useState<CassiPcmsoReference | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [confirmed, setConfirmed] = useState(false);
  const pending = useRef<AbortController | null>(null);

  const request = useCallback(
    async (prices?: { consultationCents: number; assessmentCents: number }) => {
      if (pending.current) return;
      const current = new AbortController();
      pending.current = current;
      try {
        const token = await getActionIdToken();
        if (current.signal.aborted) return;
        const response = await fetch("/api/financial/cassi-pcmso", {
          method: prices ? "POST" : "GET",
          cache: "no-store",
          headers: {
            Authorization: "Bearer " + token,
            ...(prices ? { "Content-Type": "application/json" } : {}),
          },
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(30000)]),
          ...(prices ? { body: JSON.stringify(prices) } : {}),
        });
        if (current.signal.aborted) return;
        if (response.status === 409) {
          setError(
            "Os preços já foram cadastrados. Consulte novamente para conferir a referência salva."
          );
          return;
        }
        if (!response.ok) throw new Error();
        const { reference: record } = await response.json();
        if (current.signal.aborted) return;
        setReference(record === null && !prices ? null : CassiPcmsoReference.parse(record));
      } catch {
        if (!current.signal.aborted)
          setError("Não foi possível confirmar os preços. Consulte novamente antes de cadastrar.");
      } finally {
        if (pending.current === current) {
          pending.current = null;
          setBusy(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    // Skip the first read if the tab or user changes before mount completes.
    queueMicrotask(() => {
      if (active) void request();
    });
    return () => {
      active = false;
      pending.current?.abort();
      pending.current = null;
    };
  }, [request]);

  function refresh(prices?: { consultationCents: number; assessmentCents: number }) {
    if (pending.current) return;
    setBusy(true);
    setError("");
    setReference(undefined);
    setConfirmed(false);
    void request(prices);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || reference !== null) return;
    const fields = new FormData(event.currentTarget);
    const values = CassiPcmsoPrices.safeParse({
      consultationCents: cents(fields.get("consultationCents")),
      assessmentCents: cents(fields.get("assessmentCents")),
    });
    if (!values.success || !fields.has("confirmed")) {
      setError(
        "Informe dois valores positivos sem separador de milhar, com até duas casas decimais, e confirme a conferência."
      );
      return;
    }
    refresh(values.data);
  }

  return (
    <div className="space-y-4 text-sm text-slate-200">
      <p>PCMSO BB · 01/05/2026 a 30/04/2027</p>
      {busy && <p role="status">Conferindo preços da CASSI…</p>}
      {error && (
        <p role="alert" className="text-amber-300">
          {error}
        </p>
      )}
      {reference !== undefined && (
        <form onSubmit={save} autoComplete="off" className="space-y-3">
          {procedures.map(({ code, key, title, scope }) => (
            <div key={code} className="rounded-2xl border border-slate-800 bg-slate-950 p-4">
              <div className="flex flex-wrap justify-between gap-3">
                <span className="font-mono text-amber-300">{code}</span>
                {reference && (
                  <strong className="text-lg text-emerald-300">
                    {money.format(reference[key] / 100)}
                  </strong>
                )}
              </div>
              {reference ? (
                <p className="font-bold">{title}</p>
              ) : (
                <label className="my-2 block font-bold">
                  {title} (R$)
                  <Input
                    name={key}
                    onChange={() => setConfirmed(false)}
                    inputMode="decimal"
                    required
                    maxLength={10}
                    className="mt-1 bg-white text-slate-900"
                  />
                </label>
              )}
              <p className="mt-1 text-xs text-slate-300">{scope}</p>
            </div>
          ))}
          {reference ? (
            <p role="status">
              Referência cadastrada em{" "}
              {new Date(reference.createdAt).toLocaleString("pt-BR", {
                timeZone: "America/Sao_Paulo",
              })}{" "}
              (Brasília) · versão {reference.version}.
            </p>
          ) : (
            <>
              <p>
                Cadastro único, sem substituição por esta tela. Os preços servem para consulta e não
                criam cobranças.
              </p>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="confirmed"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  required
                />{" "}
                Conferi os dois valores no contrato da CASSI
              </label>
              <Button type="submit" className="bg-emerald-700 text-white hover:bg-emerald-800">
                Salvar preços da CASSI
              </Button>
            </>
          )}
        </form>
      )}
      {!busy && (
        <Button type="button" variant="ghost" onClick={() => refresh()}>
          Consultar preços novamente
        </Button>
      )}
    </div>
  );
}
