import { type Component, compile, createRenderer, nextTick, ssrContextKey } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

/* For tests: parts drawn into plain objects, so that they can be pressed without a browser. */
type Box = { tag: string; text: string; on: Record<string, unknown>; kids: Box[]; up: Box | null }
const box = (tag: string, text = ''): Box => ({ tag, text, on: {}, kids: [], up: null })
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
const all = (one: Box): Box[] => [one, ...one.kids.flatMap(all)]
const textOf = (one: Box) => all(one).map(({ text }) => text).join(' ').replace(/\s+/g, ' ').trim()

/** Under test a part is only made to be written out as text. This makes it draw as it does in a browser, too. */
export function drawable(parts: readonly (readonly [Component, string])[]) {
  for (const [component, source] of parts) {
    const { descriptor } = parse(source)
    const render = compile(descriptor.template?.content ?? '', { prefixIdentifiers: true, bindingMetadata: compileScript(descriptor, { id: 'press' }).bindings ?? {} })
    Object.assign(component, { render })
  }
}

export function draw(component: Component, given: Record<string, unknown>) {
  const root = box('root')
  const app = drawing.createApp(component, given)
  // A part that is made for text asks where to note its file.
  app.provide(ssrContextKey, { modules: new Set() })
  app.mount(root)
  return {
    text: () => textOf(root),
    /** Presses the first button whose words start like this. */
    async press(name: string) {
      const click = all(root).find((one) => one.tag === 'button' && textOf(one).startsWith(name))?.on['onClick']
      if (typeof click === 'function') click()
      await nextTick()
    },
  }
}
