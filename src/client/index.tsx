/**
 * Browser half of @hanxu131/dsh-pasteboot.
 *
 * Two independent surfaces share one reference source:
 *
 * 1. Composer — a capture-phase paste listener folds multi-line text into the
 *    official single-line reference chip (`conversation.composer.dock` holds
 *    the listener, the `@` source owns the chip's serialization and preview);
 * 2. Transcript — a `UserTextRule` + keyed `conversation.user.text.node`
 *    renderer fold sent multi-line user messages, expanding in place.
 *
 * Nothing here changes sent data: the chip serializes back to the exact pasted
 * text, and the transcript fold is a pure rendering of the original text.
 */

import { createChipAnchorTracker } from './chip-anchor.js'
import { PasteFoldChip, type PasteFoldChipProps } from './chat-chip.js'
import { PastebootDock, type PastebootDockProps } from './composer-dock.js'
import { dictionaries } from './locale.js'
import { createPasteSource } from './reference.js'
import { createPasteRuntime } from './runtime.js'
import { installStyles } from './styles.js'
import { FOLD_RULE_ID, COMPOSER_DOCK_ID, NAMESPACE } from '../shared/ids.js'
import { createPasteFoldRule } from '../shared/chat-fold.js'
import type { ClientPluginContext } from './types.js'

/** Cordis Client services resolved before `apply` runs. */
export const inject = ['locale', 'slots', 'uiConversation', 'inputTriggers', 'conversation', 'sessions'] as const

/** Slot that hosts the ambient composer dock entry. */
const COMPOSER_DOCK_SLOT = 'conversation.composer.dock'
/** Keyed slot that renders one transcript text node. */
const USER_TEXT_NODE_SLOT = 'conversation.user.text.node'

/**
 * Mount both halves of the plugin.
 * @param ctx - Client plugin Context.
 */
export function apply(ctx: ClientPluginContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, dictionaries), 'pasteboot: dictionaries')
  ctx.effect(() => installStyles(), 'pasteboot: styles')

  // Chip preview positioning needs the click that opened it; the tracker runs
  // in the document capture phase, before the editor dispatches its command.
  const anchors = createChipAnchorTracker()
  ctx.effect(() => anchors.install(), 'pasteboot: chip anchor tracker')

  const runtime = createPasteRuntime({ sessions: ctx.sessions, conversation: ctx.conversation })

  ctx.effect(
    () => ctx.inputTriggers.registerSource(createPasteSource({ preview: runtime.preview, anchors })),
    'pasteboot: reference source',
  )

  ctx.effect(
    () => ctx.uiConversation.userText.register(createPasteFoldRule()),
    'pasteboot: transcript fold rule',
  )

  ctx.effect(
    () =>
      ctx.slots.inject(USER_TEXT_NODE_SLOT, () =>
        ctx.slots.register<PasteFoldChipProps>(
          {
            name: USER_TEXT_NODE_SLOT,
            key: FOLD_RULE_ID,
            priority: 100,
            locale: NAMESPACE,
          },
          PasteFoldChip,
        ),
      ),
    'pasteboot: transcript renderer',
  )

  ctx.effect(
    () =>
      ctx.slots.inject(COMPOSER_DOCK_SLOT, () =>
        ctx.slots.register<PastebootDockProps>(
          {
            name: COMPOSER_DOCK_SLOT,
            id: COMPOSER_DOCK_ID,
            order: 50,
            locale: NAMESPACE,
            inject: () => ({ runtime }),
          },
          PastebootDock,
        ),
      ),
    'pasteboot: composer dock',
  )
}
