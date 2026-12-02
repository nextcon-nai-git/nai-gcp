// @vitest-environment node
import { expect, it } from "vitest";
import { GenkitError } from "genkit";
import { aiFailureCode, aiFailureMessage, aiFailureReason } from "./ai-failure";
import { ProviderFailureReasonSchema } from "./ai-diagnostic";
it.each([
  [403, "AUTHORIZATION"],
  [404, "MODEL"],
  [429, "QUOTA"],
  [400, "FORMAT"],
])("classifies status %s without exposing payload", (status, code) => {
  const error = { status, message: "private-token patient data" };
  expect(aiFailureCode(error)).toBe(code);
  expect(aiFailureMessage(aiFailureCode(error))).not.toContain("private-token");
});

it.each(ProviderFailureReasonSchema.options)(
  "extracts only the structured Google ErrorInfo reason %s",
  (reason) => {
    const error = new GenkitError({
      status: "PERMISSION_DENIED",
      message: "synthetic-private-provider-message",
      detail: {
        error: {
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              reason,
              metadata: {
                resource: "projects/synthetic-private-project",
                credential: "synthetic-secret",
              },
            },
          ],
        },
      },
    });
    expect(aiFailureReason(error)).toBe(reason);
    expect(aiFailureReason({ cause: error })).toBe(reason);
    expect(aiFailureReason({ response: { data: error.detail } })).toBe(reason);
  }
);

it.each([
  { message: "SERVICE_DISABLED synthetic-private" },
  { reason: "API_KEY_INVALID" },
  { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "PRIVATE_UNKNOWN_REASON" },
  { "@type": "type.googleapis.com/google.rpc.LocalizedMessage", reason: "SERVICE_DISABLED" },
])("does not infer a reason from free text, unknown codes or other error shapes", (error) => {
  expect(aiFailureReason(error)).toBeNull();
});

it("bounds cyclic error chains without exposing their contents", () => {
  const error: { cause?: unknown; detail: string } = { detail: "synthetic-private" };
  error.cause = error;
  expect(aiFailureReason(error)).toBeNull();
});
