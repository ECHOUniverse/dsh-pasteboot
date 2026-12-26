// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
/**
 * Stable identities shared by the Host half, the Client half, the locale files
 * and the tests.
 *
 * These strings cross package boundaries (draft persistence, the transcript
 * rule registry, the keyed renderer table and the `@` trigger roster), so they
 * are defined once here and imported everywhere instead of being repeated.
 */

/** Locale namespace (also the plugin-page metadata key). */
export const NAMESPACE = 'pasteboot'

/**
 * Owner name of the `@` reference source that carries a folded paste.
 * Draft persistence stores it on every chip, so it must stay stable.
 */
export const REFERENCE_SOURCE = 'paste'

/**
 * User-text rule id and the matching keyed renderer key. The conversation
 * renderer dispatches `conversation.user.text.node` by this exact key, and the
 * rule's node payload repeats it, so both sides derive from this constant.
 */
export const FOLD_RULE_ID = 'paste-fold' as const

/**
 * Cell id of the input-dock entry that hosts the paste interceptor.
 *
 * It lives in `conversation.input.dock` rather than `conversation.composer.dock`
 * because the composer dock slot is only rendered for `variant === 'composer'`;
 * the hero view (cold start and blank sessions) would then mount no listener
 * and multi-line pastes would fall back to the official default paste.
 */
export const INPUT_DOCK_ID = 'pasteboot.input-dock'

/** A fold needs at least this many lines (a single line is never folded). */
export const MIN_FOLD_LINES = 2

/** Rule priority: before the shipped whitespace rules, after ordinary chips. */
export const FOLD_RULE_ORDER = 100

/** Editor root attribute the official composer sets on the contenteditable. */
export const COMPOSER_INPUT_SELECTOR = '[data-composer-input]'

/** Official chip host attribute; its value is the owning source name. */
export const COMPOSER_CHIP_SELECTOR = '[data-composer-chip]'

/** Conversation body marker used to scope DOM lookups to one transcript. */
export const CONVERSATION_CONTENT_SELECTOR = '[data-conversation-content]'
