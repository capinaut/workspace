const LONGEST_MS = 30_000;

/** Waits between tries: `first`, then twice the last one each time, up to half a minute. */
export const backoff = (first: number) => {
  let wait = first;
  return {
    next: () => {
      const now = wait;
      wait = Math.min(wait * 2, Math.max(first, LONGEST_MS));
      return now;
    },
    reset: () => {
      wait = first;
    },
  };
};
