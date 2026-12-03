import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { sourceFingerprint } from './support/build-receipt.ts'

test('生产服务端产物可离线加载本地动态数学字体并生成PNG', async () => {
  const receiptPath = process.env.FORMULA_TEST_BUILD_RECEIPT
  assert.equal(receiptPath, resolve('tmp/r1-test/client-build-receipt.json'))
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  assert.equal(receipt.status, 'completed')
  assert.equal(receipt.fingerprint, sourceFingerprint())
  const server = resolve(dirname(receipt.output), 'server')
  async function bundled(name) {
    const path = await realpath(
      fileURLToPath(
        execFileSync(
          process.execPath,
          [
            '--input-type=module',
            '--eval',
            'console.log(import.meta.resolve(process.argv[1]))',
            name,
          ],
          {
            cwd: server,
            encoding: 'utf8',
            windowsHide: true,
            env: { ...process.env, NODE_OPTIONS: '' },
          },
        ).trim(),
      ),
    )
    assert.ok(!relative(server, path).startsWith('..'), name + '不能回退到源码node_modules')
    return import(pathToFileURL(path).href)
  }
  const { mathjax } = await bundled('@mathjax/src/js/mathjax.js')
  const { SVG } = await bundled('@mathjax/src/js/output/svg.js')
  const { TeX } = await bundled('@mathjax/src/js/input/tex.js')
  const { liteAdaptor } = await bundled('@mathjax/src/js/adaptors/liteAdaptor.js')
  const { RegisterHTMLHandler } = await bundled('@mathjax/src/js/handlers/html.js')
  await bundled('@mathjax/src/js/util/asyncLoad/esm.js')
  await bundled('@mathjax/src/js/input/tex/base/BaseConfiguration.js')
  await bundled('@mathjax/src/js/input/tex/ams/AmsConfiguration.js')
  const adaptor = liteAdaptor({ fontSize: 24 })
  RegisterHTMLHandler(adaptor)
  const output = new SVG({ fontCache: 'none' })
  // Exercises the dynamic font range imports that are invisible to a static tracer.
  await output.font.loadDynamicFiles()
  const document = mathjax.document('', {
    InputJax: new TeX({ packages: ['base', 'ams'] }),
    OutputJax: output,
  })
  try {
    const node = await document.convertPromise('\\sum_{n=1}^{10} n^2+\\text{中文}', {
      display: true,
    })
    const svg = adaptor.tags(node, 'svg')[0]
    assert.ok(svg)
    adaptor.setAttribute(svg, 'width', '480')
    adaptor.setAttribute(svg, 'height', '150')
    const xml = adaptor.outerHTML(svg)
    assert.match(xml, /<path\b/)
    const sharpModule = await bundled('sharp')
    const bytes = await sharpModule.default(Buffer.from(xml)).png().toBuffer()
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  } finally {
    document.clear()
  }
})
