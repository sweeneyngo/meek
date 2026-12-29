const rate = 48000

// Stereo float WAV with an identifying metadata field that reports must omit.
function wav(sample, gain, frames=rate) {
  const title = Buffer.from('hidden-title\0\0')
  const header = Buffer.from('RIFF....WAVEfmt ....................LIST....INFOINAM....')
  const data = Buffer.alloc(frames*8)
  for (let i=0;i<frames;i++) {
    const v = gain*sample(i)
    data.writeFloatLE(v,8*i)
    data.writeFloatLE(v,8*i+4)
  }
  const bytes = Buffer.concat([header,title,Buffer.from('data....'),data])
  for (const [offset,value] of [[4,bytes.length-8],[16,16],[24,rate],[28,8*rate],
    [40,12+title.length],[52,title.length],[header.length+title.length+4,data.length]]) {
    bytes.writeUInt32LE(value,offset)
  }
  bytes.set([3,0,2,0],20)
  bytes.set([8,0,32,0],32)
  return bytes
}

module.exports = {rate,wav}
