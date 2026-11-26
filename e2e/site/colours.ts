/**
 * A hex colour as the browser reports a typed colour variable (`@property` with a colour syntax): `rgb(r, g, b)`.
 * The tests compare colours in that one form, however the theme or the editor wrote them.
 */
export function rgbOf(hex: string): string {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex)
  if (!match) throw new Error(`Not a six-digit hex colour: ${hex}`)
  const [, red, green, blue] = match
  return `rgb(${Number.parseInt(red!, 16)}, ${Number.parseInt(green!, 16)}, ${Number.parseInt(blue!, 16)})`
}
