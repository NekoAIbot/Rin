/** Read picked bytes only after explicit Send. No browser storage or logs. */
export function readImageAttachment(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => {
      if (reader.readyState === FileReader.LOADING) reader.abort();
      reject(new DOMException("Image send canceled", "AbortError"));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    reader.onloadend = () => signal.removeEventListener("abort", abort);
    reader.onerror = () => reject(new Error("Image could not be read"));
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("Image could not be read"));
    reader.readAsDataURL(file);
  });
}
