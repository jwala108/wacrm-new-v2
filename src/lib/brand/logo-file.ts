const SIZE = 256;
const MAX_FILE = 2 * 1024 * 1024;

/** The picture as a square PNG, small enough to keep with the account. Throws when it is not a picture. */
export async function logoFromFile(file: File): Promise<string> {
  if (file.size > MAX_FILE) throw new Error('too large');
  // An <img>, because createImageBitmap refuses SVG files.
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    // An SVG without a size of its own reads as 0.
    const [width, height] = [picture.naturalWidth || SIZE, picture.naturalHeight || SIZE];
    const scale = SIZE / Math.max(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    canvas.getContext('2d')!.drawImage(
      picture, (SIZE - width * scale) / 2, (SIZE - height * scale) / 2, width * scale, height * scale,
    );
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
