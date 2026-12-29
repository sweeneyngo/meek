const fs = require('node:fs')
const assert = require('node:assert/strict')

// Only call on fresh preview renders or anonymous excerpts. No IDs or paths.
const marker = Buffer.from('aaPr\x10\0\0\0meek-aa-print-v1', 'ascii')

module.exports = function markPrint(file) {
  const original = fs.lstatSync(file)
  assert(original.isFile() && original.nlink === 1, 'Expected a new unlinked WAV print')
  const fd = fs.openSync(file, 'r+')
  try {
    const { size, dev, ino, nlink } = fs.fstatSync(fd)
    assert(dev === original.dev && ino === original.ino && nlink === 1, 'Print changed')
    function read(offset, length) {
      const bytes = Buffer.alloc(length)
      assert.equal(fs.readSync(fd,bytes,0,length,offset),length,'Truncated WAV print')
      return bytes
    }
    const header = read(0,12)
    assert(header.toString('latin1',0,4)==='RIFF' && header.toString('latin1',8)==='WAVE' &&
      header.readUInt32LE(4)===size-8, 'Invalid RIFF/WAVE size or header')
    // Walk padded top-level chunks without loading samples into memory.
    let format = false, data
    for (let at = 12; at < size;) {
      const chunk = read(at,8)
      const id = chunk.toString('latin1',0,4)
      const length = chunk.readUInt32LE(4)
      const next = at + 8 + length + length%2
      assert(next <= size, 'Truncated WAV chunk')
      assert(id !== 'aaPr', 'Print already marked')
      if (id === 'fmt ') {
        assert(!format && length >= 16, 'Invalid WAV format chunk')
        const fmt = read(at+8,16)
        const tag = fmt.readUInt16LE(0)
        assert((tag === 3 || (tag === 65534 && length >= 40 && read(at+32,4).readUInt32LE() === 3)) &&
          fmt.readUInt16LE(2)===2 && fmt.readUInt32LE(4)===48000 && fmt.readUInt16LE(12)===8 &&
          fmt.readUInt16LE(14)===32, 'Expected stereo 48 kHz float print')
        format = true
      } else if (id === 'data') {
        assert(format && !data && length > 0 && length%8 === 0, 'Invalid WAV print data')
        data = { file, offset:at+8, length }
      }
      at = next
    }
    assert(data, 'Missing WAV print data')
    header.writeUInt32LE(size - 8 + marker.length,4)
    assert.equal(fs.writeSync(fd,marker,0,marker.length,size),marker.length)
    assert.equal(fs.writeSync(fd,header,4,4,4),4)
    return data
  } finally {
    fs.closeSync(fd)
  }
}
