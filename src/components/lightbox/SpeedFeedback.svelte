<script lang="ts">
  import Lock from '~icons/mdi/lock'

  let { progress, confirmed, resetting }: { progress: number; confirmed: boolean; resetting: boolean } = $props()
</script>

<div class="badge rm-glass rm-hud" class:confirmed role="status"
  aria-label={resetting ? '已恢复 1×' : confirmed ? '已锁定 2×' : progress === 1 ? '2× 松手锁定' : '2× 下滑锁定'}>
  <svg class="ring" viewBox="0 0 40 40" aria-hidden="true">
    <circle cx="20" cy="20" r="19" pathLength="100" stroke-dasharray="100"
      stroke-dashoffset={confirmed ? 0 : 100 * (1 - progress)} />
  </svg>
  <span class="lock"><Lock /></span>
  <span class="rate">{resetting ? 1 : 2}x</span>
</div>

<style>
  .badge {
    position: relative;
    width: var(--float-face);
    height: var(--float-face);
    display: grid;
    place-items: center;
    border-radius: 999px;
    color: var(--foreground-color);
    font: 750 15px/1 var(--font-sans);
    letter-spacing: -0.5px;
    user-select: none;
  }
  .badge > * { grid-area: 1 / 1; }
  .ring {
    width: var(--float-face);
    height: var(--float-face);
    transform: rotate(-90deg);
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }
  .lock {
    display: flex;
    :global(svg) { width: var(--icon-small); height: var(--icon-small); }
    opacity: 0;
    transform: translateX(-8px) scale(0.5);
  }
  .confirmed { width: 68px; }
  .confirmed .ring { opacity: 0; }
  .confirmed .lock { opacity: 1; transform: translateX(-11px); }
  .confirmed .rate { transform: translateX(11px); }

  @media (prefers-reduced-motion: no-preference) {
    .badge {
      animation: appear 140ms ease-out;
      transition: width 230ms cubic-bezier(.2, .8, .25, 1.15);
    }
    .ring { transition: opacity 100ms ease-out; }
    .lock { transition: opacity 120ms 50ms, transform 190ms 30ms ease-out; }
    .rate { transition: transform 200ms ease-out; }
  }
  @keyframes appear {
    from { opacity: 0; transform: scale(.82); }
  }
</style>
