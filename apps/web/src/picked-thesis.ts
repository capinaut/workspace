import { useSyncExternalStore } from "react";

/** The Mandate the analyst picked in each Dossier, by the file its Thesis is signed as: it stays as they go between tabs, notes and Dossiers. */
const picked = new Map<string, string>();
const listeners = new Set<() => void>();

export const pickThesis = (dossierId: string, file: string) => {
  if (picked.get(dossierId) === file) return;
  picked.set(dossierId, file);
  for (const listener of listeners) listener();
};
export const pickedThesis = (dossierId: string): string | undefined => picked.get(dossierId);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const usePickedThesis = (dossierId: string) => useSyncExternalStore(subscribe, () => picked.get(dossierId));
