/**
 * Picks a new Dossier's folder name (research folder format v0, §1): the
 * primary ticker in capitals; when that's taken, the ticker and the MIC
 * (`ABC-XWAR`); after that, a number.
 */
export const chooseDossierId = (
  listing: { readonly ticker: string; readonly mic: string } | undefined,
  name: string,
  taken: (id: string) => boolean,
): string => {
  const clean = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/g, "-")
      .replace(/^[^A-Z0-9]+|[-._]+$/g, "")
      .slice(0, 24);
  const base = clean(listing?.ticker ?? "") || clean(name.split(/\s+/)[0] ?? "") || "COMPANY";
  if (!taken(base)) return base;
  const withMic = listing === undefined ? base : `${base}-${clean(listing.mic)}`;
  if (!taken(withMic)) return withMic;
  for (let n = 2; ; n++) {
    const numbered = `${withMic}-${n}`;
    if (!taken(numbered)) return numbered;
  }
};
