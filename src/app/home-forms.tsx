"use client";

import { useRouter } from "next/navigation";
import { useActionState, useCallback, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { authClient } from "./auth-client";
import { loadLatestOfpAction, savePilotIdAction, type SavePilotIdState } from "./home-actions";
import { createLoadOfpController, type LoadControlSnapshot } from "./load-control";

const initialSaveState: SavePilotIdState = { status: "idle", message: "" };

export function SignInForm() {
  const [status, setStatus] = useState<"idle" | "pending" | "sent" | "error">("idle");

  async function submit(formData: FormData) {
    const email = formData.get("email");
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setStatus("error");
      return;
    }
    setStatus("pending");
    try {
      const result = await authClient.signIn.magicLink({ email: email.trim(), callbackURL: "/" });
      setStatus(result.error ? "error" : "sent");
    } catch {
      setStatus("error");
    }
  }

  return (
    <form action={submit} className="mt-10 w-full max-w-lg space-y-4 rounded-xl border border-line bg-panel p-6">
      <h2 className="text-xl font-semibold">Sign in with a magic link</h2>
      <label htmlFor="sign-in-email" className="block text-sm font-medium text-soft">Email address</label>
      <input id="sign-in-email" name="email" type="email" autoComplete="email" required
        aria-invalid={status === "error"} aria-describedby={status === "error" ? "sign-in-error" : undefined}
        className="min-h-11 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-ink" />
      <button type="submit" disabled={status === "pending"}
        className="button-primary min-h-11 rounded-md px-4 py-2 font-semibold disabled:opacity-50">
        {status === "pending" ? "Sending…" : "Email me a sign-in link"}
      </button>
      {status === "sent" && <p role="status" className="text-sm text-soft">If your address is eligible, check your inbox for a sign-in link.</p>}
      {status === "error" && <p id="sign-in-error" role="alert" className="text-sm text-danger">We could not send a link. Check the address and try again.</p>}
    </form>
  );
}

export function PilotIdForm({ pilotId }: { pilotId: string | null }) {
  const [editing, setEditing] = useState(false);
  const restoreChangeFocus = useRef(false);
  const editorRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (previous: SavePilotIdState, formData: FormData) => {
    const result = await savePilotIdAction(previous, formData);
    if (result.status === "saved") {
      restoreChangeFocus.current = document.activeElement === document.body ||
        !!editorRef.current?.contains(document.activeElement);
      setEditing(false);
    }
    return result;
  }, initialSaveState);
  const focusEditor = useCallback((element: HTMLInputElement | null) => {
    if (element && editing) element.focus();
  }, [editing]);
  const focusChange = useCallback((element: HTMLButtonElement | null) => {
    if (element && restoreChangeFocus.current) {
      element.focus();
      restoreChangeFocus.current = false;
    }
  }, []);
  return (
    <section className="pilot-id-panel" aria-label="SimBrief Pilot ID">
      {pilotId !== null && !editing ? (
        <div className="pilot-id-summary">
          <p className="pilot-id-summary-text">Pilot ID <strong>{pilotId}</strong></p>
          <button type="button" className="button-secondary" ref={focusChange} onClick={() => setEditing(true)}>Change</button>
        </div>
      ) : (
        <form ref={editorRef} action={action} className="space-y-4">
          <h2 className="text-xl font-semibold">{pilotId === null ? "Set up your SimBrief Pilot ID" : "SimBrief Pilot ID"}</h2>
          <p className="text-sm text-copy">Enter 1–16 digits. Saving does not contact SimBrief.</p>
          <label htmlFor="pilot-id" className="block text-sm font-medium text-soft">Pilot ID</label>
          <input ref={focusEditor} id="pilot-id" name="pilotId" type="text" inputMode="numeric" pattern="[0-9]{1,16}"
            minLength={1} maxLength={16} required defaultValue={pilotId ?? ""} autoComplete="off"
            aria-invalid={state.status === "error"} aria-describedby={state.status === "error" ? "pilot-id-error" : undefined}
            className="min-h-11 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-ink" />
          <button type="submit" disabled={pending} className="button-primary">
            {pending ? "Saving…" : "Save Pilot ID"}
          </button>
        </form>
      )}
      {state.status !== "idle" && <p id={state.status === "error" ? "pilot-id-error" : undefined} role={state.status === "error" ? "alert" : "status"}
        className={state.status === "error" ? "text-sm text-danger" : "text-sm text-success"}>{state.message}</p>}
    </section>
  );
}

export function LoadOfpControl({ ready }: { ready: boolean }) {
  const router = useRouter();
  const [transitionPending, startTransition] = useTransition();
  const [controller] = useState(() => createLoadOfpController(
    loadLatestOfpAction,
    (trackerId) => router.push(`/trackers/${encodeURIComponent(trackerId)}`),
    () => crypto.randomUUID(),
  ));
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);

  function submit(retry: boolean) {
    if (transitionPending || snapshot.pending || !ready) return;
    startTransition(async () => { await controller.submit(retry); });
  }

  return <LoadOfpControlView ready={ready} pending={transitionPending || snapshot.pending}
    result={snapshot.result} onLoad={() => submit(false)} onRetry={() => submit(true)} />;
}

export function LoadOfpControlView({ ready, pending, result, onLoad, onRetry }: {
  ready: boolean;
  pending: boolean;
  result: LoadControlSnapshot["result"];
  onLoad: () => void;
  onRetry: () => void;
}) {
  return (
    <section className="home-load-panel space-y-3" aria-label="Load latest OFP">
      <h2 className="text-xl font-semibold">Load latest OFP</h2>
      {!ready && <p className="text-sm text-copy">Save your SimBrief Pilot ID to enable loading.</p>}
      <button type="button" disabled={!ready || pending} onClick={onLoad}
        className="button-primary min-h-11 rounded-md px-4 py-2 font-semibold disabled:opacity-50">
        {pending ? "Loading…" : "Load latest OFP"}
      </button>
      {result !== null && (
        <div role={result.status === "failed" || result.status === "signInRequired" || result.status === "invalidAction" ? "alert" : "status"}
          className="text-sm text-soft">
          <p>{result.message}</p>
          {(result.status === "failed" || result.status === "inProgress" || result.status === "wait") && (
            <button type="button" disabled={pending} onClick={onRetry}
              className="button-secondary mt-3 min-h-11 rounded-md border border-line-strong px-3 py-2 font-medium disabled:opacity-50">Retry this load</button>
          )}
        </div>
      )}
    </section>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const [status, setStatus] = useState<"idle" | "pending" | "error">("idle");

  async function signOut() {
    setStatus("pending");
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setStatus("error");
        return;
      }
      router.refresh();
    } catch {
      setStatus("error");
    }
  }

  return (
    <div className="mt-8">
      <button type="button" onClick={signOut} disabled={status === "pending"}
        className="button-secondary min-h-11 rounded-md border border-line-strong px-4 py-2 text-sm font-medium hover:bg-surface disabled:opacity-50">
        {status === "pending" ? "Signing out…" : "Sign out"}
      </button>
      {status === "error" && <p role="alert" className="mt-2 text-sm text-danger">Sign-out failed. Try again.</p>}
    </div>
  );
}
