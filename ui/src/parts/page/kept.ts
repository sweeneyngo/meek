import { type Ref, ref, watch } from 'vue'

/** A choice that is still there after a reload, where the browser allows it. */
export function kept(key: string, first: string, fits: (value: string) => boolean = () => true): Ref<string> {
  let was: string | null = null
  try {
    was = localStorage.getItem(key)
  } catch {
    // Some private windows keep nothing.
  }
  const now = ref(was !== null && fits(was) ? was : first)
  watch(now, (value) => {
    try {
      localStorage.setItem(key, value)
    } catch {
      // The same.
    }
  })
  return now
}
