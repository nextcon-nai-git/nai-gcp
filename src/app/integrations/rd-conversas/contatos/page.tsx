"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { User } from "firebase/auth";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SavedContact } from "@/lib/integrations/rd-saved-contacts";

const pageSize = 50;
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function Directory({ user }: { user: User }) {
  const [contacts, setContacts] = useState<SavedContact[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError("");
      try {
        const token = await user.getIdToken();
        const res = await fetch("/api/integrations/rd-conversas?resource=savedContacts", {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
          signal: controller.signal,
        });
        const body = await res.json();
        if (!res.ok) throw Error(body.error || "Falha ao carregar os contatos.");
        if (!controller.signal.aborted) setContacts(body.data);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Falha na consulta.");
      }
    }
    void load();
    return () => controller.abort();
  }, [user, attempt]);

  const filtered = useMemo(() => {
    const query = fold(search.trim());
    const phone = /^[+\d\s().-]+$/.test(query) ? query.replace(/\D/g, "") : "";
    return (contacts || []).filter(
      (c) =>
        (!pending || !c.whatsapp) &&
        (fold([c.name, c.phone, c.tags, c.email].join(" ")).includes(query) ||
          (phone && c.phone.replace(/\D/g, "").includes(phone)))
    );
  }, [contacts, search, pending]);
  if (error)
    return (
      <div role="alert">
        {error}{" "}
        <Button variant="outline" onClick={() => setAttempt(attempt + 1)}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!contacts) return <p role="status">Carregando os contatos salvos…</p>;
  const withLink = contacts.filter((c) => c.whatsapp).length;
  const pages = Math.ceil(filtered.length / pageSize);
  return (
    <>
      <p role="status">
        {contacts.length.toLocaleString("pt-BR")} contatos · {withLink.toLocaleString("pt-BR")} com
        botão de WhatsApp · {(contacts.length - withLink).toLocaleString("pt-BR")} para conferir
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <Input
          className="max-w-xl"
          aria-label="Buscar contatos"
          placeholder="Buscar por nome, telefone, e-mail ou etiqueta"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
        />
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={pending}
            onChange={(e) => {
              setPending(e.target.checked);
              setPage(0);
            }}
          />
          Somente telefones a conferir
        </label>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted">
            <tr>
              {["Contato", "Telefone", "Etiquetas", "WhatsApp"].map((label) => (
                <th key={label} scope="col" className="p-3">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(page * pageSize, (page + 1) * pageSize).map((c) => (
              <tr key={c.row} className="border-t">
                <td className="p-3">
                  <div className="font-medium">{c.name || "Sem nome"}</div>
                  {c.email && <div className="text-muted-foreground">{c.email}</div>}
                </td>
                <td className="p-3">{c.phone || "Sem telefone"}</td>
                <td className="p-3">{c.tags || "—"}</td>
                <td className="p-3">
                  {c.whatsapp ? (
                    <Button asChild size="sm" variant="outline">
                      <a
                        href={c.whatsapp}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Abrir WhatsApp de ${c.name || c.phone}`}
                      >
                        Abrir WhatsApp
                      </a>
                    </Button>
                  ) : (
                    "Conferir telefone"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filtered.length ? (
        <p>Nenhum contato encontrado.</p>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>
          <span>
            {filtered.length.toLocaleString("pt-BR")} resultados · Página {page + 1} de {pages}
          </span>
          <Button variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
    </>
  );
}

export default function SavedContactsPage() {
  const { user, role, companyId, tenantId, isUserLoading } = useUser();
  const internal =
    role === "SUPER_ADMIN" ||
    (["ADMIN", "OPERATIONS"].includes(role || "") &&
      !tenantId &&
      (!companyId || companyId === "nextcon"));
  return (
    <main className="mx-auto max-w-7xl space-y-5 pb-12">
      <div className="flex flex-wrap gap-4">
        <Link className="text-sm underline" href="/integrations/whatsapp-meta">
          WhatsApp do NAI
        </Link>
        <Link className="text-sm underline" href="/integrations/rd-conversas">
          RD Conversas · Tallos
        </Link>
      </div>
      <h1 className="text-3xl font-semibold">Contatos salvos no NAI</h1>
      {isUserLoading ? (
        <p>Verificando acesso…</p>
      ) : user && internal ? (
        <Directory key={JSON.stringify([user.uid, role, companyId, tenantId])} user={user} />
      ) : (
        <p>Acesso restrito à equipe interna autorizada.</p>
      )}
    </main>
  );
}
