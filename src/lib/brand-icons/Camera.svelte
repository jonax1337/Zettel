<script lang="ts">
  import BrandIcon from "./BrandIcon.svelte";
  import { CameraNode } from "./nodes";
  import type { IconProps } from "./types";

  let props: IconProps = $props();
</script>

<BrandIcon {...props} nodes={CameraNode} iconName="Camera" />
