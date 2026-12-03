<script lang="ts">
  import type { IconPaths, IconProps } from "./types";

  let {
    nodes,
    iconName,
    size = 24,
    color = "currentColor",
    filled = false,
    class: className,
    title,
    children,
    ...rest
  }: IconProps & { nodes: IconPaths; iconName: string } = $props();

  const labelled = $derived(
    Boolean(title || rest["aria-label"] || rest["aria-labelledby"]),
  );
</script>

<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="0 0 256 256"
  fill={color}
  color={color}
  class={["zettel-icon", className]}
  data-icon={iconName}
  data-filled={filled ? "" : undefined}
  aria-hidden={labelled ? undefined : true}
  role={labelled ? "img" : undefined}
  {...rest}
>
  {#if title}
    <title>{title}</title>
  {/if}
  {#each filled ? nodes.fill : nodes.regular as d}
    <path {d} />
  {/each}
  {#if children}
    {@render children()}
  {/if}
</svg>
