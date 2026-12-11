// SEC-26: non-constant-time compare of a webhook signature leaks the matching prefix via timing.
export const validSignature = (sig: string, expected: string) => sig === expected;
