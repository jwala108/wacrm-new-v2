import { buildMediaPath } from '@/lib/storage/upload-media'
import { createClient } from '@/lib/supabase/client'

/**
 * Makes a picture small enough to open fast on a phone and uploads it.
 * Returns its path. The old picture stays: a copy of the page may show it.
 * shortcut: unused pictures are never deleted, clean up if the bucket grows.
 */
export async function uploadPicture(accountId: string, file: File, kind: 'logo' | 'photo'): Promise<string> {
  const picture = await createImageBitmap(file)
  const scale = Math.min(1, (kind === 'logo' ? 480 : 1200) / Math.max(picture.width, picture.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(picture.width * scale))
  canvas.height = Math.max(1, Math.round(picture.height * scale))
  const pen = canvas.getContext('2d')!
  // A logo keeps its see-through parts; JPEG would turn them black.
  if (kind === 'photo') {
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, canvas.width, canvas.height)
  }
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const type = kind === 'logo' ? 'image/png' : 'image/jpeg'
  const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82))
  if (!small) throw new Error('no picture')
  const path = buildMediaPath(accountId, `${kind}.${kind === 'logo' ? 'png' : 'jpg'}`)
  const { error } = await createClient().storage.from('landing-media').upload(path, small, { contentType: type, cacheControl: '31536000' })
  if (error) throw error
  return path
}
