import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FACES, PAIRS, cssOfPair, pairOf } from './typefaces'

const ui = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, ui), 'utf8')

/** What fonts.css has: the family, the weights, the file, and the characters when it is only a piece. */
const RULES = [...read('src/parts/fonts.css').matchAll(/@font-face \{([^}]+)\}/g)].map(([, rule = '']) => {
  const value = (name: string) => new RegExp(`${name}: ([^;]+);`).exec(rule)?.[1] ?? ''
  const [, file = ''] = /url\('([^']+)'\)/.exec(rule) ?? []
  return { family: value('font-family').replaceAll("'", ''), weights: value('font-weight').split(' ').map(Number), only: value('unicode-range'), file }
})

/** Whether a list such as `U+25BC, U+2000-206F` has a character. */
const covers = (list: string, letter: string) =>
  list.split(',').some((one) => {
    const [from = '', to = from] = one.trim().slice(2).split('-')
    const code = letter.codePointAt(0) ?? 0
    return code >= parseInt(from, 16) && code <= parseInt(to, 16)
  })
const pieces = (name: string) => new Map(Object.entries<string>(JSON.parse(read(`node_modules/@fontsource/${name}/unicode.json`))))

describe('typefaces', () => {
  it('are the pairs of the style guide', () => {
    const text = (file: string) => read(`../docs/style-guide/prototype/${file}`)
    // eslint-disable-next-line no-new-func, typescript/no-implied-eval -- the prototype is plain scripts, not modules
    const guide: unknown = new Function(`${text('model.js')}\n${text('look.js')}\nreturn Object.entries(PAIRS).map(([name, [title, text, mood]]) => ({ name, title, text, mood, sizes: [FACES[title].title, FACES[text].text], families: [FACES[title].name, FACES[text].name] }))`)()
    const ours = PAIRS.map((pair) => {
      const [title, body] = [FACES[pair.title], FACES[pair.text]]
      return { ...pair, sizes: [title.title, 'text' in body ? body.text : null], families: [title.family, body.family] }
    })
    expect(ours).toEqual(guide)
  })

  it('come with the page in every weight they are used in', () => {
    const missing = PAIRS.flatMap(({ title, text }) => {
      const [head, body] = [FACES[title], FACES[text]]
      const used: [string, number][] = [
        [head.family, head.title[1]],
        ['family' in body ? body.family : '', 'text' in body ? body.text[1] : 0],
      ]
      return used.filter(([family, weight]) => !RULES.some((rule) => rule.family === family && rule.only === '' && weight >= Math.min(...rule.weights) && weight <= Math.max(...rule.weights)))
    })
    expect(missing).toEqual([])
  })

  it('may be passed on', () => {
    const packages = new Set(RULES.map(({ file }) => file.split('/').slice(0, 2).join('/')))
    expect([...packages].filter((name) => !read(`node_modules/${name}/LICENSE`).includes('SIL OPEN FONT LICENSE'))).toEqual([])
  })

  it('have every sign and Japanese word that the parts write', () => {
    const files = readdirSync(new URL('src/parts', ui), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.vue'))
    const written = new Set(files.flatMap((name) => [...read(`src/parts/${name}`)]).filter((letter) => (letter.codePointAt(0) ?? 0) > 127))
    const plain = pieces('dotgothic16').get('latin') ?? ''
    const rest = [...written].filter((letter) => !covers(plain, letter))
    expect(rest.length).toBeGreaterThan(0)
    expect(rest.filter((letter) => !RULES.some(({ family, only }) => family === 'DotGothic16' && only !== '' && covers(only, letter)))).toEqual([])
  })

  it('have those signs in the piece they are asked from', () => {
    const wrong = RULES.filter(({ only }) => only !== '').filter(({ file, only }) => {
      const [, name = '', piece = ''] = /@fontsource\/([\w-]+)\/files\/[\w-]+?-(\d+)-400-normal/.exec(file) ?? []
      const has = pieces(name).get(`[${piece}]`) ?? ''
      return only.split(',').some((one) => !covers(has, String.fromCodePoint(parseInt(one.trim().slice(2), 16))))
    })
    expect(wrong).toEqual([])
  })
})

it('take Japanese words from the text face only if it has them', () => {
  const css = (name: string) => {
    const pair = pairOf(name)
    return pair && cssOfPair(pair)
  }
  expect(css('narrow')).toMatchObject({ '--title-font': "'Saira Extra Condensed', 'DotGothic16', monospace", '--title-weight': '700', '--jp-font': "'M PLUS 1 Code', 'DotGothic16', monospace", '--jp-size': '1em' })
  expect(css('terminal')).toMatchObject({ '--text-size': '20px', '--jp-font': "'DotGothic16', 'DotGothic16', monospace", '--jp-size': '16px' })
  expect(css('sharp')).toMatchObject({ '--text-size': '11.5px', '--text-width': 'condensed' })
})
