import { chromium, phone } from './lib.mjs'
const b = await chromium.launch({ channel: 'chrome' })
for (const [w, h] of [[480, 479], [480, 470], [500, 460], [560, 470], [600, 479], [640, 479], [640, 480], [700, 520], [800, 600], [844, 390], [900, 620], [1000, 700], [1079, 700], [768, 1024], [1024, 768], [375, 635], [375, 600], [375, 599], [390, 664], [360, 512], [320, 280], [319, 279], [300, 500]]) {
  const t = await phone(b, { w, h, q: 'screen=phone&place=block', motion: 'reduce' })
  const r = await t.page.evaluate(() => {
    const q = (s) => document.querySelector(s)?.getBoundingClientRect(), top = q('.mk-top'), path = q('.mk-path'), plot = q('.mk-plot'), dials = q('.mk-dials'), last = document.querySelector('.mk-last').getClientRects().length > 0, ph = document.querySelector('.mk-phone')
    return { chain: path.top < top.bottom - 2 ? 'beside the title' : 'at the bottom', knobs: dials.left >= plot.right - 2 ? 'beside the picture' : 'under it', picture: `${Math.round(plot.width)}x${Math.round(plot.height)}`, shown: document.querySelectorAll('.mk-knob--thumb').length, last, scrolls: [ph.scrollWidth - ph.clientWidth, ph.scrollHeight - ph.clientHeight] }
  })
  console.log(`${w}x${h}`.padEnd(9), 'chain', r.chain.padEnd(17), '| knobs', r.knobs.padEnd(19), '| picture', r.picture.padEnd(8), '| knobs shown', r.shown, '| last line', r.last, '| scrolls', r.scrolls.join(','))
  if (['480x470', '700x520', '1000x700', '768x1024', '320x280'].includes(`${w}x${h}`)) await t.shot(`lying-${w}x${h}`)
  await t.ctx.close()
}
await b.close()
