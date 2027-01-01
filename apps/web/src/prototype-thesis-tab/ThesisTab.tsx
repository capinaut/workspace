/**
 * PROTOTYPE (throwaway, never merged): the Thesis tab, for capinaut/workspace#124.
 * Three variants on the real Dossier's Thesis tab, switchable with ?variant=A|B|C, ← → or the black bar.
 * A · Form, B · Document, C · Review desk.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { DecisionLayer } from "../prototype-decision/Layer.tsx";
import { CompareDialog, contextOf, DraftDialog, EmptyTab, SignDialog, ThesisContext } from "./shared.tsx";
import { currentIndex, slotsOf, useStore, type Use } from "./state.ts";
import { VariantC } from "./variants.tsx";

export function ThesisTab({ dossierId }: { dossierId: string }) {
  const store = useStore();
  const slots = slotsOf(store, dossierId);
  const slot = slots[Math.min(currentIndex(store, dossierId), slots.length - 1)];
  const variant = "C"; // picked in #124
  const [open, setOpen] = useState<Use | undefined>();
  const [dialog, setDialog] = useState<"sign" | "draft" | "compare" | undefined>();
  const close = useCallback(() => setDialog(undefined), []);
  const askSign = useCallback(() => setDialog("sign"), []);
  const askDraft = useCallback(() => setDialog("draft"), []);
  const askCompare = useCallback(() => setDialog("compare"), []);
  useEffect(() => setOpen(undefined), [slot?.mandate, slot?.viewing, variant]);
  const base = useMemo(() => slot && contextOf(dossierId, slot), [dossierId, slot]);
  return (
    <DecisionLayer dossier={dossierId}>
      {slot && base ? (
        <ThesisContext value={{ ...base, open, setOpen, askSign, askDraft, askCompare }}>
          <VariantC key={`${slot.mandate}/${variant}`} />
          {dialog === "sign" && <SignDialog onClose={close} />}
          {dialog === "compare" && <CompareDialog onClose={close} />}
        </ThesisContext>
      ) : (
        <div className="h-full overflow-auto px-6"><EmptyTab dossier={dossierId} slot={slot} onDraft={askDraft} /></div>
      )}
      {dialog === "draft" && <DraftDialog dossier={dossierId} slot={slot} onClose={close} />}
    </DecisionLayer>
  );
}
