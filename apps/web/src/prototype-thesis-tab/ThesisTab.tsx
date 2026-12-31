/**
 * PROTOTYPE (throwaway, never merged): the Thesis tab, for capinaut/workspace#124.
 * Three variants on the real Dossier's Thesis tab, switchable with ?variant=A|B|C, ← → or the black bar.
 * A · Form, B · Document, C · Review desk.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { navigate, usePathname, useSearch } from "../router.ts";
import { CompareDialog, contextOf, DraftDialog, EmptyTab, PrototypeBar, SignDialog, ThesisContext } from "./shared.tsx";
import { currentIndex, jump, shownOf, slotsOf, useStore, type Use } from "./state.ts";
import { VariantA, VariantB, VariantC } from "./variants.tsx";

export function ThesisTab({ dossierId }: { dossierId: string }) {
  const store = useStore();
  const slots = slotsOf(store, dossierId);
  const slot = slots[Math.min(currentIndex(store, dossierId), slots.length - 1)];
  const pathname = usePathname();
  const params = new URLSearchParams(useSearch());
  const variant = params.get("variant") ?? "A";
  // ?jump=5 opens a situation straight from a link, once.
  const start = params.get("jump");
  useEffect(() => { if (start !== null) { jump(dossierId, Number(start)); params.delete("jump"); navigate(`${pathname}?${params}`, { replace: true }); } }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  const signedDesk = variant === "C" && slot !== undefined && shownOf(slot)?.mode === "signed" ? params.get("view") === "desk" : undefined;
  const setSignedDesk = (desk: boolean) => navigate(`${pathname}?variant=C&view=${desk ? "desk" : "page"}`, { replace: true });
  const setVariant = (v: string) => navigate(`${pathname}?variant=${v}`, { replace: true });
  const [open, setOpen] = useState<Use | undefined>();
  const [dialog, setDialog] = useState<"sign" | "draft" | "compare" | undefined>();
  const close = useCallback(() => setDialog(undefined), []);
  const askSign = useCallback(() => setDialog("sign"), []);
  const askDraft = useCallback(() => setDialog("draft"), []);
  const askCompare = useCallback(() => setDialog("compare"), []);
  useEffect(() => setOpen(undefined), [slot?.mandate, slot?.viewing, variant]);
  const base = useMemo(() => slot && contextOf(dossierId, slot), [dossierId, slot]);
  const Variant = variant === "B" ? VariantB : variant === "C" ? VariantC : VariantA;
  return (
    <>
      {slot && base ? (
        <ThesisContext value={{ ...base, open, setOpen, askSign, askDraft, askCompare }}>
          <Variant key={`${slot.mandate}/${variant}`} />
          {dialog === "sign" && <SignDialog onClose={close} />}
          {dialog === "compare" && <CompareDialog onClose={close} />}
        </ThesisContext>
      ) : (
        <div className="h-full overflow-auto px-6"><EmptyTab dossier={dossierId} slot={slot} onDraft={askDraft} /></div>
      )}
      {dialog === "draft" && <DraftDialog dossier={dossierId} slot={slot} onClose={close} />}
      <PrototypeBar dossier={dossierId} variant={variant} setVariant={setVariant} signedDesk={signedDesk} setSignedDesk={setSignedDesk} />
    </>
  );
}
