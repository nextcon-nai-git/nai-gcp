import "server-only";
import { auth, secretmanager } from "googleapis/build/src/apis/secretmanager";

export function mailboxVault(project: string) {
  const parent = "projects/" + project + "/secrets/nai-operacional-gmail-readonly";
  const credentials = new auth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const api = secretmanager({ version: "v1", auth: credentials }).projects.secrets;
  return {
    async save(refresh: string) {
      await api.addVersion(
        { parent, requestBody: { payload: { data: Buffer.from(refresh).toString("base64") } } },
        { timeout: 10000, retry: false }
      );
    },
    async load() {
      const response = await api.versions.access(
        { name: parent + "/versions/latest" },
        { timeout: 10000 }
      );
      const data = response.data.payload?.data;
      if (!data) throw new Error("missing");
      return Buffer.from(data, "base64").toString("utf8");
    },
  };
}
