import { css } from '@vandeurenglenn/lite'

export const shellStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    --custom-top-app-bar-height: var(--cadle-header-height);
  }

  .app-notices {
    position: fixed;
    z-index: 20000;
    right: 20px;
    bottom: 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(560px, calc(100vw - 40px));
  }

  .app-notice {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 12px;
    box-sizing: border-box;
    padding: 14px;
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: 16px;
    color: var(--md-sys-color-on-surface);
    background: var(--md-sys-color-surface-container-high);
    box-shadow: var(--cadle-elevation-3);
  }

  .drive-auth-notice custom-icon { color: var(--md-sys-color-error); }
  .update-notice { grid-template-columns: auto minmax(0, 1fr) auto; }
  .update-notice custom-icon { color: var(--md-sys-color-primary); }
  .app-notice strong, .app-notice span { display: block; }
  .app-notice span { margin-top: 3px; color: var(--md-sys-color-on-surface-variant); font-size: 13px; }
  .app-notice [role="alert"] { color: var(--md-sys-color-error); }
  .app-notice button { min-height: 36px; padding: 0 14px; border: 0; border-radius: 999px; color: var(--md-sys-color-on-primary); background: var(--md-sys-color-primary); font: inherit; font-weight: 650; cursor: pointer; }
  .app-notice button:disabled { opacity: 0.6; cursor: wait; }
  .app-notice button:focus-visible { outline: none; box-shadow: var(--cadle-focus-ring); }
  .drive-auth-notice .notice-close { width: 36px; padding: 0; color: var(--md-sys-color-on-surface-variant); background: transparent; font-size: 22px; }

  @media (max-width: 640px) {
    .app-notices { left: 12px; right: 12px; bottom: 12px; width: auto; }
    .app-notice { grid-template-columns: auto minmax(0, 1fr) auto; }
    .app-notice > button:not(.notice-close) { grid-column: 1 / -1; }
    .drive-auth-notice .notice-close { grid-column: 3; grid-row: 1; }
  }

  .route-only {
    display: flex;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    background: var(--md-sys-color-background);
  }

  .shell-frame {
    isolation: isolate;
    display: grid;
    grid-template-rows: minmax(0, 1fr) var(--cadle-status-bar, 28px);
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .layout {
    --cadle-header-height: 48px;
    --cadle-navigation-font: 550 13px/18px var(--cadle-font-sans);
    --drawer-min-width: var(--cadle-rail-left, 224px);
    --drawer-width: max(var(--drawer-min-width), min(var(--drawer-user-width, var(--drawer-min-width)), calc(100% - 320px)));
    display: grid;
    grid-template-columns:
      var(--drawer-width)
      minmax(0, 1fr);
    grid-template-rows: 1fr;
    width: 100%;
    height: 100%;
    min-height: 0;
    position: relative;
  }

  .layout[data-circuit-schedule='true'] {
    grid-template-columns: var(--drawer-width) minmax(0, 1fr);
  }

  .left-rail,
  .right-rail {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--md-sys-color-background);
  }

  /* Inner panes still scroll, but the rail itself stays overflow:visible
     so floating menus (project-actions File/Help dropdown, context menus)
     can escape the rail rectangle. */
  .left-rail project-pane,
  .right-rail object-pane {
    overflow: hidden;
  }

  .left-rail {
    position: relative;
    border-right: 1px solid var(--md-sys-color-outline-variant);
  }

  .drawer-resize-handle {
    position: absolute;
    z-index: 10040;
    top: 0;
    right: -6px;
    bottom: 0;
    width: 12px;
    cursor: col-resize;
    touch-action: none;
  }

  .drawer-resize-handle::after {
    content: '';
    position: absolute;
    top: calc(50% - 24px);
    left: 5px;
    width: 2px;
    height: 48px;
    border-radius: 2px;
    background: var(--md-sys-color-outline);
    opacity: 0.6;
  }

  .drawer-resize-handle:hover::after,
  .drawer-resize-handle:focus-visible::after {
    background: var(--md-sys-color-primary);
    opacity: 1;
  }

  .drawer-resize-handle:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }

  cadle-header project-actions {
    width: 100%;
  }

  .right-rail {
    box-sizing: border-box;
    position: absolute;
    z-index: 10025;
    top: calc(var(--cadle-editor-header-height, 92px) + var(--cadle-space-3));
    right: var(--cadle-space-3);
    bottom: var(--cadle-space-3);
    width: min(var(--cadle-rail-right, 288px), calc(100% - var(--drawer-width) - 48px));
    overflow: hidden;
    visibility: hidden;
    opacity: 0;
    transform: translateX(16px);
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: 18px;
    background: var(--md-sys-color-background);
    box-shadow: var(--cadle-elevation-3);
    transition:
      opacity var(--cadle-motion-fast),
      transform var(--cadle-motion-standard),
      visibility 0s linear var(--cadle-motion-standard);
  }

  .right-rail[data-open='true'] {
    visibility: visible;
    opacity: 1;
    transform: translateX(0);
    transition-delay: 0s;
  }

  .object-inspector-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: var(--cadle-header-height);
    padding: 0 var(--cadle-space-2) 0 var(--cadle-space-3);
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
    background: var(--md-sys-color-background);
  }

  .object-inspector-header strong {
    font: var(--md-sys-typescale-title-small);
  }

  .object-inspector-header button,
  .object-action-rail button {
    appearance: none;
    display: grid;
    place-items: center;
    width: var(--cadle-control-height);
    height: var(--cadle-control-height);
    padding: 0;
    border: 0;
    border-radius: 50%;
    color: var(--md-sys-color-on-surface);
    background: transparent;
    cursor: pointer;
  }

  .object-inspector-header button:hover,
  .object-action-rail button:hover {
    background: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);
  }

  .object-inspector-header button:focus-visible,
  .object-action-rail button:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }

  .object-action-rail {
    position: absolute;
    z-index: 10024;
    top: calc(var(--cadle-editor-header-height, 92px) + var(--cadle-space-3));
    right: var(--cadle-space-3);
    display: grid;
    gap: var(--cadle-space-1);
    padding: var(--cadle-space-1);
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: 18px;
    background: var(--md-sys-color-background);
    box-shadow: var(--cadle-glass-shadow);
    transition: right var(--cadle-motion-standard);
  }

  .object-action-rail[data-inspector-open='true'] {
    right: calc(var(--cadle-rail-right, 288px) + var(--cadle-space-5));
  }

  .object-action-rail button {
    --custom-icon-color: currentColor;
    position: relative;
  }

  .object-action-rail button[aria-expanded='true'] {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
  }

  .object-action-rail button:disabled {
    opacity: 0.38;
    cursor: default;
  }

  .selection-badge {
    position: absolute;
    top: 2px;
    right: 2px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--md-sys-color-primary);
    color: var(--md-sys-color-on-primary);
    font: var(--md-sys-typescale-label-small);
    line-height: 16px;
  }

  .center-stage {
    background: var(--cadle-canvas-surface);
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    position: relative;
  }

  .editor-header {
    container: editor / inline-size;
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    background: var(--md-sys-color-background);
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
    z-index: 10030;
  }

  .editor-context-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: var(--cadle-header-height);
    padding: 0 12px;
    box-sizing: border-box;
    border-bottom: 1px solid color-mix(in srgb, var(--md-sys-color-outline-variant) 65%, transparent);
  }

  .drawing-context {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1 1 auto;
    min-width: 0;
    font: var(--cadle-navigation-font);
  }
  .drawing-project {
    min-width: 0;
    max-width: 30%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--md-sys-color-on-surface-variant);
  }
  .context-separator { color: var(--md-sys-color-outline); }
  .drawing-title {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 700 16px/21px var(--cadle-font-sans);
    letter-spacing: -0.02em;
    color: var(--md-sys-color-on-surface);
  }
  .drawing-kind {
    flex: 0 0 auto;
    padding: 4px 8px;
    background: var(--md-sys-color-surface-container-high);
    border-radius: 10px;
    color: var(--md-sys-color-on-surface-variant);
    font: 500 12px var(--cadle-font-sans);
  }
  .page-link-control {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 1 230px;
    min-width: 0;
    color: var(--md-sys-color-on-surface-variant);
    font: 550 13px var(--cadle-font-sans);
  }
  .page-link-control span { flex: 0 0 auto; }
  .page-link-control select {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 8px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 10px;
    color: var(--md-sys-color-on-surface);
    background: var(--md-sys-color-background);
    font: inherit;
  }
  .page-link-control select:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }
  .installation-sheets-picker {
    position: relative;
    flex: 0 0 auto;
  }
  .installation-sheets-picker summary {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 12px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: 999px;
    color: var(--md-sys-color-primary);
    background: transparent;
    cursor: pointer;
    font: 550 13px var(--cadle-font-sans);
    list-style: none;
    white-space: nowrap;
  }
  .installation-sheets-picker summary::-webkit-details-marker { display: none; }
  .installation-sheets-picker summary strong {
    display: grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    border-radius: 9px;
    color: var(--md-sys-color-primary);
    background: var(--cadle-selected-bg);
    font-size: 10px;
  }
  .installation-sheets-picker summary:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }
  .installation-sheets-menu {
    position: absolute;
    z-index: 10060;
    top: calc(100% + 6px);
    right: 0;
    display: grid;
    gap: 4px;
    width: min(320px, 82vw);
    max-height: min(360px, 70dvh);
    overflow: auto;
    padding: 10px;
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: var(--cadle-radius-md);
    color: var(--md-sys-color-on-surface);
    background: var(--md-sys-color-surface-container-high);
    box-shadow: var(--cadle-elevation-3);
  }
  .installation-sheets-menu > strong {
    padding: 2px 4px 6px;
    font: 600 12px var(--cadle-font-sans);
  }
  .installation-sheets-menu label {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 40px;
    padding: 0 6px;
    border-radius: 6px;
    cursor: pointer;
    font: var(--cadle-navigation-font);
  }
  .installation-sheets-menu label:hover { background: var(--cadle-hover-bg); }
  .installation-sheets-menu input { accent-color: var(--md-sys-color-primary); }
  .center-stage-toolbar {
    display: flex;
    align-items: center;
    min-height: 50px;
    padding: 6px 10px;
    box-sizing: border-box;
    overflow: visible;
  }
  .center-stage-toolbar cadle-actions { flex: 1 1 auto; min-width: 0; }

  .split-view-toggle {
    appearance: none;
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--cadle-control-height);
    height: var(--cadle-control-height);
    padding: 0;
    border: 0;
    border-radius: var(--cadle-radius-sm);
    color: var(--md-sys-color-on-surface-variant);
    background: transparent;
    cursor: pointer;
  }

  .split-view-toggle:hover,
  .split-view-toggle[aria-pressed='true'] {
    color: var(--md-sys-color-primary);
    background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);
  }

  .split-view-toggle:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }

  .split-view-toggle:disabled {
    opacity: 0.38;
    cursor: default;
  }

  .editor-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  .editor-workspace[data-split='true'] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .editor-pane {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .linked-editor-pane {
    border-left: 1px solid var(--md-sys-color-outline-variant);
  }

  .editor-pane cadle-app {
    width: 100%;
    height: 100%;
  }

  .linked-editor-pane cadle-app {
    pointer-events: none;
  }

  .editor-pane-label {
    position: absolute;
    z-index: 4;
    top: var(--cadle-space-2);
    left: 50%;
    display: flex;
    align-items: center;
    gap: var(--cadle-space-2);
    max-width: calc(100% - 120px);
    padding: var(--cadle-space-1) var(--cadle-space-2);
    overflow: hidden;
    transform: translateX(-50%);
    border: 1px solid var(--md-sys-color-outline-variant);
    border-radius: var(--cadle-radius-sm);
    color: var(--md-sys-color-on-surface);
    background: var(--md-sys-color-background);
    box-shadow: var(--cadle-glass-shadow);
    font: var(--md-sys-typescale-label-medium);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .editor-pane-label span {
    color: var(--md-sys-color-on-surface-variant);
  }

  .mobile-drawer-toggle,
  .mobile-drawer-backdrop {
    display: none;
  }

  .object-action-rail .symbol-picker-toggle {
    color: var(--md-sys-color-on-primary);
    background: var(--md-sys-color-primary);
  }

  .mobile-drawer-toggle {
    appearance: none;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    color: var(--md-sys-color-on-surface);
    background: transparent;
    cursor: pointer;
  }

  .mobile-drawer-toggle:hover {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .mobile-drawer-toggle:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }

  .left-rail project-pane {
    position: static !important;
    top: auto !important;
    right: auto !important;
    bottom: auto !important;
    width: 100% !important;
    height: 100% !important;
  }

  .right-rail object-pane {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
    border-left: 0;
  }

  .rail-tabs {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    width: 100%;
    min-width: 0;
    height: 51px;
    box-sizing: border-box;
    padding: 7px 8px;
    gap: var(--cadle-space-1);
    overflow: visible;
    background: var(--md-sys-color-background);
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
    flex: 0 0 auto;
  }

  .rail-tab {
    flex: 1 1 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 999px;
    gap: 5px;
    font: 650 13px var(--cadle-font-sans);
    padding: 0;
    margin: 0;
    cursor: pointer;
    color: var(--md-sys-color-on-surface-variant);
    transition:
      color var(--cadle-motion-fast),
      background-color var(--cadle-motion-fast),
      border-color var(--cadle-motion-fast);
  }

  .rail-tab:hover {
    background: color-mix(in srgb, var(--md-sys-color-on-surface) 6%, transparent);
    color: var(--md-sys-color-on-surface);
  }

  .rail-tab[aria-selected='true'] {
    color: var(--md-sys-color-on-primary);
    background: var(--md-sys-color-primary);
  }

  .rail-tab:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
    border-radius: var(--cadle-radius-sm);
  }

  .rail-tab custom-icon {
    --custom-icon-color: currentColor;
  }

  section {
    display: flex;
    flex-direction: column;
  }

  custom-pages {
    display: flex;
    width: 100%;
    height: calc(100% - 1px);
    min-width: 0;
    min-height: 0;
  }

  projects-field,
  home-field,
  add-page-field,
  create-project-field,
  settings-field {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    width: 100%;
    height: 100%;
  }

  flex-row.main {
    width: calc(100% - 2px);
    height: calc(100% - var(--cadle-header-height));
  }

  .file-controls {
    width: 230px;
    pointer-events: auto;
  }

  .settings-navigation {
    display: grid;
    flex: 0 0 auto;
    place-items: center;
    width: 40px;
    height: 40px;
    margin-left: 0;
    padding: 0;
    border: 0;
    border-radius: 8px;
    color: var(--md-sys-color-on-surface-variant);
    background: transparent;
    cursor: pointer;
    transition: color var(--cadle-motion-fast), background-color var(--cadle-motion-fast);
  }

  .settings-navigation:hover {
    color: var(--md-sys-color-on-surface);
    background: var(--md-sys-color-surface-container-high);
  }

  .settings-navigation:focus-visible {
    outline: none;
    box-shadow: var(--cadle-focus-ring);
  }

  input[type='color'] {
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
  }

  @media (max-width: 1280px) {
    .layout {
      --drawer-min-width: 224px;
    }
  }

  @container editor (max-width: 930px) {
    .drawing-kind, .page-link-control span { display: none; }
    .page-link-control { flex-basis: 152px; }
  }

  @container editor (max-width: 720px) {
    .drawing-project, .context-separator { display: none; }
    .editor-context-bar { gap: 6px; padding-inline: 8px; }
    .drawing-title { font-size: 14px; }
    .page-link-control { flex-basis: 112px; }
  }

  @container editor (max-width: 640px) {
    .editor-context-bar {
      flex-wrap: wrap;
      row-gap: 4px;
      padding-block: 4px;
    }
    .drawing-context { flex: 1 1 56px; }
    .page-link-control { order: 1; flex: 1 0 46%; }
    .installation-sheets-picker { order: 2; }
    .installation-sheets-picker summary { font-size: 12px; }
  }

  @media (max-width: 1024px) {
    .layout {
      --drawer-min-width: 220px;
    }
  }

  @media (min-width: 721px) {
    .layout[data-circuit-schedule='true'] {
      --drawer-min-width: var(--cadle-rail-left, 224px);
    }
  }

  @media (max-width: 720px) {
    .layout,
    .layout[data-circuit-schedule='true'] {
      --drawer-min-width: calc(min(86vw, 320px) + 1px);
      --drawer-width: max(var(--drawer-min-width), min(var(--drawer-user-width, var(--drawer-min-width)), calc(100vw - 32px)));
      grid-template-columns: minmax(0, 1fr);
    }

    .left-rail {
      position: fixed;
      box-sizing: border-box;
      z-index: 12020;
      inset: 0 auto var(--cadle-status-bar, 28px) 0;
      width: var(--drawer-width);
      transform: translateX(-102%);
      visibility: hidden;
      box-shadow: var(--cadle-elevation-3);
      transition:
        transform var(--cadle-motion-standard),
        visibility 0s linear var(--cadle-motion-standard);
    }

    .left-rail[data-mobile-open='true'] {
      transform: translateX(0);
      visibility: visible;
      transition-delay: 0s;
    }

    .mobile-drawer-toggle {
      display: inline-flex;
      flex: 0 0 auto;
    }

    .editor-context-bar { gap: 6px; padding: 0 6px; }
    .drawing-project, .context-separator, .drawing-kind { display: none; }
    .page-link-control span { display: none; }
    .installation-sheets-picker summary { gap: 4px; padding: 0 6px; }
    .installation-sheets-menu { width: min(320px, 88vw); }
    .center-stage-toolbar { padding: 6px; }

    .mobile-drawer-backdrop {
      position: fixed;
      z-index: 12010;
      inset: 0 0 var(--cadle-status-bar, 28px);
      width: auto;
      height: auto;
      padding: 0;
      border: 0;
      background: rgb(0 0 0 / 38%);
      opacity: 0;
      pointer-events: none;
      transition: opacity var(--cadle-motion-standard);
    }

    .mobile-drawer-backdrop[data-open='true'] {
      display: block;
      opacity: 1;
      pointer-events: auto;
    }

    .right-rail {
      position: fixed;
      z-index: 12030;
      inset: auto 0 var(--cadle-status-bar, 28px);
      width: 100%;
      height: min(72dvh, 680px);
      border-radius: var(--cadle-radius-lg) var(--cadle-radius-lg) 0 0;
      transform: translateY(24px);
    }

    .right-rail[data-open='true'] {
      transform: translateY(0);
    }

    .object-action-rail,
    .object-action-rail[data-inspector-open='true'] {
      top: calc(var(--cadle-editor-header-height, 92px) + var(--cadle-space-2));
      right: var(--cadle-space-2);
    }

    .object-inspector-header button,
    .object-action-rail button,
    .split-view-toggle {
      width: 40px;
      height: 40px;
    }

    .editor-workspace[data-split='true'] {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: repeat(2, minmax(0, 1fr));
    }

    .linked-editor-pane {
      border-top: 1px solid var(--md-sys-color-outline-variant);
      border-left: 0;
    }
  }
`
