import { it, expect, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { ui } from "../../tests/ui/harness";
import { FirebaseClientProvider } from "../firebase/client-provider";
import {
  FirebaseProvider,
  useAuth,
  useUser,
  useStorage,
  useFirestore,
  useMemoFirebase,
  useFirebaseApp,
} from "../firebase/provider";
import { initializeFirebase } from "../firebase/init";
import {
  initiateAnonymousSignIn,
  initiateEmailSignIn,
  initiateEmailSignUp,
} from "../firebase/non-blocking-login";
import * as login from "firebase/auth";
const f = vi.hoisted(() => ({
  app: { name: "test" },
  apps: [],
  cleanup: vi.fn(),
  started: vi.fn(),
  storage: vi.fn(() => ({ id: "files" })),
}));
vi.mock("../firebase/user-session", () => ({
  subscribeToUserSession: (a, db, update) => {
    f.update = update;
    return f.cleanup;
  },
}));
vi.mock("../firebase/config", () => ({ firebaseConfig: { storageBucket: "test.invalid" } }));
vi.mock("../firebase/app-check", () => ({ initializeNaiAppCheck: f.started }));
vi.mock("firebase/app", () => ({
  getApps: () => f.apps,
  getApp: () => f.app,
  initializeApp: () => {
    f.apps.push(f.app);
    return f.app;
  },
}));
vi.mock("firebase/storage", () => ({ getStorage: f.storage }));
vi.mock("firebase/auth", () => ({
  getAuth: () => ({ id: "auth" }),
  signInAnonymously: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
}));
vi.mock("firebase/firestore", () => ({ getFirestore: () => ({ id: "db" }) }));
function Info() {
  const { isUserLoading, tenantId, servedCompanies } = useUser();
  const name = useFirebaseApp().name;
  const label = useMemoFirebase(() => name.toUpperCase(), [name]);
  return (
    <div>
      {[
        label,
        useFirestore().id,
        useAuth().id,
        useStorage().id,
        isUserLoading ? "loading" : tenantId,
        ...servedCompanies,
      ].join("/")}
    </div>
  );
}
it("reuses the configured app, publishes the new session and unsubscribes", async () => {
  const view = ui();
  try {
    await view.render(
      <FirebaseClientProvider>
        <Info />
      </FirebaseClientProvider>
    );
    expect(view.container.textContent).toBe("TEST/db/auth/files/loading");
    expect(f.storage).toHaveBeenCalledWith(f.app, "test.invalid");
    await act(() =>
      f.update({
        user: { uid: "joe" },
        isUserLoading: false,
        tenantId: "t",
        servedCompanies: ["a", "b"],
      })
    );
    expect(view.container.textContent).toBe("TEST/db/auth/files/t/a/b");
    expect(f.started).toHaveBeenCalledOnce();
    expect(initializeFirebase().firebaseApp).toBe(f.app);
    expect(f.apps).toHaveLength(1);
  } finally {
    await view.cleanup();
  }
  expect(f.cleanup).toHaveBeenCalledOnce();
});
it("rejects missing context and incomplete services", () => {
  expect(() => renderToString(<Info />)).toThrow(/FirebaseProvider/);
  expect(() =>
    renderToString(
      <FirebaseProvider>
        <Info />
      </FirebaseProvider>
    )
  ).toThrow(/não estão disponíveis/);
});
it("delegates each login action to the selected SDK instance", () => {
  const args = [{ id: "session" }, "sample@example.invalid", "fixture"];
  initiateAnonymousSignIn(args[0]);
  initiateEmailSignIn(...args);
  initiateEmailSignUp(...args);
  expect(login.signInAnonymously).toHaveBeenCalledWith(args[0]);
  expect(login.signInWithEmailAndPassword).toHaveBeenCalledWith(...args);
  expect(login.createUserWithEmailAndPassword).toHaveBeenCalledWith(...args);
});
