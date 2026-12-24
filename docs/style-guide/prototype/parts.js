/* ---------- parts: the screen, piece by piece, as React components ---------- */
const { createElement: h, createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState } = React
const cx = (...a) => a.filter(Boolean).join(' '),
  pct = (x) => +(x * 100).toFixed(2) + '%',
  part = (t) => parseFloat(t) / 100
const app0 = makeApp(class {}, {}, {}),
  { dial, LAYOUTS, PANES } = app0

/* ---------- the look everything inside takes ---------- */
const Weave = createContext({ dither: 'bayer', cell: 3 })
const COLORS = {
  bg: 'bg',
  low: 'low',
  line: 'line',
  dim: 'dim',
  ink: 'ink',
  you: 'you',
  orig: 'original',
  bar: 'bar',
  onbar: 'on-bar',
}
const colorVars = (c) => Object.fromEntries(Object.entries(COLORS).map(([k, v]) => ['--' + v, c[k]]))
const faceVars = ([titles, text]) => {
  const t = faceOf(titles, 'title'),
    b = faceOf(text, 'text'),
    jp = FACES[text].jp
  return {
    '--title-font': t.family,
    '--title-size': t.size,
    '--title-weight': t.weight,
    '--title-width': t.width,
    '--text-font': b.family,
    '--text-size': b.size,
    '--text-weight': b.weight,
    '--text-width': b.width,
    '--jp-font': jp ? b.family : "'DotGothic16', monospace",
    '--jp-size': jp ? '1em' : '16px',
  }
}
/** Any color the browser knows, as #rrggbb. */
const hexFrom = (v) => {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  const c = (hexFrom.c ||= document.createElement('canvas').getContext('2d', { willReadFrequently: true }))
  c.clearRect(0, 0, 1, 1)
  c.fillStyle = '#000000'
  c.fillStyle = v
  c.fillRect(0, 0, 1, 1)
  return hexOf([...c.getImageData(0, 0, 1, 1).data].slice(0, 3))
}
/* Pictures may name a color by its token (`original`) or by the short name the app uses (`orig`). */
const colorsAt = (el) => {
  const s = getComputedStyle(el),
    c = Object.fromEntries(
      Object.entries(COLORS).map(([k, v]) => [k, hexFrom(s.getPropertyValue('--' + v).trim() || '#000000')]),
    )
  return { ...c, original: c.orig, 'on-bar': c.onbar }
}
/* Pictures are painted, not styled, so they have to be told when the page changes theme. */
const waiting = new Set()
let eye = null
const onTheme = (fn) => {
  if (!eye && typeof MutationObserver !== 'undefined') {
    eye = new MutationObserver(() => waiting.forEach((f) => f()))
    eye.observe(document.documentElement, { attributes: true })
    eye.observe(document.head, { childList: true, subtree: true, characterData: true })
  }
  waiting.add(fn)
  return () => waiting.delete(fn)
}

/** Sets colors, faces and picture texture for everything inside. Leave a prop out to take it from the page. */
function Look({ theme: t, faces, scan, dither = 'bayer', dots = 3, className, style, innerRef, children, ...rest }) {
  const own = useRef(null),
    c = typeof t === 'string' ? SCHEMES[t] : Array.isArray(t) ? theme(...t) : t,
    f = typeof faces === 'string' ? PAIRS[faces] : faces,
    [pale, setPale] = useState(false)
  useEffect(() => {
    if (!scan) return
    const read = () => own.current && setPale(luma(colorsAt(own.current).bg) > 0.2)
    read()
    return onTheme(read)
  }, [scan, c && c.bg])
  return h(
    Weave.Provider,
    { value: { dither, cell: dots } },
    h(
      'div',
      {
        ...rest,
        ref: (el) => {
          own.current = el
          innerRef?.(el)
        },
        className: cx('mk', className),
        style: { ...(c ? colorVars(c) : {}), ...(f ? faceVars(f) : {}), ...style },
      },
      children,
      scan && h('div', { className: cx('mk-scan', pale && 'mk-scan--pale'), 'aria-hidden': true }),
    ),
  )
}
/** A picture made of square dots. `paint` is given a Screen: dot, tone, box, line, row, dots. */
function Picture({ paint, label, small, raw, className, style }) {
  const ref = useRef(null),
    weave = useContext(Weave),
    now = useRef(null)
  now.current = () => {
    const el = ref.current
    if (!el || !paint || !el.clientWidth || !el.clientHeight) return
    if (raw) return paint(el)
    const s = new Screen(el, {
      scheme: 'mine',
      mine: colorsAt(el),
      dither: weave.dither,
      cell: small ? Math.max(2, weave.cell - 1) : weave.cell,
    })
    paint(s)
    s.show()
  }
  useLayoutEffect(() => now.current())
  useEffect(() => {
    const again = () => now.current(),
      size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(again),
      stop = onTheme(again)
    size?.observe(ref.current)
    return () => {
      size?.disconnect()
      stop()
    }
  }, [])
  return h('canvas', {
    ref,
    className: cx('mk-picture', className),
    style,
    ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true }),
  })
}

/* ---------- hands ---------- */
const hold = (e, move, done) => {
  e.preventDefault()
  e.stopPropagation?.()
  const x = e.clientX,
    y = e.clientY
  let moved = false
  const on = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x, ev.clientY - y) < 3) return
      moved = true
      move(ev.clientX - x, ev.clientY - y, ev)
    },
    off = () => {
      window.removeEventListener('pointermove', on)
      window.removeEventListener('pointerup', off)
      window.removeEventListener('pointercancel', off)
      done?.(moved)
    }
  window.addEventListener('pointermove', on)
  window.addEventListener('pointerup', off)
  window.addEventListener('pointercancel', off)
}
const useWheel = (ref, fn) => {
  const now = useRef(fn)
  now.current = fn
  useEffect(() => {
    const el = ref.current,
      on = (e) => {
        if (now.current) {
          e.preventDefault()
          now.current(e)
        }
      }
    el?.addEventListener('wheel', on, { passive: false })
    return () => el?.removeEventListener('wheel', on)
  }, [])
}

/* ---------- small things ---------- */
const btn = (props, ...kids) => h('button', { type: 'button', ...props }, ...kids)
const ICONS = {
  right: 'M0 0h10v10H0zM1 1v8h3V1zM6 1v8h3V1z',
  down: 'M0 0h10v10H0zM1 1v3h8V1zM1 6v3h8V6z',
  close: 'M0 0h2v2H0zM2 2h2v2H2zM4 4h2v2H4zM6 6h2v2H6zM8 8h2v2H8zM8 0h2v2H8zM6 2h2v2H6zM2 6h2v2H2zM0 8h2v2H0z',
}
const Icon = ({ name }) =>
  h(
    'svg',
    { viewBox: '0 0 10 10', width: 10, height: 10, shapeRendering: 'crispEdges', 'aria-hidden': true },
    h('path', { d: ICONS[name], fill: 'currentColor' }),
  )
/** Your half of the star. docs/logo/make.mjs says so when it is no longer the one in docs/logo/star.txt. */
const HALF =
  'M9 1h1v1h-1zM9 2h1v1h-1zM8 3h2v1h-2zM8 4h1v1h-1zM3 5h2v1h-2zM8 5h1v1h-1zM4 6h5v1h-5zM4 7h4v1h-4zM0 8h7v1h-7zM2 9h4v1h-4zM4 10h2v1h-2zM3 11h2v1h-2zM3 12h1v1h-1z'
/** The star and the name. The original's half is yours, turned around. */
const Logo = () =>
  h(
    'strong',
    { className: 'mk-logo' },
    h(
      'svg',
      { viewBox: '0 0 16 16', 'aria-hidden': true },
      h('path', { d: HALF }),
      h('path', { d: HALF, transform: 'rotate(180 8 8)' }),
    ),
    'meek',
  )
const Jp = ({ children }) => h('span', { className: 'mk-jp', lang: 'ja' }, children)
const Arrow = () => h('span', { className: 'mk-arrow', 'aria-hidden': true }, '▼')
function Button({ kind = 'plain', label, wide, pressed, className, style, children, ...rest }) {
  return btn(
    {
      ...rest,
      'aria-label': label,
      'aria-pressed': pressed,
      className: cx('mk-button', 'mk-button--' + kind, className),
      style: wide ? { minWidth: wide, ...style } : style,
    },
    children,
  )
}
const asItems = (items, value, onPick) =>
  (items || []).map((x) =>
    typeof x === 'string'
      ? { label: x, on: Array.isArray(value) ? value.includes(x) : value === x, onPick: () => onPick?.(x) }
      : x,
  )
/** Words you pick between. One value, or a list of values when several can be on. */
function Words({ label, name, items, value, onPick, pad }) {
  return h(
    'div',
    { className: 'mk-words', role: 'group', 'aria-label': name || label },
    label && h('span', { className: 'mk-words__label' }, label),
    asItems(items, value, onPick).map((o) =>
      btn(
        {
          key: o.label,
          'aria-pressed': !!o.on,
          onClick: o.onPick,
          style: pad == null ? undefined : { padding: `0 ${pad}px` },
        },
        o.label,
      ),
    ),
  )
}
function Stepper({ label, value, less = 'Less', more = 'More', onStep, onType }) {
  return h(
    'span',
    { className: 'mk-stepper', role: 'group', 'aria-label': label },
    btn({ 'aria-label': less, onClick: () => onStep?.(-1) }, '-'),
    btn({ className: 'mk-stepper__value', title: 'Type a value', onClick: onType }, value),
    btn({ 'aria-label': more, onClick: () => onStep?.(1) }, '+'),
  )
}
const asOptions = (options) =>
  (options || []).map((o) => {
    const v = o.v ?? o,
      label = o.label ?? o
    return h('option', { key: v, value: v }, label)
  })
function Select({ label, options, value, onPick }) {
  return h(
    'span',
    { className: 'mk-select' },
    h('select', { 'aria-label': label, value, onChange: (e) => onPick?.(e.target.value) }, asOptions(options)),
    h(Arrow),
  )
}
function KeyHint({ k, label, onClick }) {
  return btn({ className: 'mk-key', onClick }, h('kbd', null, k), ' ', label)
}
/** How close you are, 0 to 1. */
function Meter({ value = 0, bar = true }) {
  const n = Math.round(value * 100),
    done = n >= 95
  return h(
    'span',
    { className: cx('mk-meter', done && 'is-done') },
    bar && h('span', { className: 'mk-meter__bar', 'aria-hidden': true }, h('span', { style: { width: n + '%' } })),
    h('span', { className: 'mk-meter__number', role: 'status' }, n + ' %'),
  )
}
/** The result of a match, across the whole screen for a second. */
function Flash({ jp, text }) {
  return h('div', { className: 'mk-flash', role: 'status' }, h('span', { lang: 'ja' }, jp), h('span', null, text))
}

/* ---------- frames ---------- */
function Pane({
  title,
  kind,
  kinds,
  onKind,
  onRight,
  onDown,
  onClose,
  bare,
  height,
  flex,
  className,
  style,
  children,
}) {
  const tools = [
    ['right', 'Open a pane to the right', onRight],
    ['down', 'Open a pane below', onDown],
    ['close', 'Close this pane', onClose],
  ].filter((t) => t[2])
  return h(
    'section',
    {
      'aria-label': title,
      className: cx('mk-pane', bare && 'mk-pane--bare', className),
      style: { ...(height ? { flex: 'none', height } : {}), ...(flex ? { flex } : {}), ...style },
    },
    !bare &&
      h(
        'div',
        { className: 'mk-pane__bar' },
        kinds
          ? h(
              'span',
              { className: 'mk-pane__title' },
              h(
                'select',
                { 'aria-label': 'What this pane shows', value: kind, onChange: (e) => onKind?.(e.target.value, e) },
                asOptions(kinds),
              ),
              h(Arrow),
            )
          : h('span', { className: 'mk-pane__title' }, h('span', { className: 'mk-pane__name' }, title)),
        h('span', { className: 'mk-rest' }),
        tools.map(([k, label, go]) =>
          btn({ key: k, 'aria-label': label, title: label, onClick: go }, h(Icon, { name: k })),
        ),
      ),
    children,
  )
}
/** A boxed list. Give items an `about` and it becomes a list with explanations. */
function Menu({ label, items, columns = 1, row = 26, first, role = 'group', className, style }) {
  return h(
    'div',
    {
      role,
      'aria-label': label,
      className: cx('mk-menu', className),
      style: { ...(columns > 1 ? { display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)` } : {}), ...style },
    },
    items.map((o) =>
      btn(
        {
          key: o.label,
          role: role === 'menu' ? 'menuitem' : role === 'listbox' ? 'option' : undefined,
          ...(role === 'listbox' ? { 'aria-selected': !!o.on } : o.on == null ? {} : { 'aria-pressed': !!o.on }),
          className: cx(o.on && 'is-on', o.accent && 'is-accent', o.about != null && 'mk-menu__rich'),
          style: { minHeight: row },
          onClick: o.onPick,
        },
        ...(o.about == null
          ? [o.label]
          : [
              h(
                'span',
                { key: 'a', className: 'mk-menu__first', style: first ? { flex: `0 0 ${first}` } : undefined },
                o.label,
              ),
              o.jp && h('span', { key: 'j', className: 'mk-menu__jp' }, h(Jp, null, o.jp)),
              h('span', { key: 'b', className: 'mk-menu__about' }, o.about),
            ]),
      ),
    ),
  )
}
/** Rows of columns of panes, with edges you can drag. `children` is called with each pane. */
function Layout({ rows, pad = 6, children }) {
  return h(
    'main',
    { className: 'mk-layout', style: { padding: pad } },
    rows.map((r, i) =>
      h(
        'div',
        { key: r.id || i, className: 'mk-row', style: { flex: r.flex } },
        r.cols.map((q, j) =>
          h(
            Fragment,
            { key: q.id || j },
            h(
              'div',
              { className: 'mk-col', style: { flex: q.flex } },
              q.panes.map((p, n) =>
                h(
                  Fragment,
                  { key: p.id || n },
                  children(p),
                  n < q.panes.length - 1 &&
                    h('div', {
                      className: 'mk-pull mk-pull--down',
                      role: 'separator',
                      'aria-orientation': 'horizontal',
                      onPointerDown: p.pull,
                    }),
                ),
              ),
            ),
            j < r.cols.length - 1 &&
              h('div', {
                className: 'mk-pull mk-pull--across',
                role: 'separator',
                'aria-orientation': 'vertical',
                onPointerDown: q.pull,
              }),
          ),
        ),
      ),
    ),
  )
}
/** A layout drawn small: which panes, where, and how big. */
function LayoutMap({ name, height = 190 }) {
  return h(
    'div',
    {
      className: 'mk-map',
      role: 'img',
      'aria-label': `The ${name} layout: ${LAYOUTS[name]()
        .flatMap((r) => r.cols.flatMap((q) => q.panes.map((p) => PANES[p.type])))
        .join(', ')}`,
      style: { height },
    },
    LAYOUTS[name]().map((r) =>
      h(
        'div',
        { key: r.id, className: 'mk-map__row', style: { flex: r.h ? '0 0 20%' : '1 1 0' } },
        r.cols.map((q) =>
          h(
            'div',
            { key: q.id, className: 'mk-map__col', style: { flex: q.w + ' 1 0' } },
            q.panes.map((p) =>
              h(
                'div',
                { key: p.id, className: 'mk-map__pane', style: { flex: p.h + ' 1 0' } },
                h('span', null, PANES[p.type]),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}
/** The last line of the screen. Closed, it shows what just happened. Open, it takes a command and lists what fits. */
function CommandLine({ last, wrong, open, value = '', hints = [], keys = [], onOpen, onChange, onKey, inputRef }) {
  return h(
    'footer',
    { className: 'mk-command' },
    h('span', { className: 'mk-command__mark' }, '>'),
    open
      ? h('input', {
          ref: inputRef,
          value,
          onChange,
          onKeyDown: onKey,
          'aria-label': 'Command',
          autoComplete: 'off',
          spellCheck: false,
        })
      : btn(
          { className: cx('mk-command__last', wrong && 'is-wrong'), 'aria-label': 'Type a command', onClick: onOpen },
          last,
          h('span', { className: 'mk-blink' }, '_'),
        ),
    !open && keys.map((k) => h(KeyHint, { key: k.k, ...k })),
    open &&
      hints.length > 0 &&
      h(Menu, {
        className: 'mk-command__list',
        role: 'listbox',
        label: 'Commands',
        first: '34ch',
        row: 27,
        items: hints,
      }),
  )
}

/* ---------- the chain ---------- */
/** The place between two blocks: press to add one, or drop a block on it. */
function Slot({ id, hot, narrow, onOpen }) {
  return btn(
    {
      'data-slot': id,
      'aria-label': 'Add a block here',
      className: cx('mk-slot', narrow && 'mk-slot--narrow', hot && 'is-hot'),
      onClick: onOpen,
    },
    '+',
  )
}
const Power = ({ on, name, onClick }) =>
  btn(
    { className: cx('mk-power', on && 'is-on'), 'aria-label': `Turn ${name} ${on ? 'off' : 'on'}`, onClick },
    h('span'),
  )
const Lock = () => h('span', { className: 'mk-block__lock', title: 'Locked: meek leaves it alone' }, '錠')
const blockLabel = (p) => p.label || `${p.name}, ${p.value}${p.on === false ? ', off' : ''}`,
  blockState = (p) => cx(p.on === false && 'is-off', p.chosen && 'is-chosen', p.dragging && 'is-dragging')
function Block(p) {
  const { name, jp, value, on = true, chosen, locked, paint, onPick, onPower, onGrab } = p
  return h(
    'div',
    { className: cx('mk-block', blockState(p)), onPointerDown: onGrab },
    h(
      'div',
      { className: 'mk-block__frame' },
      h(
        'div',
        { className: 'mk-block__bar' },
        btn(
          { className: 'mk-block__name', 'aria-label': blockLabel(p), 'aria-pressed': !!chosen, onClick: onPick },
          name,
        ),
        locked && h(Lock),
        h(Power, { on, name, onClick: onPower }),
      ),
      h(
        'div',
        { className: 'mk-block__body' },
        h(Picture, { paint, small: true }),
        h('div', { className: 'mk-block__foot' }, h('div', null, h(Jp, null, jp), h('span', null, value))),
      ),
    ),
  )
}
/** A block inside a lane: name and setting only. */
function MiniBlock(p) {
  return h(
    'div',
    { className: cx('mk-mini', blockState(p)), onPointerDown: p.onGrab },
    btn(
      { className: 'mk-mini__name', 'aria-label': blockLabel(p), 'aria-pressed': !!p.chosen, onClick: p.onPick },
      p.name,
    ),
    h('span', { className: 'mk-mini__value' }, p.value),
  )
}
/** Two lanes side by side, each with its own level. */
function Split(p) {
  return h(
    'div',
    { className: cx('mk-split', blockState(p)) },
    h(
      'div',
      { className: 'mk-split__bar' },
      btn({ className: 'mk-block__name', 'aria-label': blockLabel(p), onClick: p.onPick }, p.name),
      h(Jp, null, p.jp),
      h(Power, { on: p.on !== false, name: p.name, onClick: p.onPower }),
    ),
    p.lanes.map((l, i) =>
      h(
        'div',
        { key: i, className: 'mk-lane' },
        btn({ className: 'mk-lane__level', 'aria-label': 'Level of this lane', onPointerDown: l.onLevel }, l.level),
        !l.blocks.length && h('span', { className: 'mk-lane__dry' }, 'dry voice, untouched'),
        l.blocks.map((b) => h(Fragment, { key: b.id || b.name }, h(Slot, b.slot), h(MiniBlock, b))),
        h(Slot, l.end),
      ),
    ),
  )
}
/** The whole signal path: blocks in a row, then what runs beside it, then the fader. */
function Chain({ blocks, end, sends = [], sendEnd, fader }) {
  return h(
    'div',
    { className: 'mk-chain' },
    blocks.map((b) => h(Fragment, { key: b.id || b.name }, h(Slot, b.slot), h(b.lanes ? Split : Block, b))),
    h(Slot, end),
    h('span', { className: 'mk-chain__to', 'aria-hidden': true }, '>'),
    sends.map((b) => h(Fragment, { key: b.id || b.name }, h(Slot, { ...b.slot, narrow: true }), h(Block, b))),
    h(Slot, sendEnd),
    h('span', { className: 'mk-chain__sum', 'aria-hidden': true }, '='),
    fader && h(Block, fader),
    h('span', { className: 'mk-chain__rest' }),
  )
}
/** The chain as one line of text. Every word is a block, every mark between two is a place to add one. */
function Pipe({ words }) {
  return h(
    'div',
    { className: 'mk-pipe' },
    h('span', { className: 'mk-pipe__end' }, 'vocal'),
    words.map((w, i) =>
      h(
        Fragment,
        { key: i },
        btn(
          {
            className: cx('mk-pipe__mark', w.slot?.hot && 'is-hot'),
            'data-slot': w.slot?.id,
            'aria-label': 'Add a block here',
            onClick: w.slot?.onOpen,
          },
          w.mark,
        ),
        btn(
          {
            className: cx('mk-pipe__word', w.chosen && 'is-chosen', w.on === false && 'is-off'),
            'aria-pressed': !!w.chosen,
            onClick: w.onPick,
          },
          h('span', { className: 'mk-pipe__name' }, w.name),
          h('span', { className: 'mk-pipe__note' }, w.note),
        ),
      ),
    ),
    h('span', { className: 'mk-pipe__end' }, '= mix'),
  )
}
/** A kind of block, on the shelf. */
function BlockTile({ name, title, jp, about, count, paint, onAdd }) {
  return btn(
    { className: 'mk-tile', 'aria-label': 'Add ' + title, onClick: onAdd },
    h(
      'span',
      { className: 'mk-tile__frame' },
      h('span', { className: 'mk-tile__bar' }, h('span', { className: 'mk-label' }, name), h('span', null, count)),
      h(
        'span',
        { className: 'mk-tile__body' },
        h(Picture, { paint, small: true }),
        h('span', null, h(Jp, null, jp), ' ', title),
        h('span', { className: 'mk-tile__about' }, about),
      ),
    ),
  )
}

/* ---------- one block, open ---------- */
/** The big picture of a block, with what you can drag on it: numbered points, a level flag, a time flag. */
/** The legend steps aside when a flag is dragged up to it. */
const beside = (y) => (y == null ? '8px' : `clamp(8px, (38px - ${100 * y}cqh) * 99, 8ch + 26px)`)
function Plot({
  paint,
  label,
  legend = ['original', 'you'],
  tip,
  axis = [],
  points = [],
  levels = [],
  times = [],
  onAdd,
}) {
  return h(
    'div',
    { className: 'mk-plot', onDoubleClick: onAdd },
    h(Picture, { paint, label }),
    h(
      'div',
      { className: 'mk-plot__key', style: { left: beside(levels[0]?.y) } },
      tip
        ? h('span', null, tip)
        : h(
            Fragment,
            null,
            h('span', { className: 'is-original' }, legend[0]),
            h('span', { className: 'is-you' }, legend[1]),
            legend[2] && h('span', null, legend[2]),
          ),
    ),
    axis.map((a) => h('span', { key: a.at, className: 'mk-plot__axis', style: { left: pct(a.at) } }, a.label)),
    points.map((p) => h(Point, { key: p.n, ...p })),
    levels.map((m) =>
      btn(
        {
          key: m.label,
          className: 'mk-plot__level',
          style: { top: pct(m.y) },
          'aria-label': 'Threshold, drag up or down',
          onPointerDown: m.onGrab,
        },
        m.label,
      ),
    ),
    times.map((m) =>
      btn(
        {
          key: 'time',
          className: 'mk-plot__time',
          style: { left: pct(m.x) },
          'aria-label': 'Drag left or right',
          onPointerDown: m.onGrab,
        },
        h('span', null, m.label),
      ),
    ),
  )
}
function Point({ n, x, y, on = true, chosen, label, onGrab, onWheel, onKey }) {
  const ref = useRef(null)
  useWheel(ref, onWheel)
  return btn(
    {
      ref,
      className: cx('mk-point', chosen && 'is-chosen', !on && 'is-off'),
      style: { left: pct(x), top: pct(y) },
      'aria-label': label || `Band ${n}`,
      onPointerDown: onGrab,
      onKeyDown: onKey,
    },
    h('span', null, n),
  )
}
/** What the block is, and what you can do with it. */
function BlockInfo({ name, jp, title, about, actions }) {
  return h(
    'div',
    { className: 'mk-info' },
    h('div', { className: 'mk-info__name' }, name),
    h(
      'div',
      { className: 'mk-info__about' },
      h('div', { className: 'mk-info__title' }, h(Jp, null, jp), ' ', title),
      h('div', { className: 'mk-info__text' }, about),
    ),
    h('span', { className: 'mk-rest' }),
    actions && h(Menu, { label: 'What to do with this block', columns: 2, items: actions }),
  )
}
/** A dial. `value` and `target` run from 0 to 1, `text` is the value as a person reads it.
 * With `onHold` it is one for a thumb: all of it turns, and its buttons are in `InHand`. */
function Knob({
  label,
  name,
  value = 0,
  text,
  target,
  targetText,
  note,
  onTurn,
  onTake,
  onType,
  onNote,
  onGrab,
  onKey,
  onWheel,
  held,
  onHold,
}) {
  const ref = useRef(null),
    far = target != null && Math.abs(target - value) > 0.012,
    d = dial(value, far ? target : null),
    to = (u) => onTurn?.(clamp(u, 0, 1)),
    hint = far ? 'meek would pick ' + targetText : undefined,
    step = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1 }
  useWheel(ref, onWheel || (onTurn && ((e) => to(value + (e.deltaY < 0 ? 0.015 : -0.015)))))
  const grab = onGrab || ((e) => hold(e, (dx, dy, ev) => to(value + (dx - dy) / (ev.shiftKey ? 900 : 220))))
  const turns = {
    ref,
    role: 'slider',
    tabIndex: 0,
    'aria-label': [name, label].filter(Boolean).join(' '),
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': Math.round(value * 100),
    'aria-valuetext': text,
    title: hint,
    onDoubleClick: onTake,
    onPointerDown: grab,
    onKeyDown:
      onKey ||
      ((e) => {
        if (step[e.key]) {
          e.preventDefault()
          to(value + step[e.key])
        }
      }),
  }
  const thumb = onHold && {
    ...turns,
    title: undefined,
    onDoubleClick: undefined,
    onFocus: onHold,
    onPointerDown: (e) => {
      onHold()
      grab(e)
    },
    onContextMenu: (e) => e.preventDefault(),
  }
  const below = (kind, does, words) =>
    thumb ? h('span', { className: kind }, words) : btn({ className: kind, ...does }, words)
  return h(
    'div',
    { className: cx('mk-knob', thumb && 'mk-knob--thumb', held && 'is-chosen'), ...thumb },
    h('span', { className: 'mk-knob__label' }, label),
    h(
      'div',
      { className: 'mk-knob__dial', ...(thumb ? {} : turns) },
      h(
        'svg',
        { viewBox: '-1 -1 28 28', width: 56, height: 56, shapeRendering: 'crispEdges', 'aria-hidden': true },
        h('path', { d: d.dim, fill: 'var(--line)' }),
        h('path', { d: d.lit, fill: 'var(--you)' }),
        h('path', { d: d.hand, fill: 'var(--ink)' }),
        h('path', { d: d.want, fill: 'var(--original)' }),
      ),
    ),
    below(undefined, { title: 'Type a value', onClick: onType }, text),
    far && below('is-original', { 'aria-label': hint, onClick: onTake }, '→ ' + targetText),
    note && below('is-dim', { onClick: onNote }, note),
  )
}
/** The knob a thumb has hold of. Its number stands here, above the thumb, with everything else that can be done to it. With
 * an empty `targetText` the place stays, or `+` would slide under the thumb that just took the target. */
function InHand({ label, text, targetText, note, onHold, onStep, onType, onTake, onNote }) {
  return h(
    'div',
    { className: 'mk-hand', role: 'group', 'aria-label': label + ', in hand', onClickCapture: onHold },
    btn({ 'aria-label': label + ', a little less', onClick: () => onStep?.(-1) }, '-'),
    btn(
      { className: 'mk-hand__value', 'aria-label': `Type a value for ${label}, now ${text}`, onClick: onType },
      h('span', { className: 'is-dim' }, label),
      h('span', { className: 'mk-hand__number' }, text),
    ),
    btn({ 'aria-label': label + ', a little more', onClick: () => onStep?.(1) }, '+'),
    note && btn({ className: 'mk-hand__note', onClick: onNote }, note),
    targetText === ''
      ? h('span', { className: 'mk-hand__target' })
      : targetText &&
          btn(
            { className: 'mk-hand__target', 'aria-label': 'Take ' + targetText + ', as meek would', onClick: onTake },
            '→ ' + targetText,
          ),
  )
}
const Drag = ({ text, tone, onGrab }) => btn({ className: cx('mk-drag', tone), onPointerDown: onGrab }, text)
/** One band of an EQ: its kind, and three numbers to drag sideways. */
function Band({
  n,
  type,
  types,
  on = true,
  chosen,
  freq,
  gain,
  q,
  dynamic,
  onPick,
  onType,
  onDrop,
  onPower,
  onDynamic,
  grabFreq,
  grabGain,
  grabQ,
}) {
  return h(
    'div',
    { className: cx('mk-band', !on && 'is-off', chosen && 'is-chosen'), onPointerDown: onPick },
    h(
      'div',
      { className: 'mk-band__frame' },
      h(
        'div',
        { className: 'mk-band__bar' },
        h('span', { className: 'mk-label' }, n),
        h(
          'select',
          { 'aria-label': 'Kind of band', value: type, onChange: (e) => onType?.(e.target.value, e) },
          asOptions(types || Object.entries(TYPES).map(([v, label]) => ({ v, label }))),
        ),
        btn(
          { className: 'mk-band__drop', 'aria-label': 'Remove this band', onClick: onDrop },
          h(Icon, { name: 'close' }),
        ),
      ),
      h(
        'div',
        { className: 'mk-band__body' },
        h(
          'div',
          { className: 'mk-band__pair' },
          h(Drag, { text: freq, onGrab: grabFreq }),
          h(Drag, { text: q, tone: 'is-dim', onGrab: grabQ }),
        ),
        h(Drag, { text: gain, tone: 'is-you', onGrab: grabGain }),
        h(
          'div',
          { className: 'mk-band__pair mk-band__pair--left' },
          btn({ className: 'is-dim', onClick: onPower }, on ? 'on' : 'off'),
          btn(
            { className: 'is-dim', title: 'A dynamic band only works when that range gets loud', onClick: onDynamic },
            dynamic ? 'dynamic' : 'static',
          ),
        ),
      ),
    ),
  )
}
/** Everything about one block: picture, name and actions, then its controls. */
function Editor({ plot, info, styles, knobs, addBand, bands }) {
  return h(
    'div',
    { className: 'mk-editor' },
    h('div', { className: 'mk-editor__top' }, h(Plot, plot), info && h(BlockInfo, info)),
    h(
      'div',
      { className: 'mk-editor__bottom' },
      styles && h(Menu, { label: 'Style', row: 25, items: styles, className: 'mk-menu--styles' }),
      !bands &&
        h(
          'div',
          { className: 'mk-knobs' },
          knobs.map((k) => h(Knob, { key: k.label, ...k })),
        ),
      bands && h(Menu, { label: 'Add a band', row: 25, items: addBand, className: 'mk-menu--bands' }),
      bands &&
        h(
          'div',
          { className: 'mk-bands' },
          bands.map((b) => h(Band, { key: b.n, ...b })),
        ),
    ),
  )
}

/* ---------- you against the original ---------- */
/** Each thing meek hears, yours beside the original's. `lean` is how far off, -1 to 1. */
function Readings({ off, rows }) {
  return h(
    'div',
    { className: 'mk-readings' },
    h(
      'div',
      { className: 'mk-readings__head' },
      h('span', { className: 'mk-c-label' }, off),
      h('span', { className: 'mk-c-you is-you' }, 'you'),
      h('span', { className: 'mk-rest' }),
      h('span', { className: 'mk-c-original' }, 'original'),
      h('span', { className: 'mk-c-unit' }),
    ),
    h(
      'div',
      { className: 'mk-readings__rows' },
      rows.map((r) =>
        h(
          'div',
          { key: r.label, className: cx('mk-reading', r.ok && 'is-ok', r.quiet && 'is-quiet') },
          h('span', { className: 'mk-c-label' }, r.label),
          h('span', { className: 'mk-c-you' }, r.yours),
          r.fix
            ? btn({ className: 'mk-reading__fix', onClick: r.onFix }, r.fix)
            : h(
                'span',
                { className: 'mk-lean', 'aria-hidden': true },
                h('span', {
                  style: r.none
                    ? { left: 0, width: '50%' }
                    : {
                        left: (r.lean < 0 ? 50 + 50 * r.lean : 50) + '%',
                        width: Math.max(2, Math.abs(r.lean) * 50) + '%',
                      },
                }),
              ),
          h('span', { className: 'mk-c-original' }, r.theirs),
          h('span', { className: 'mk-c-unit' }, r.unit),
        ),
      ),
    ),
  )
}
/** One block's worth of advice: was, now, and what it buys you. */
function Suggestion({ name, jp, tag, gain, lines, chosen, onPick, onTake, onKeep }) {
  return h(
    'article',
    { className: cx('mk-suggestion', chosen && 'is-chosen') },
    h(
      'div',
      { className: 'mk-suggestion__head' },
      btn(
        { onClick: onPick },
        h('span', { className: 'mk-label is-you' }, name),
        ' ',
        h('span', { className: 'is-dim' }, h(Jp, null, jp), ' ', tag),
      ),
      h('span', null, gain),
    ),
    h(
      'div',
      { className: 'mk-suggestion__lines' },
      lines.map((z, i) =>
        h(
          'div',
          { key: i },
          h('span', { className: 'is-dim' }, z.k),
          h('span', { className: 'is-you' }, z.was),
          h('span', { className: 'is-dim' }, z.arrow ?? (z.was && z.now ? '→' : z.now ? '+' : '-')),
          h('span', { className: 'is-original' }, z.now),
        ),
      ),
    ),
    h(
      'div',
      { className: 'mk-suggestion__foot' },
      btn({ onClick: onTake }, 'take it'),
      btn({ className: 'is-dim', onClick: onKeep }, 'keep mine'),
    ),
  )
}
/** Rows to pick from: a name, a line about it, and a number. */
function Rows({ rows, first = '8ch', tight }) {
  return h(
    'div',
    { className: cx('mk-rows', tight && 'mk-rows--tight') },
    rows.map((r) =>
      btn(
        { key: r.name, title: r.title, onClick: r.onPick },
        h('span', { className: tight ? 'is-dim' : '', style: tight ? undefined : { flex: `0 0 ${first}` } }, r.name),
        h('span', { className: cx('mk-rows__about', !tight && 'is-dim') }, r.about),
        h('span', null, r.value),
      ),
    ),
  )
}
/** A small text file, one mark, one name and the rest per line. */
function Listing({ lines, first, tone = 'you' }) {
  return h(
    'div',
    { className: cx('mk-listing', first && 'mk-listing--table') },
    lines.map((z, i) =>
      h(
        'div',
        { key: i },
        h('span', { className: 'mk-listing__mark is-' + tone }, z.mark),
        first
          ? h(
              Fragment,
              null,
              h('span', { style: { flex: `0 0 ${first}` } }, z.name),
              h('span', { className: 'is-dim' }, z.text),
            )
          : h('span', null, h('span', null, z.name), ' ', h('span', { className: 'is-dim' }, z.text)),
      ),
    ),
  )
}
/** Names on the left, values on the right. */
function Pairs({ rows }) {
  return h(
    'div',
    { className: 'mk-pairs' },
    rows.map((z, i) => h('div', { key: i }, h('span', { className: 'is-dim' }, z.label), h('span', null, z.value))),
  )
}
const FILLS = [
  'transparent',
  'conic-gradient(var(--you) 25%, transparent 0) 0 0 / 6px 6px',
  'conic-gradient(var(--you) 25%, transparent 0 50%, var(--you) 0 75%, transparent 0) 0 0 / 6px 6px',
  'conic-gradient(var(--you) 75%, transparent 0) 0 0 / 6px 6px',
  'var(--you)',
]
/** A table of five shades, woven like the pictures: 0 is nothing, 4 is a lot. */
function Heat({ cols, rows }) {
  return h(
    'div',
    { className: 'mk-heat' },
    h(
      'div',
      { className: 'is-dim' },
      h('span', { className: 'mk-heat__name' }),
      cols.map((c) => h('span', { key: c, className: 'mk-heat__col' }, c)),
    ),
    rows.map((r) =>
      h(
        'div',
        { key: r.name },
        h('span', { className: 'mk-heat__name' }, r.name),
        r.cells.map((n, i) =>
          h('span', {
            key: i,
            className: 'mk-heat__cell',
            role: 'img',
            'aria-label': `${cols[i]}: ${n} of 4`,
            style: { background: FILLS[n] },
          }),
        ),
      ),
    ),
  )
}

/* ---------- the song and the talk ---------- */
/** The whole song: the original above the line, you below it, with levels written over it. */
function Song({ paint, parts, head, lifts = [], onSeek }) {
  return h(
    'div',
    { className: 'mk-song' },
    h(
      'div',
      { className: 'mk-song__parts' },
      parts.map((z, i) => {
        const style = { left: pct(z.from), width: pct(z.to - z.from) }
        return z.onPick
          ? btn({ key: i, 'aria-pressed': !!z.chosen, style, onClick: z.onPick }, z.name)
          : h('span', { key: i, className: cx(z.chosen && 'is-chosen'), style }, z.name)
      }),
    ),
    h(
      'div',
      { className: 'mk-song__wave', onPointerDown: onSeek },
      h(Picture, { paint, label: 'The whole song: the original above, you below' }),
      lifts.map((z, i) =>
        btn(
          {
            key: i,
            className: 'mk-lift',
            'aria-label': z.name,
            style: { left: pct(z.from), width: pct(z.to - z.from), top: pct(z.y) },
            onPointerDown: z.onGrab,
          },
          h('i'),
          h('span', null, z.label),
        ),
      ),
      h('span', { className: 'mk-song__head', 'aria-hidden': true, style: { left: pct(head) } }),
    ),
  )
}
/** Everything you and meek did, as commands and what came of them. */
function Log({ lines, value, placeholder = 'match, comp.1 ratio 3, add drive after comp.2', onChange, onKey, onSend }) {
  const box = useRef(null)
  useLayoutEffect(() => {
    const el = box.current,
      down = () => {
        if (box.current) box.current.scrollTop = 1e6
      }
    down()
    document.fonts?.ready.then(down)
  }, [lines.length])
  return h(
    'div',
    { className: 'mk-log' },
    h(
      'div',
      { ref: box, className: 'mk-log__lines', role: 'log', tabIndex: 0, 'aria-label': 'Everything you and meek did' },
      lines.map((z, i) =>
        h(
          'div',
          { key: i, className: 'is-' + (z.kind || 'command') },
          h('span', { className: 'mk-log__mark' }, { wrong: '!', result: '' }[z.kind] ?? '>'),
          h('span', null, z.text),
        ),
      ),
    ),
    onSend &&
      h(
        'form',
        { onSubmit: onSend },
        h('span', { className: 'mk-log__mark' }, '>'),
        h('input', {
          value,
          placeholder,
          onChange,
          onKeyDown: onKey,
          'aria-label': 'Type a command',
          autoComplete: 'off',
          spellCheck: false,
        }),
      ),
  )
}

/* ---------- looks ---------- */
/** A theme, painted in its own colors. */
function ThemeTile({ name, mood, colors, chosen, onPick, onOver, onOut }) {
  const c = colors || SCHEMES[name]
  return btn(
    {
      className: cx('mk-theme', chosen && 'is-chosen'),
      'aria-pressed': !!chosen,
      title: mood,
      style: { background: c.bg, color: c.ink, borderColor: c.line },
      onClick: onPick,
      onMouseEnter: onOver,
      onMouseLeave: onOut,
    },
    h('span', null, name),
    h(
      'span',
      { className: 'mk-theme__three', 'aria-hidden': true },
      h('i', { style: { background: c.bar } }),
      h('i', { style: { background: c.you } }),
      h('i', { style: { background: c.orig } }),
    ),
  )
}
/** Two faces, shown in a slice of the screen they are for: a title bar and a reading. */
function TypeTile({ name, mood, faces, chosen, onPick, onOver, onOut }) {
  return btn(
    {
      className: cx('mk-type', chosen && 'is-chosen'),
      'aria-pressed': !!chosen,
      title: mood,
      style: faceVars(faces || PAIRS[name]),
      onClick: onPick,
      onMouseEnter: onOver,
      onMouseLeave: onOut,
    },
    h(
      'span',
      { className: 'mk-type__frame' },
      h('span', { className: 'mk-type__bar' }, name),
      h(
        'span',
        { className: 'mk-type__body' },
        h('span', { className: 'is-you' }, '-24.6 dB'),
        h('span', null, 'fet 4:1'),
      ),
    ),
  )
}
/** One color of a theme: pick it, type it, see if it can be read. */
function ColorRow({ label, color, text = color, note, dim, alike, chosen, onPick, onType, onDone, onFix }) {
  return h(
    'div',
    { className: cx('mk-color', chosen && 'is-chosen') },
    btn(
      { className: 'mk-color__name', 'aria-pressed': !!chosen, onClick: onPick },
      h('i', { 'aria-hidden': true, style: { background: color } }),
      label,
    ),
    h('input', {
      value: text,
      'aria-label': `${label} color as text`,
      spellCheck: false,
      autoComplete: 'off',
      onChange: onType,
      onBlur: onDone,
      readOnly: !onType,
    }),
    dim
      ? btn(
          {
            className: 'mk-color__fix',
            title: 'Too close to its background to read. Press to fix it.',
            onClick: onFix,
          },
          'fix',
        )
      : h(
          'span',
          {
            className: cx('mk-color__note', alike && 'is-you'),
            title: alike
              ? 'Too close to your own color to tell the two apart'
              : 'Contrast with what it sits on. 4.5:1 or more is easy to read.',
          },
          alike ? 'alike' : note,
        ),
  )
}
/** A board of small lamps to pick a color from: hue across, light downwards, and a row for how strong. `color` is { h, s, l }. */
function Lamps({ color, name = 'this color', onPick }) {
  const at = (e, el) => {
      const q = el.getBoundingClientRect()
      return [clamp((e.clientX - q.left) / q.width, 0, 0.999), clamp((e.clientY - q.top) / q.height, 0, 1)]
    },
    drag = (read) => (e) => {
      const el = e.currentTarget,
        go = (ev) => onPick?.({ ...color, ...read(...at(ev, el)) })
      go(e)
      hold(e, (dx, dy, ev) => go(ev))
    }
  const keys = (map) => (e) => {
    const x = map[e.key]
    if (x) {
      e.preventDefault()
      e.stopPropagation()
      onPick?.({ ...color, ...x })
    }
  }
  return h(
    'div',
    { className: 'mk-lamps' },
    h(
      'div',
      {
        className: 'mk-lamps__board',
        role: 'slider',
        tabIndex: 0,
        'aria-label': `Color of ${name}: left and right for the hue, up and down for the lightness`,
        'aria-valuenow': Math.round(color.h),
        'aria-valuemin': 0,
        'aria-valuemax': 360,
        'aria-valuetext': fromHsl(color),
        onPointerDown: drag((x, y) => ({ h: x * 360, l: 1 - y })),
        onKeyDown: keys({
          ArrowLeft: { h: (color.h + 355) % 360 },
          ArrowRight: { h: (color.h + 5) % 360 },
          ArrowUp: { l: clamp(color.l + 0.02, 0, 1) },
          ArrowDown: { l: clamp(color.l - 0.02, 0, 1) },
        }),
      },
      h(Picture, { raw: true, paint: (el) => paintLamps(el, color, 36, 12) }),
      h('span', {
        className: 'mk-lamps__spot',
        'aria-hidden': true,
        style: { left: pct(color.h / 360), top: pct(1 - color.l) },
      }),
    ),
    h(
      'div',
      {
        className: 'mk-lamps__strip',
        role: 'slider',
        tabIndex: 0,
        'aria-label': 'How strong the color is',
        'aria-valuenow': Math.round(color.s * 100),
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        onPointerDown: drag((x) => ({ s: x })),
        onKeyDown: keys({
          ArrowLeft: { s: clamp(color.s - 0.04, 0, 1) },
          ArrowRight: { s: clamp(color.s + 0.04, 0, 1) },
        }),
      },
      h(Picture, { raw: true, paint: (el) => paintLamps(el, color, 24, 1) }),
      h('span', { className: 'mk-lamps__mark', 'aria-hidden': true, style: { left: pct(color.s) } }),
    ),
  )
}
