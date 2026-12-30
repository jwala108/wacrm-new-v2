const MAX_SIDE = 2200;
const SMALL_ENOUGH = 1_500_000;

/** A phone photo is far bigger than a readable page needs, and the server takes 4 MB. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || (file.size <= SMALL_ENOUGH && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) return file;
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return (await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))) ?? file;
  } catch {
    // Not a picture this browser can read: the server says what is wrong with it.
    return file;
  }
}

/** Null when it arrived, else what the server said. `url` ends in ? or &. */
export async function sendDocument(url: string, file: File): Promise<string | null> {
  const res = await fetch(`${url}name=${encodeURIComponent(file.name.slice(0, 150))}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: await shrink(file),
  }).catch(() => null);
  if (res?.ok) return null;
  return (await res?.json().catch(() => null))?.error ?? '';
}
