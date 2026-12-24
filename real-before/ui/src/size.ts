import { type Ref, onBeforeUnmount, onMounted, ref } from 'vue'

/** An element's size in real pixels, so that text in pictures never shrinks with them. */
export function useSize(el: Ref<Element | null>) {
  const size = ref({ w: 0, h: 0 })
  const watcher = new ResizeObserver(([entry]) => {
    if (entry) size.value = { w: Math.round(entry.contentRect.width), h: Math.round(entry.contentRect.height) }
  })
  onMounted(() => {
    if (el.value) watcher.observe(el.value)
  })
  onBeforeUnmount(() => watcher.disconnect())
  return size
}
