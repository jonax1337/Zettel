<script lang="ts">
  import type { Snippet } from "svelte";
  import Brand from "./Brand.svelte";
  import ThemeMenu from "./ThemeMenu.svelte";

  type Props = {
    /** The page's name next to the mark: "Servereinrichtung", "Serververwaltung". */
    label: string;
    /** Right of the theme menu: "Abmelden". */
    actions?: Snippet;
    children: Snippet;
  };
  let { label, actions, children }: Props = $props();
</script>

<div class="flex min-h-full flex-col bg-background text-foreground">
  <header class="bg-sidebar text-sidebar-foreground">
    <div class="mx-auto flex h-14 max-w-[880px] items-center gap-3 px-5 sm:px-7">
      <Brand {label} />
      <div class="ml-auto flex items-center gap-1">
        <ThemeMenu />
        {@render actions?.()}
      </div>
    </div>
  </header>
  <main class="mx-auto w-full max-w-[880px] flex-1 px-5 pt-8 pb-16 sm:px-7">{@render children()}</main>
</div>
