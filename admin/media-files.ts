import type { AttributeSpec } from '@shadestack/tree/html'

/*
 * A media attribute's file field in the element settings (`media` in `@shadestack/tree`'s `html.ts`: a video's, an
 * audio's, a source's or a track's `src`): core's file field, whose picker shows one type or family of the media
 * library. The server checks the file's type again on save.
 */

/**
 * The type or family the picker shows for this attribute: its only one (`video/*`, `text/vtt`), or for a `source`,
 * which takes video or audio, the one of the element it stands in (`video` → `video/*`); else the first.
 */
export function pickerAccept(spec: AttributeSpec & { kind: 'media' }, parentTag?: string): string[] {
  const own = parentTag ? `${parentTag}/*` : null
  return [own && spec.accept.includes(own) ? own : spec.accept[0]!]
}

/** The file field core's `FieldFile` shows for a media attribute. */
export const mediaFileField = (name: string, label: string, spec: AttributeSpec & { kind: 'media' }, parentTag?: string) =>
  ({ kind: 'file' as const, name, label, accept: pickerAccept(spec, parentTag) })
