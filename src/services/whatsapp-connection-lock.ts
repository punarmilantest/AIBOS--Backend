// Serializes WhatsApp mode changes within the API process, including concurrent
// requests to enable the Cloud API, start QR pairing, or disconnect a session.
let tail: Promise<void> = Promise.resolve();

export async function withWhatsAppConnectionLock<T>(work: () => Promise<T>): Promise<T> {
  const previous = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}
