import { StoreError } from './errors'
import { MAX_FILE_BYTES } from './files'

/** The file in a request. Stops reading as soon as it is too big, whatever the header said. */
export async function readBody(request: Request): Promise<Buffer> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) throw new StoreError('too_big')
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_FILE_BYTES) {
      await reader.cancel()
      throw new StoreError('too_big')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}
