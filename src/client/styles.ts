// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Plugin stylesheet.
 *
 * Every color and radius comes from the app theme variables so the folded chip
 * and its popover follow light/dark and the user's accent without hard-coded
 * colors. The file is injected once per page and owned by the plugin effect.
 */

import { NAMESPACE } from '../shared/ids.js'

/** Stylesheet text injected under `style[data-plugin-css="pasteboot"]`. */
export const CSS = `
.pbDockMarker {
  display: none;
}

.pbChip {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  max-width: 240px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-state-business-primary);
  font: inherit;
  line-height: inherit;
  vertical-align: baseline;
  white-space: nowrap;
}
button.pbChip {
  cursor: pointer;
}
@media (hover: hover) {
  button.pbChip:hover {
    background: var(--dsw-alias-state-business-tertiary);
  }
}
.pbChipMarker {
  flex: none;
  font-weight: 500;
}
.pbChipLabel {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pbFold {
  display: inline;
  text-align: start;
}
.pbFoldText {
  display: inline-block;
  box-sizing: border-box;
  width: 100%;
  text-align: start;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  vertical-align: top;
  user-select: text;
}

.pbOverlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
}
.pbPopover {
  position: fixed;
  z-index: 1201;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-panel);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1));
  box-shadow: var(--dsw-elevation-panel);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.pbPopoverHeader {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pbPopoverTitle {
  flex: 1;
  min-width: 0;
  font-weight: 500;
}
.pbPopoverCount {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pbPopoverClose {
  flex: none;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  font: inherit;
}
@media (hover: hover) {
  .pbPopoverClose:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.pbPopoverBody {
  overflow: auto;
  max-height: min(46vh, 420px);
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-interactive-bg-hover);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
.pbPopoverEditor {
  box-sizing: border-box;
  width: 100%;
  min-height: 160px;
  max-height: min(46vh, 420px);
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-input-major, transparent);
  color: inherit;
  font: inherit;
  line-height: inherit;
  resize: vertical;
}
.pbPopoverFooter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.pbPopoverSpacer {
  flex: 1;
}
.pbButton {
  padding: 3px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
@media (hover: hover) {
  .pbButton:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.pbButtonPrimary {
  border-color: transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
@media (hover: hover) {
  .pbButtonPrimary:hover {
    background: var(--dsw-alias-button-primary-hover);
  }
}
.pbButton:disabled {
  opacity: 0.5;
  cursor: default;
}
.pbError {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
}
`

/**
 * Inject the stylesheet once and return its owner-scoped cleanup.
 *
 * @returns cleanup that removes only this plugin's style tag.
 */
export function installStyles(): () => void {
  if (typeof document === 'undefined') return () => {}
  const selector = 'style[data-plugin-css="' + NAMESPACE + '"]'
  if (document.querySelector(selector) !== null) return () => {}
  const tag = document.createElement('style')
  tag.dataset.plugin = NAMESPACE
  tag.dataset.pluginCss = NAMESPACE
  tag.textContent = CSS
  document.head.appendChild(tag)
  return () => {
    tag.remove()
  }
}
