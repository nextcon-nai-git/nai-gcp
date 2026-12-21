import { EsocialDaySchema } from "./esocial-events";
import type {
  EsocialCertificateStatus,
  EsocialEventType,
  EsocialGrant,
  EsocialMessageEvent,
  EsocialMessagingCapabilities,
} from "./esocial-messaging";

const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Shared with the server, which rechecks the current grant at reservation time. */
export function esocialGrantIssue(
  grant: EsocialGrant | undefined | null,
  registration: string,
  eventType: EsocialEventType,
  originalType?: EsocialEventType,
  companyId?: string
): string | null {
  const type = eventType === "S3000" ? originalType : eventType;
  if (!type || !["S2210", "S2220", "S2240", "S2221", "S2230"].includes(type))
    return "Confira o tipo do evento de origem antes de continuar.";
  if (
    !grant ||
    grant.active !== true ||
    (companyId !== undefined && grant.companyId !== companyId) ||
    !grant.companyId ||
    grant.verification !== "operator_confirmed" ||
    !trimmed(grant.confirmedBy) ||
    !trimmed(grant.confirmedAt) ||
    trimmed(grant.reference).length < 3
  )
    return "Peça ao administrador para conferir e registrar a procuração deste cliente.";
  if (grant.granteeRegistration !== registration)
    return "O titular do A1 difere do procurador registrado. Confira a procuração deste cliente.";
  if (
    !EsocialDaySchema.safeParse(grant.validFrom).success ||
    !EsocialDaySchema.safeParse(grant.validUntil).success ||
    grant.validUntil < grant.validFrom
  )
    return "Corrija as datas de vigência da procuração deste cliente.";
  // Locale punctuation and ordering can differ between browser and server.
  const { year, month, day } = Object.fromEntries(
    localDay.formatToParts(new Date()).map(({ type, value }) => [type, value])
  );
  const today = [year, month, day].join("-");
  if (grant.validFrom > today)
    return "A vigência da procuração ainda não começou. Confira as datas.";
  if (grant.validUntil < today)
    return "Procuração vencida. Peça ao administrador para conferir a renovação e atualizar a vigência.";
  const profile = type === "S2221" ? "toxicology" : "sst";
  if (!Array.isArray(grant.profiles) || !grant.profiles.includes(profile))
    return profile === "sst"
      ? "Confira o perfil SST na procuração deste cliente."
      : "Confira o perfil toxicológico na procuração deste cliente.";
  return null;
}

export function esocialCertificateReady(
  certificate: EsocialCertificateStatus
): certificate is EsocialCertificateStatus & { id: string; registration: string } {
  const now = Date.now();
  return Boolean(
    certificate.vaultConfigured === true &&
    certificate.configured === true &&
    certificate.localValid === true &&
    (!certificate.validFrom || Date.parse(certificate.validFrom) <= now) &&
    (!certificate.validUntil || Date.parse(certificate.validUntil) > now) &&
    certificate.id &&
    certificate.registration
  );
}

/** Only a local preflight. The server rechecks the A1, grant, identity and approval. */
export function esocialEventBlockers(
  event: Pick<
    EsocialMessageEvent,
    | "companyId"
    | "eventType"
    | "replacesType"
    | "environment"
    | "certificateId"
    | "status"
    | "protocol"
  >,
  capabilities: EsocialMessagingCapabilities
): string[] {
  const { certificate, grant } = capabilities;
  const blockers: string[] = [];
  const query = event.status !== "approved" && !!event.protocol;
  if (!query && event.protocol)
    blockers.push("Este evento já tem protocolo. Confira a situação salva antes de prosseguir.");
  if (!query && event.environment !== "production" && event.environment !== "restricted")
    blockers.push("Ambiente inválido. Atualize a situação do evento.");
  if (!query && capabilities.transmissionEnabled !== true)
    blockers.push("Envios desativados na instalação. A liberação depende da operação.");
  if (!esocialCertificateReady(certificate))
    blockers.push("Confira o certificado A1, sua validade e o armazenamento seguro.");
  else {
    const grantIssue = esocialGrantIssue(
      grant,
      certificate.registration,
      event.eventType,
      event.replacesType,
      event.companyId
    );
    if (grantIssue) blockers.push(grantIssue);
    if (!query && event.status === "uncertain" && event.certificateId !== certificate.id)
      blockers.push(
        "A recuperação exige o A1 original. Confira o resultado no portal oficial antes de prosseguir."
      );
  }
  // Reading an existing protocol is possible even when new transmissions are off.
  if (!query && event.environment === "production") {
    if (!capabilities.productionEligibleTypes.includes(event.eventType))
      blockers.push("Falta recibo em produção restrita para este cliente, tipo de evento e A1.");
    else if (!capabilities.productionEnabled)
      blockers.push("Peça ao administrador a liberação da produção para este cliente e A1.");
  }
  return blockers;
}
