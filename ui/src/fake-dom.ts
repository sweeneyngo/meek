// For tests: a part drawn into plain objects, so that it can be pressed with no browser.
import { vi } from 'vitest'
import { type Component, compile, createRenderer, h, nextTick, shallowReactive, ssrContextKey } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

type Box = {
  tag: string
  text: string
  on: Record<string, unknown>
  kids: Box[]
  up: Box | null
  files?: File[]
  value?: string
  /** What `v-show` writes to. */
  style: { display: string }
  addEventListener: (name: string, heard: unknown) => void
  getRootNode: () => null
  focus: () => void
  scrollIntoView: () => void
}
function box(tag: string, text = ''): Box {
  const on: Record<string, unknown> = {}
  return { tag, text, on, kids: [], up: null, style: { display: '' }, addEventListener: (name, heard) => void (on[name] = heard), getRootNode: () => null, focus: vi.fn(), scrollIntoView: vi.fn() }
}
function take(child: Box) {
  child.up?.kids.splice(child.up.kids.indexOf(child), 1)
  child.up = null
}
const drawing = createRenderer<Box, Box>({
  createElement: (tag) => box(tag),
  createText: (text) => box('', text),
  createComment: () => box(''),
  setText: (node, text) => void (node.text = text),
  setElementText: (node, text) => void (node.kids = [{ ...box('', text), up: node }]),
  insert(child, parent, anchor) {
    take(child)
    parent.kids.splice(anchor ? parent.kids.indexOf(anchor) : parent.kids.length, 0, child)
    child.up = parent
  },
  remove: take,
  parentNode: (node) => node.up,
  nextSibling: (node) => node.up?.kids[node.up.kids.indexOf(node) + 1] ?? null,
  patchProp: (node, name, _, value) => void (node.on[name] = value),
})
/** What is on the screen: not what `v-show` hides. */
const all = (one: Box): Box[] => (one.style.display === 'none' ? [] : [one, ...one.kids.flatMap(all)])
const textOf = (one: Box) => all(one).map(({ text }) => text).join(' ').replace(/\s+/g, ' ').trim()

/** Under test a part is only made to be written out as text. This makes it draw as it does in a browser, too. */
export function draws(...parts: readonly (readonly [Component, string])[]) {
  // v-model asks whether the field it writes to has the focus. A box is in neither of these, whatever they are.
  vi.stubGlobal('Document', Object)
  vi.stubGlobal('ShadowRoot', Object)
  for (const [component, source] of parts) {
    const { descriptor } = parse(source)
    const render = compile(descriptor.template?.content ?? '', { prefixIdentifiers: true, bindingMetadata: compileScript(descriptor, { id: 'press' }).bindings ?? {} })
    Object.assign(component, { render })
  }
}

/** Does what the part hears on one of its boxes, and answers with whether it was asked for itself. */
async function fire(one: Box | undefined, event: string, about: Record<string, unknown> = {}) {
  const heard = one?.on[event]
  const prevented = vi.fn()
  if (typeof heard === 'function') heard({ preventDefault: prevented, stopPropagation: vi.fn(), target: {}, ...about })
  await nextTick()
  return prevented
}

/** Mounts a part with props that can be changed afterwards. */
export function mounted(part: Component, given: Record<string, unknown>) {
  const [root, props] = [box('root'), shallowReactive(given)]
  const app = drawing.createApp({ render: () => h(part, { ...props }) })
  // A part that is made for text asks where to note its file.
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  const tagged = (tag: string) => all(root).filter((one) => one.tag === tag)
  const places = () => all(root).filter((one) => String(one.on['class']).startsWith('file-drop'))
  return {
    root,
    props,
    fire,
    tagged,
    places,
    text: () => textOf(root),
    /** Presses the button that says this, the first one unless another is asked for. */
    press: (says: string, nth = 0) => fire(tagged('button').filter((one) => textOf(one) === says)[nth], 'onClick'),
    /** For every place to drop a file, whether it says this. */
    saidIn: (what: string) => places().map((place) => textOf(place).includes(what)),
    async pick(place: number, name: string) {
      const input = places()[place]?.kids.flatMap(all).find((one) => one.tag === 'input')
      if (!input) return
      input.files = [new File(['x'], name)]
      await fire(input, 'onChange')
    },
    async type(field: number, value: string) {
      const input = tagged('input').filter((one) => one.on['aria-label'] !== undefined)[field]
      if (!input) return
      input.value = value
      await fire(input, 'input')
    },
  }
}
