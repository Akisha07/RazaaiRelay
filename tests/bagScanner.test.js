import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import { parseBagQR, scanCamera } from '../src/bagScanner.js'

const host = 'https://prod.d1p4zfaxkbdasf.amplifyapp.com'
const prefix = host + '/#bundle='

// Rasterise the horizontal black module runs from the printed label component.
function image(value) {
  const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value, size: 138, level: 'M', marginSize: 4 }))
  const scale = 6
  const width = Number(svg.match(/viewBox="0 0 (\d+)/)[1]) * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (const [, x, y, length] of svg.matchAll(/M(\d+)[, ](\d+)\s*h(\d+)v1H\d+z/g)) {
    for (let row = +y * scale; row < (+y + 1) * scale; row++) {
      for (let col = +x * scale; col < (+x + +length) * scale; col++) {
        const index = 4 * (row * width + col)
        data.fill(0, index, index + 3)
      }
    }
  }
  return { data, width }
}

test('scanner reads all four real generated QR images and stops on decode', { timeout: 5000 }, async t => {
  let frame
  globalThis.document = { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => frame,
  }) }) }
  t.after(() => { delete globalThis.document })
  for (const code of ['D6A', 'D4B', 'M5C', 'M3D']) {
    const id = 'demo26-bag-' + code
    frame = image(prefix + id)
    const video = { play: async () => {}, readyState: 4, videoWidth: frame.width, videoHeight: frame.width }
    let stops = 0
    const devices = { getUserMedia: async options => {
      assert.equal(options.video.facingMode.ideal, 'environment')
      return { getTracks: () => [{ stop: () => stops++ }] }
    } }
    const decoded = await new Promise((resolve, reject) => {
      t.after(scanCamera(video, resolve, reject, devices))
    })
    assert.equal(parseBagQR(decoded, 'http://localhost:5173'), id)
    assert.equal(stops, 1)
    assert.equal(video.srcObject, null)
  }
})

test('camera cleanup covers late permission, cancellation and denial', async () => {
  let stops = 0
  let errors = 0
  const stream = { getTracks: () => [{ stop: () => stops++ }] }
  const fail = () => errors++
  const video = { play: () => new Promise(() => {}) }
  const devices = { getUserMedia: async () => stream }
  const cancel = scanCamera(video, assert.fail, fail, devices)
  cancel()
  await Promise.resolve()
  const stop = scanCamera(video, assert.fail, fail, devices)
  await Promise.resolve()
  assert.equal(video.srcObject, stream)
  stop()
  stop()
  assert.equal(stops, 2)
  assert.equal(errors, 0)
  await new Promise(resolve => scanCamera(video, assert.fail, resolve, { getUserMedia: async () => { throw Error('denied') } }))
})

test('only trusted permanent package URLs can identify a bag', () => {
  for (const text of ['D6A', '#bundle=D6A', prefix, prefix + '../D6A', prefix + 'a%20b',
    prefix + 'a&bundle=b', 'https://example.org/#bundle=D6A', host + '.evil.test/#bundle=D6A',
    'javascript:alert(1)#bundle=D6A', 'razaai-arrival:abc', host + '/#bag=AA00AA00']) {
    assert.equal(parseBagQR(text, host), null)
  }
})
