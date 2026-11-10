import { attributeSpec, type AttributeSpec } from '@shadestack/tree/html'
import { describe, expect, it } from 'vitest'
import { mediaFileField, pickerAccept } from '../../admin/media-files.ts'

const media = (tag: string) => attributeSpec(tag, 'src') as AttributeSpec & { kind: 'media' }

describe('a media attribute\'s file field', () => {
  it('opens the picker on the files the attribute takes: videos, audio or captions', () => {
    expect(pickerAccept(media('video'))).toEqual(['video/*'])
    expect(pickerAccept(media('audio'))).toEqual(['audio/*'])
    expect(pickerAccept(media('track'), 'video')).toEqual(['text/vtt'])
    expect(mediaFileField('src', 'Video', media('video'))).toEqual({ kind: 'file', name: 'src', label: 'Video', accept: ['video/*'] })
  })

  it('opens a source\'s on the kind of the element it stands in', () => {
    expect(pickerAccept(media('source'), 'video')).toEqual(['video/*'])
    expect(pickerAccept(media('source'), 'audio')).toEqual(['audio/*'])
    // Anywhere else (a picture, or not known): the first it takes.
    expect(pickerAccept(media('source'), 'picture')).toEqual(['video/*'])
    expect(pickerAccept(media('source'))).toEqual(['video/*'])
  })
})
