/** A PNG's width and height from its header (the IHDR chunk); throws for anything that isn't a PNG. */
export function pngSize(png: Uint8Array): { width: number, height: number } {
  const signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
  if (png.length < 24 || signature.some((byte, index) => png[index] !== byte)) throw new Error('Not a PNG')
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}
