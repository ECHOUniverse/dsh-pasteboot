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
 * renderer dispatches `conversation.user.text.node` by this exact key.
 */
export const FOLD_RULE_ID = 'paste-fold'

/** Cell id of the composer dock entry that hosts the paste interceptor. */
export const COMPOSER_DOCK_ID = 'pasteboot.composer-dock'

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

/** Chip appearance used for a folded paste: text-only, no domain glyph. */
export const FOLD_APPEARANCE = undefined
