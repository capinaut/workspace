import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { SessionOptions } from "@capinaut/contracts";
import { useConnection } from "../connection.tsx";
import { describeError, harnessLine } from "../format.ts";
import { Kbd } from "./Kbd.tsx";

/** What a dialog that starts a session has read of the Host's Methods, Mandates, evidence and harness. */
export type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly options: SessionOptions }
  | { readonly kind: "failed"; readonly message: string };

/** Reads what a session on a Dossier can be started with, and again when `reload` is called. */
export const useSessionOptions = (dossierId: string) => {
  const connection = useConnection();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let current = true;
    void connection.sessionOptions(dossierId).then((result) => {
      if (!current) return;
      setLoaded(result.ok ? { kind: "loaded", options: result.value } : { kind: "failed", message: describeError(result.error) });
    });
    return () => {
      current = false;
    };
  }, [connection, dossierId, asked]);
  return { loaded, reload: () => setAsked((n) => n + 1) };
};

/** The frame of a dialog that starts a session, or signs. Esc and a click beside it close it. */
export function SessionDialog(props: {
  title: string;
  onClose: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  /** What the session may do, or what signing does, beside the button. */
  footnote: string;
  button: ReactNode;
  onStart: () => void;
  canStart: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialog.current?.focus();
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[10vh]" onMouseDown={props.onClose}>
      <div
        role="dialog"
        aria-label={props.title}
        tabIndex={-1}
        ref={dialog}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-[10px] border border-line bg-panel shadow-2xl outline-none"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return props.onKeyDown(event);
          // Not also for what's open behind it.
          event.stopPropagation();
          props.onClose();
        }}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">{props.title}</h2>
          <Kbd>Esc</Kbd>
        </div>
        <div className="min-h-0 space-y-4 overflow-auto px-5 py-4">{props.children}</div>
        <div className="flex shrink-0 items-center gap-4 border-t border-line px-5 py-3">
          <p className="flex-1 text-[12px] text-muted">{props.footnote}</p>
          <button
            type="button"
            onClick={props.onStart}
            disabled={!props.canStart}
            className="flex h-8 shrink-0 items-center gap-2 rounded bg-fg px-3 font-medium text-bg disabled:opacity-40"
          >
            {props.button}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] uppercase tracking-wide text-muted">{label}</div>
      {children}
    </div>
  );
}

export function CompanyField({ name }: { name: string }) {
  return (
    <Field label="Company">
      <div className="flex h-9 items-center justify-between rounded border border-line bg-bg px-3">
        <span className="truncate">{name}</span>
        <span className="rounded-full border border-line px-2 text-[11.5px] text-muted">from Dossier</span>
      </div>
    </Field>
  );
}

/** The harness and the Host the session runs on. */
export function RunsOnFields({ options }: { options: SessionOptions | undefined }) {
  const harness = options ? harnessLine(options.harness, options.hostName) : undefined;
  const slots = options?.slots;
  return (
    <>
      <Field label="Harness">
        <div className="flex h-9 items-center rounded border border-line bg-bg px-3">
          <span>Claude Code</span>
          {harness !== undefined && <span className={harness.ready ? "text-muted" : "text-to-check"}>&nbsp;· {harness.text}</span>}
        </div>
      </Field>
      <Field label="Runs on">
        <div className="flex h-9 items-center rounded border border-line bg-bg px-3">
          <span className="font-semibold">{options?.hostName ?? "…"}</span>
          {slots !== undefined && (
            <span className="text-muted">
              &nbsp;· This device · Host · {slots.used} of {slots.cap} slots in use
              {slots.used >= slots.cap ? " · would wait in queue" : ""}
            </span>
          )}
        </div>
      </Field>
    </>
  );
}
