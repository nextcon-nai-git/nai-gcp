import { expect, it, vi } from "vitest";
import { find, by, click, change, render } from "./modules-dom";
import Health from "../app/medical/health-management/page";
import { NewAttendanceModal } from "../app/medical/health-management/components/modals/new-attendance-modal";
const m = vi.hoisted(() => ({
  user: { uid: "u" },
  role: "NURSE",
  activeClientId: "c",
  authorizedCompanies: ["c"],
  servedCompanies: ["c"],
  db: {},
  toast: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../firebase", () => ({
  useUser: () => m,
  useFirestore: () => m.db,
  useMemoFirebase: (f) => f(),
  useCollection: () => ({ data: [], isLoading: false }),
}));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => m }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => m }));
vi.mock("../hooks/use-company-directory", () => ({
  useCompanyDirectory: () => ({ data: [{ id: "c", name: "Unidade" }], isLoading: false }),
}));
vi.mock("firebase/firestore", () => ({
  collection: () => ({}),
  query: () => ({}),
  addDoc: m.write,
  orderBy: vi.fn(),
  limit: vi.fn(),
  where: vi.fn(),
  serverTimestamp: vi.fn(),
}));
it("altera a competência da equipe e descarta a conduta de um atendimento não salvo", async () => {
  await render(<Health />);
  const period = find('[aria-label="Período"]');
  await change(period, "2026-01");
  expect(period.value).toBe("2026-01");
  await render(<NewAttendanceModal />);
  await click("Novo Atendimento");
  const emergency = by("Emergência");
  expect(emergency.classList.contains("bg-primary")).toBe(false);
  await click(emergency);
  expect(emergency.classList.contains("bg-primary")).toBe(true);
  await click("Close");
  expect(find("[role=dialog]")).toBeNull();
  expect(m.write).not.toHaveBeenCalled();
});
