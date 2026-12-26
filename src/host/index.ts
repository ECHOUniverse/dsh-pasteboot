// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Host half of @hanxu131/dsh-pasteboot.
 *
 * The plugin is a pure Client UI feature: it folds multi-line paste into an
 * official reference chip in the composer and folds sent multi-line user text
 * in the transcript. Nothing crosses the Host boundary — the model always
 * receives the exact original text, and no session data is written.
 *
 * This half therefore mounts nothing. It exists so the bundle row composes,
 * the plugin can be listed/enabled/disabled from Settings → Plugins, and the
 * package has a resolvable Host entry.
 */

/** No Host service is required. */
export const inject: readonly string[] = []

/**
 * Host plugin body: intentionally empty.
 * @param _ctx - Host plugin Context, unused.
 */
export function apply(_ctx: unknown): void {
  // No Host behavior: all folding is Client-side presentation.
}
