import { OperationalStatusPanel } from "@/components/operations/operational-status-panel";
import { GmailOperacional } from "@/components/operations/gmail-operacional";

export const dynamic = "force-dynamic";

export default function OperationsPage() {
  return (
    <>
      <OperationalStatusPanel />
      {process.env.NAI_OP_GMAIL_ORIGIN && <GmailOperacional />}
    </>
  );
}
