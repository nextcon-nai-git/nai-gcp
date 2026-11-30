import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteDoc, deleteField, doc, setDoc, updateDoc, writeBatch } from "firebase/firestore";

let env: RulesTestEnvironment;
const companyId = "access-evidence-company";
const path = `companies/${companyId}/employees`;
const evidence = {
  fitnessStatus: "INAPTO",
  nextAsoDate: "2020-01-01",
  requiredNrs: ["NR-10"],
  completedNrs: {},
  trainings: [],
};
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-nai-security",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
  });
});
afterAll(async () => {
  await env?.cleanup();
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore(),
      batch = writeBatch(db);
    batch.set(doc(db, "users/client"), { role: "CLIENT_ADMIN", companyId });
    batch.set(doc(db, "users/internal"), { role: "ADMIN", tenantId: null });
    batch.set(doc(db, "users/super"), { role: "SUPER_ADMIN" });
    batch.set(doc(db, `companies/${companyId}`), { name: "Empresa sintética" });
    batch.set(doc(db, `${path}/worker`), {
      name: "Pessoa sintética",
      companyId,
      cpf: "52998224725",
      badgeCode: "reviewed-badge",
      status: "active",
      ...evidence,
    });
    await batch.commit();
  });
});
describe.each(["client", "internal", "super"])("server-managed access evidence: %s", (uid) => {
  it.each(Object.keys(evidence))(
    "rejects creating, replacing or removing %s from a client",
    async (field) => {
      const db = env.authenticatedContext(uid).firestore();
      await assertFails(
        setDoc(doc(db, `${path}/forged`), {
          name: "Pessoa sintética",
          companyId,
          [field]: "forged",
        })
      );
      await assertFails(updateDoc(doc(db, `${path}/worker`), { [field]: "forged" }));
      await assertFails(updateDoc(doc(db, `${path}/worker`), { [field]: deleteField() }));
    }
  );
  it("preserves ordinary employee administration and unchanged server evidence", async () => {
    const db = env.authenticatedContext(uid).firestore();
    await assertSucceeds(
      updateDoc(doc(db, `${path}/worker`), { name: "Nome conferido", department: "Produção" })
    );
    await assertSucceeds(
      setDoc(doc(db, `${path}/new`), { name: "Novo vínculo", companyId, status: "active" })
    );
    await assertSucceeds(
      updateDoc(doc(db, `${path}/new`), { cpf: "52998224725", badgeCode: "new-badge" })
    );
    await assertSucceeds(deleteDoc(doc(db, `${path}/new`)));
  });
  it.each(["cpf", "badgeCode", "companyId"])(
    "does not reassign reviewed evidence by changing %s",
    async (field) => {
      const db = env.authenticatedContext(uid).firestore();
      await assertFails(updateDoc(doc(db, `${path}/worker`), { [field]: "another-subject" }));
      await assertFails(updateDoc(doc(db, `${path}/worker`), { [field]: deleteField() }));
    }
  );
});
