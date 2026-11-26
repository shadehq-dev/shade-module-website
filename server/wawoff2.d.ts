// wawoff2 ships no types: the one function the social image uses (server/social-image.ts).
declare module 'wawoff2' {
  /** A WOFF2 file as the TrueType or OpenType font it holds. */
  export function decompress(data: Uint8Array): Promise<Uint8Array>
}
