<script lang="ts">
  import Tabs from "$lib/ui/Tabs.svelte";

  type Props = { items: { href: string; label: string }[]; active: string; ariaLabel: string };
  let { items, active, ariaLabel }: Props = $props();

  let strip: HTMLDivElement;
  let moreBefore = $state(false);
  let moreAfter = $state(false);

  const EDGE_TOLERANCE_PX = 1;

  function measure() {
    moreBefore = strip.scrollLeft > EDGE_TOLERANCE_PX;
    moreAfter = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - EDGE_TOLERANCE_PX;
  }

  // The tabs are wider than the screen on a phone: the current one is brought into view, and a fade at each edge with more behind it says that the strip scrolls.
  $effect(() => {
    const current = strip.querySelector<HTMLElement>('[aria-current="page"]');
    if (current) {
      const offset = current.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - current.offsetWidth) / 2;
      strip.scrollTo({ left: strip.scrollLeft + offset });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  });
</script>

<div
  bind:this={strip}
  onscroll={measure}
  class="strip -mx-7 mb-5 overflow-x-auto px-7 [&>nav]:mb-0 [&>nav]:min-w-max [&_a]:min-w-11 [&_a]:justify-center [&_a]:py-3"
  data-more-before={moreBefore}
  data-more-after={moreAfter}
>
  <Tabs {items} {active} {ariaLabel} />
</div>

<style>
  .strip {
    --fade: 2.5rem;
    mask-image: linear-gradient(to right, transparent 0, #000 var(--fade-before, 0px), #000 calc(100% - var(--fade-after, 0px)), transparent 100%);
  }
  .strip[data-more-before="true"] {
    --fade-before: var(--fade);
  }
  .strip[data-more-after="true"] {
    --fade-after: var(--fade);
  }
</style>
