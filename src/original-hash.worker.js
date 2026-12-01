import CryptoJS from 'crypto-js/core.js'
import 'crypto-js/lib-typedarrays.js'
import 'crypto-js/sha256.js'

self.onmessage = async ({ data: file }) => {
  try {
    const hash = CryptoJS.algo.SHA256.create()
    const blockSize = 1024 * 1024
    let lastPercent = -1
    for (let start = 0; start < file.size; start += blockSize) {
      const bytes = await file.slice(start, start + blockSize).arrayBuffer()
      hash.update(CryptoJS.lib.WordArray.create(bytes))
      const percent = Math.floor((start + bytes.byteLength) * 100 / file.size)
      if (percent !== lastPercent) {
        self.postMessage({ percent })
        lastPercent = percent
      }
    }
    self.postMessage({ digest: hash.finalize().toString() })
  } catch {
    self.postMessage({ error: 'Не удалось прочитать оригинал для проверки целостности.' })
  }
}
