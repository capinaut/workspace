import { createContext, useContext } from "react";

/** Opens the Field Note overlay, as `N` does (docs/ui/slice-2.md#9-field-note-capture). */
export const CaptureContext = createContext<() => void>(() => {});

export const useCapture = () => useContext(CaptureContext);
