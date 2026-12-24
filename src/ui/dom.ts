type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string };
/** Create an element. `on…` props become listeners, `data-t` marks text for translation. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (props)
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v as string;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'html') e.innerHTML = v as string;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
  for (const c of kids) if (c) e.append(c);
  return e;
}
export const show = (e: HTMLElement, on: boolean) => {
  e.classList.toggle('on', on);
  e.toggleAttribute('inert', !on);
};
export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
