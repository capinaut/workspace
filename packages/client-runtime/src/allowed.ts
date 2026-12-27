/**
 * An action the analyst may take, with what it acts on, or the reason they
 * can't: the action is then shown disabled, the reason beside it.
 */
export type Allowed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export const allowed = <T>(value: T): Allowed<T> => ({ ok: true, value });
export const refused = (reason: string): Allowed<never> => ({ ok: false, reason });
