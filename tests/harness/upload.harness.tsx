import { BDMedia, type PickedFile } from 'app-bdmedia'
import { describe, expect, it, render, waitFor } from 'nitro-ui-harness'
import { authOf, createAttachments, replyOf } from '../../src/core/attachments'
import { AttachmentStrip } from '../../src/ui/Attachments'

const URL = 'http://127.0.0.1:8799'
const PICK_TIMEOUT = 180000
const media = new BDMedia()
const server = { url: URL, token: 'fixture-token-'.padEnd(43, '0'), deviceId: 'harness', name: 'fixtures' }

const upload = async (file: PickedFile, query: string) => {
  let sent = 0
  let total = 0
  const reply = await media.upload(file.uri, file.uri, `${URL}/api/paste-image?${query}&session=harness`, authOf(server), (done, size) => {
    sent = done
    total = size
  })
  expect(reply.status).toBe(200)
  expect(replyOf(reply.body).ok).toBe(true)
  await waitFor(() => expect(sent).toBe(file.size))
  expect(total).toBe(file.size)
}

describe('BDMedia', () => {
  it('answers without a picked file or a recording', () => {
    expect(media.fileSize('file:///missing')).toBe(0)
    expect(media.level()).toBe(0)
    media.cancelUpload('unknown')
  })

  it('shrinks and uploads a picked 12 MP photo', async () => {
    const [photo] = await media.pickPhotos()
    if (!photo) throw new Error('Pick the 12 MP photo')
    expect(photo.mime).toBe('image/jpeg')
    expect(photo.size).toBeLessThan(2e6)
    await upload(photo, 'ext=jpg')
    media.discard(photo.uri)
    expect(media.fileSize(photo.uri)).toBe(0)
  }, PICK_TIMEOUT)

  it('uploads a picked video of more than 100 MB', async () => {
    const [video] = await media.pickPhotos()
    if (!video) throw new Error('Pick the video of more than 100 MB')
    expect(video.mime.startsWith('video/')).toBe(true)
    expect(video.size).toBeGreaterThan(100e6)
    await upload(video, `ext=mp4&name=${encodeURIComponent(video.name)}`)
    media.discard(video.uri)
  }, PICK_TIMEOUT)

  it('uploads a picked 60 MB file from disk', async () => {
    const [file] = await media.pickFiles()
    if (!file) throw new Error('Pick the 60 MB file')
    expect(file.size).toBeGreaterThanOrEqual(60e6)
    await upload(file, `ext=bin&name=${encodeURIComponent(file.name)}`)
    media.discard(file.uri)
  }, PICK_TIMEOUT)
})

it('shows an attachment until its upload is done', async () => {
  const attachments = createAttachments('harness', {
    media: {
      upload: () => Promise.resolve({ status: 200, body: '{"ok":true,"path":"/tmp/shot.jpg"}' }),
      cancelUpload: () => {},
      discard: () => {},
    },
    server: () => server,
    newId: () => 'one',
  })
  await render(<AttachmentStrip attachments={attachments} />)
  attachments.add([{ uri: 'file:///shot.jpg', name: 'shot.jpg', size: 3, mime: 'image/jpeg' }])
  await waitFor(() => expect(attachments.list()[0]?.state).toBe('done'))
})
