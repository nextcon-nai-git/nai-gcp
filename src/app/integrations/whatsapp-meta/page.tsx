"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PilotConfig } from "@/lib/integrations/meta-pilot";

type FeedEvent = {
  key: string;
  kind: "incoming" | "outgoing" | "status";
  at: number;
  text: string;
  state: string;
  id: string;
};
type Snapshot = {
  config: PilotConfig | null;
  canConfigure: boolean;
  events: FeedEvent[];
  canReply: boolean;
};
const endpoint = "/api/integrations/whatsapp-meta";
const labels: Record<string, string> = {
  pending: "Em processamento",
  accepted: "Aceita pela Meta",
  rejected: "Recusada pela Meta",
  unknown: "Sem confirmação",
  sent: "Enviada",
  delivered: "Entregue",
  read: "Lida",
  failed: "Falha na entrega",
};

function Pilot({ user }: { user: User }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [phone, setPhone] = useState("");
  const [recipient, setRecipient] = useState("");
  const [message, setMessage] = useState("");
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [callback, setCallback] = useState("");
  const locked = useRef(false);
  const retry = useRef<{ payload: string; id: string } | null>(null);
  const lifecycle = useRef<AbortController | null>(null);

  const api = useCallback(
    async <T,>(signal: AbortSignal, body?: unknown): Promise<T> => {
      const token = await user.getIdToken();
      const r = await fetch(endpoint, {
        signal,
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
      const result = await r.json();
      if (!r.ok) {
        if (r.status === 422) retry.current = null;
        if ((r.status === 401 || r.status === 403) && !signal.aborted) {
          setData(null);
          setPhone("");
          setRecipient("");
          setMessage("");
          setInfo("");
        }
        throw Error(result.error || "A central está indisponível.");
      }
      return result as T;
    },
    [user]
  );
  const read = useCallback(
    async (signal: AbortSignal) => {
      const value = await api<Snapshot>(signal);
      if (signal.aborted) return;
      setCallback(window.location.origin + endpoint + "/webhook");
      setData(value);
      setPhone(value.config?.phoneNumberId ?? "");
      setRecipient(value.config?.recipient ?? "");
    },
    [api]
  );
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    read(controller.signal).catch((e) => {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Falha ao carregar.");
    });
    return () => controller.abort();
  }, [read]);
  async function run(body?: Record<string, unknown>) {
    const signal = lifecycle.current?.signal;
    if (!signal || signal.aborted || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setInfo("");
    try {
      if (body) {
        const value = await api<{ message: string }>(signal, body);
        if (signal.aborted) return;
        setInfo(value.message);
        if (body.action === "send" || body.action === "configure") {
          retry.current = null;
          setMessage("");
        }
      }
      await read(signal);
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : "Operação sem confirmação.");
    } finally {
      locked.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  function send(text: string | null) {
    if (!data?.config) return;
    const payload = JSON.stringify([data.config.revision, text]);
    if (retry.current?.payload !== payload) retry.current = { payload, id: crypto.randomUUID() };
    void run({
      action: "send",
      body: text,
      revision: data.config.revision,
      requestId: retry.current.id,
    });
  }
  const config = data?.config;
  const savedForm = !!config && config.phoneNumberId === phone && config.recipient === recipient;
  const replyOpen = data?.canReply === true;
  const revision = config?.revision;
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    let reading = false;
    const timer = window.setInterval(async () => {
      if (document.hidden || reading || locked.current) return;
      reading = true;
      try {
        const value = await api<Snapshot>(controller.signal);
        if (!controller.signal.aborted && !locked.current && value.config?.revision === revision)
          setData(value);
      } catch (error) {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : "Falha ao atualizar a conversa.");
      } finally {
        reading = false;
      }
    }, 30000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [api, revision]);
  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="rounded-md border p-3 text-destructive">
          {error}
        </p>
      )}
      {info && (
        <p role="status" className="rounded-md border p-3">
          {info}
        </p>
      )}
      {!data && !error && <p role="status">Consultando o piloto…</p>}
      {!data && error && (
        <Button variant="outline" onClick={() => run()} disabled={busy}>
          Tentar novamente
        </Button>
      )}
      {data && (
        <>
          <section className="space-y-3 rounded-xl border p-5">
            <h2 className="text-lg font-semibold">Número de teste</h2>
            <p role="status">
              {config ? "Piloto cadastrado" : "Aguardando o cadastro do número de teste."}
            </p>
            {data.canConfigure ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run({
                    action: "configure",
                    revision: config?.revision ?? null,
                    phoneNumberId: phone,
                    recipient,
                  });
                }}
              >
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1 text-sm">
                    ID do telefone remetente na Meta
                    <Input
                      required
                      inputMode="numeric"
                      pattern="[1-9][0-9]{4,23}"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.trim())}
                    />
                  </label>
                  <label className="space-y-1 text-sm">
                    WhatsApp do destinatário de teste, com DDI e DDD
                    <Input
                      required
                      inputMode="tel"
                      pattern="[1-9][0-9]{7,14}"
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value.replace(/[+()\s-]/g, ""))}
                    />
                  </label>
                </div>
                <Button disabled={busy || savedForm}>Salvar números de teste</Button>
              </form>
            ) : (
              config && <p>Destinatário de teste: +{config.recipient}</p>
            )}
            {config && (
              <Button
                variant="outline"
                disabled={busy || !savedForm}
                onClick={() => run({ action: "check", revision: config.revision })}
              >
                Verificar conexão com a Meta
              </Button>
            )}
            {data.canConfigure && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  Como conectar o número na Meta
                </summary>
                <ol className="ml-5 mt-3 list-decimal space-y-2">
                  <li>
                    Em Meta for Developers, abra o aplicativo da NEXTCON e a configuração da API de
                    WhatsApp. Selecione o telefone de teste, copie o ID do telefone e adicione o
                    celular que participará do teste como destinatário autorizado.
                  </li>
                  <li>
                    No Secret Manager do projeto NAI, configure o segredo{" "}
                    <code>nai-whatsapp-meta-pilot</code> em JSON com os campos{" "}
                    <code>accessToken</code>, <code>appSecret</code> e <code>verifyToken</code>. O
                    token de acesso é o da Cloud API, o segredo do app é fornecido pela Meta e o
                    token de verificação é definido pela equipe. A identidade do backend precisa de
                    leitura nesse segredo.
                  </li>
                  <li>
                    Em Webhooks no painel da Meta, use o mesmo token de verificação e cadastre esta
                    URL: <code className="break-all">{callback}</code>. Assine o campo{" "}
                    <code>messages</code> na conta WhatsApp Business e vincule o app à conta do
                    número de teste.
                  </li>
                </ol>
              </details>
            )}
          </section>
          <section className="space-y-3 rounded-xl border p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Conversa de teste</h2>
              <Button variant="outline" disabled={busy} onClick={() => run()}>
                Atualizar conversa
              </Button>
            </div>
            {config && (
              <p className="text-sm">
                Destinatário do piloto: <strong>+{config.recipient}</strong>
              </p>
            )}
            {data.events.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma mensagem registrada neste piloto.
              </p>
            ) : (
              <ul className="max-h-96 divide-y overflow-y-auto" aria-label="Eventos da conversa">
                {data.events.map((e) => (
                  <li key={e.key} className="space-y-1 py-3">
                    <div className="flex flex-wrap justify-between gap-2 text-sm">
                      <strong>
                        {e.kind === "incoming"
                          ? "Recebida"
                          : e.kind === "outgoing"
                            ? "Saída"
                            : "Status da Meta"}
                      </strong>
                      <time dateTime={new Date(e.at).toISOString()}>
                        {new Date(e.at).toLocaleString("pt-BR")}
                      </time>
                    </div>
                    <p className="whitespace-pre-wrap break-words">
                      {e.kind === "status" ? labels[e.text] || e.text : e.text}
                    </p>
                    {e.state && <span className="text-xs">{labels[e.state] || e.state}</span>}
                    {e.kind !== "incoming" && e.id && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        Mensagem …{e.id.slice(-10)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {config && (
              <>
                <Button variant="outline" disabled={busy || !savedForm} onClick={() => send(null)}>
                  Enviar modelo hello_world ao número de teste
                </Button>
                <label className="block space-y-1 text-sm">
                  Resposta de texto
                  <textarea
                    className="block w-full rounded-md border bg-background p-2"
                    maxLength={4096}
                    rows={3}
                    value={message}
                    disabled={!savedForm || !replyOpen || busy}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                {!replyOpen && (
                  <p className="text-sm text-muted-foreground">
                    Para habilitar a resposta, envie uma mensagem de texto do celular de teste ao
                    remetente da Meta.
                  </p>
                )}
                <Button
                  disabled={!savedForm || !replyOpen || !message.trim() || busy}
                  onClick={() => send(message.trim())}
                >
                  Enviar resposta ao número de teste
                </Button>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
export default function MetaPilotPage() {
  const { user, role, tenantId, companyId, isUserLoading } = useUser();
  const internal =
    role === "SUPER_ADMIN" ||
    (["ADMIN", "OPERATIONS"].includes(role || "") &&
      !tenantId &&
      (!companyId || companyId === "nextcon"));
  return (
    <main className="mx-auto max-w-5xl space-y-5 pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold">WhatsApp do NAI</h1>
        {user && internal && (
          <Button asChild variant="outline">
            <Link href="/integrations/whatsapp-meta/contatos">Cadastro de contatos</Link>
          </Button>
        )}
      </header>
      {isUserLoading ? (
        <p>Verificando acesso…</p>
      ) : user && internal ? (
        <Pilot key={JSON.stringify([user.uid, role, tenantId, companyId])} user={user} />
      ) : (
        <p>Acesso restrito à equipe interna autorizada.</p>
      )}
    </main>
  );
}
