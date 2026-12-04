export function beginPwaUpdateDeferral(source: string): () => void;
export function isPwaUpdateDeferred(): boolean;
export function setPwaUpdateDeferred(source: string, deferred: boolean): void;
export function subscribeToPwaUpdateSafetyChanges(
  listener: () => void,
): () => void;
