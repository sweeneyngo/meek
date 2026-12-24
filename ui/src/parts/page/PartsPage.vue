<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { FIRST, cssOf, wear } from '../wear'
import Logo from '../Logo.vue'
import { PARTS } from '../library'
import { THEMES, themeOf } from '../themes'
import ThemeTile from '../ThemeTile.vue'
import TypeTile from '../TypeTile.vue'
import { PAIRS, pairOf } from '../typefaces'
import DrawingBoard from './DrawingBoard.vue'
import { kept } from './kept'

const SOURCE = 'https://github.com/sweeneyngo/meek/blob/master/ui/src/parts'
const START = 'row\n  pane your drawing\n    words hear original [you] dry\n    button match\n    picture words\n  pane add a block\n    menu blocks: comp evens out words, [deess] softens s and t, gate closes between words\nnote Pick something, or change the lines.'

/** The guides on the same site wear the same theme. */
const theme = kept('meek guides theme', FIRST.theme, (name) => themeOf(name) !== undefined)
const faces = kept('meek faces', FIRST.faces, (name) => pairOf(name) !== undefined)
const drawing = kept('meek drawing', START, (text) => text.trim() !== '')
const starts = ref(new Map([...PARTS].map(([word, { start }]) => [word, start])))

wear(() => ({ theme: theme.value }))
watchEffect(() => {
  for (const [name, value] of Object.entries(cssOf({ theme: theme.value, faces: faces.value }))) document.documentElement.style.setProperty(name, value)
})
</script>

<template>
  <header>
    <a class="home" href="../"><Logo is-named /></a>
    <nav aria-label="On this page">
      <a href="#draw">draw</a><a href="#themes">themes</a><a href="#typefaces">typefaces</a><a href="#parts">parts</a>
    </nav>
    <a href="../guides/">guides</a>
  </header>
  <main>
    <section id="draw">
      <h1>Parts <span class="jp" lang="ja">部品</span></h1>
      <p>Meek’s new look, piece by piece. A drawing is a few lines: type them, or change the drawing by hand.</p>
      <DrawingBoard v-model="drawing" name="your drawing" />
    </section>
    <section id="themes">
      <h2>Themes</h2>
      <div class="tiles">
        <ThemeTile v-for="{ name } in THEMES" :key="name" :theme="name" :model-value="theme === name" @update:model-value="theme = name" />
      </div>
    </section>
    <section id="typefaces">
      <h2>Typefaces</h2>
      <div class="tiles faces">
        <TypeTile v-for="{ name } in PAIRS" :key="name" :faces="name" :model-value="faces === name" @update:model-value="faces = name" />
      </div>
      <p>All of them come with meek. <a href="./typefaces.txt">Who made them, and their licenses</a></p>
    </section>
    <section id="parts">
      <h2>The parts so far</h2>
      <article v-for="[word, part] in PARTS" :id="word" :key="word">
        <h3>{{ part.name }}</h3>
        <p>{{ part.about }} <a :href="`${SOURCE}/${part.name}.vue`">code</a></p>
        <DrawingBoard :model-value="starts.get(word) ?? ''" :name="part.name" @update:model-value="(text) => starts.set(word, text)" />
      </article>
    </section>
  </main>
</template>

<style scoped>
/* Whatever the page scrolls to, by a link or by keyboard, stops below the header. */
:global(html) {
  scroll-padding-top: 60px;
}
header {
  position: sticky;
  top: 0;
  z-index: 8;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-16);
  min-height: 44px;
  padding: 0 max(var(--space-16), calc(50vw - 604px));
  border-bottom: var(--edge) solid var(--line);
  background: var(--bg);
}
nav {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-12);
}
a {
  color: var(--ink);
  text-decoration: none;
}
p a,
nav a:hover,
header > a:hover {
  box-shadow: inset 0 calc(-1 * var(--edge)) 0 var(--line);
}
/* On a phone the star is enough. */
@media (max-width: 480px) {
  .home :deep(span[aria-hidden]) {
    display: none;
  }
}
main {
  max-width: 1240px;
  margin: 0 auto;
  padding: 32px var(--space-16) 96px;
}
section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-10);
  padding-bottom: 40px;
}
h1 {
  font: var(--title-weight) 32px/36px var(--title-font);
  text-transform: uppercase;
}
h2 {
  font: var(--title-weight) var(--title-width) var(--title-size) / 22px var(--title-font);
  text-transform: uppercase;
}
.jp {
  font: 16px/20px var(--jp-font);
  color: var(--dim);
}
p {
  color: var(--dim);
}
article {
  display: grid;
  gap: var(--space-6);
  padding: var(--space-12) 0;
  border-top: var(--edge) solid var(--line);
}
.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: var(--space-8);
}
.faces {
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--space-10);
}
</style>
