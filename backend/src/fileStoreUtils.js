import { rename } from "node:fs/promises";

export async function renameWithRetry(
  source,
  destination,
  renameOperation = rename,
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await renameOperation(source, destination);
      return;
    } catch (error) {
      const retryable =
        error &&
        typeof error === "object" &&
        ["EPERM", "EACCES", "EBUSY"].includes(error.code);
      if (!retryable || attempt >= 5) {
        throw error;
      }

      // Windows can briefly lock the destination while concurrent reads finish.
      await new Promise((resolve) =>
        setTimeout(resolve, 10 * 2 ** attempt),
      );
    }
  }
}
