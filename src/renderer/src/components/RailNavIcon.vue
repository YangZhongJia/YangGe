<script setup lang="ts">
// Local Lucide 0.468.0 artwork; see build/licenses/navigation-icons.txt.
// Keep these navigation glyphs separate from the smaller in-content icon family.
withDefaults(
  defineProps<{
    name: 'chat' | 'contacts' | 'cabinet' | 'settings' | 'agent' | 'tasks' | 'ai' | 'record' | 'forum' | 'toolbox'
    size?: number
  }>(),
  { size: 28 }
)
</script>

<template>
  <svg
    class="rail-icon"
    :data-icon="name"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <!-- lucide: message-circle; original geometry, optical stroke weight set on the root. -->
    <g v-if="name === 'chat'">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </g>
    <!-- lucide: users; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'contacts'">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </g>
    <!-- lucide: package-2; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'cabinet'">
      <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" />
      <path d="m3 9 2.45-4.9A2 2 0 0 1 7.24 3h9.52a2 2 0 0 1 1.8 1.1L21 9" />
      <path d="M12 3v6" />
    </g>
    <!-- lucide: bot; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'agent'">
      <path d="M12 8V4H8" />
      <rect width="16" height="12" x="4" y="8" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </g>
    <!-- Grove forum: two conifers side by side, left tall and right short. -->
    <g v-else-if="name === 'forum'">
      <path d="M8.2 4 4.4 10.6h7.6L8.2 4Z" />
      <path d="M8.2 8.8 5 14.2h6.4L8.2 8.8Z" />
      <path d="M8.2 14.2V20" />
      <path d="M16.8 8.4 13.8 14h6L16.8 8.4Z" />
      <path d="M16.8 12.6 14.2 17h5.2L16.8 12.6Z" />
      <path d="M16.8 17v3" />
    </g>
    <!-- Toolbox: a chest with a lid seam and a centre latch. -->
    <g v-else-if="name === 'toolbox'">
      <rect x="3.6" y="8.4" width="16.8" height="11" rx="2.2" />
      <path d="M3.6 12.2h16.8" />
      <path d="M9.4 8.4V6.6c0-.7.6-1.3 1.3-1.3h2.6c.7 0 1.3.6 1.3 1.3v1.8" />
      <path d="M11.2 12.2v2.6h1.6v-2.6" />
    </g>
    <!-- AI programming: symmetrical chip mark, visually centered in the rail button. -->
    <g v-else-if="name === 'ai'">
      <rect x="4.5" y="4.5" width="15" height="15" rx="4" />
      <path d="M8.4 15.2 10.2 9l1.8 6.2" />
      <path d="M9 13.4h2.4" />
      <path d="M15 9v6.2" />
      <path d="M19.5 10.5H21M19.5 13.5H21M3 10.5h1.5M3 13.5h1.5" />
    </g>
    <!-- lucide: monitor-play; recording tool. -->
    <g v-else-if="name === 'record'">
      <rect x="3" y="5" width="13" height="14" rx="2" />
      <path d="m16 10 5-3v10l-5-3" />
      <path d="M8 9.5v5" />
      <path d="M10.5 12 8 9.5M10.5 12 8 14.5" />
    </g>
    <!-- lucide: list-checks; local geometry for the task records entry. -->
    <g v-else-if="name === 'tasks'">
      <path d="m3 17 2 2 4-4" />
      <path d="m3 7 2 2 4-4" />
      <path d="M13 6h8" />
      <path d="M13 12h8" />
      <path d="M13 18h8" />
    </g>
    <!-- lucide: settings; original geometry, optical stroke weight set on the root. -->
    <g v-else-if="name === 'settings'">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  </svg>
</template>

<style scoped>
.rail-icon {
  display: block;
  flex-shrink: 0;
  pointer-events: none;
}
</style>
