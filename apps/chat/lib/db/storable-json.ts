/**
 * PURE. A value as Postgres can store it, in a `jsonb` or a `text` column.
 *
 * Postgres refuses two things a JavaScript string can hold: half of a surrogate
 * pair (an emoji cut in two when a text is shortened) and the NUL character.
 * Text written by strangers holds both sooner or later, and one such character
 * anywhere would fail the whole insert and lose what was paid for.
 *
 * `unknown`, because what comes back is JSON and no longer the type that went in.
 */
export function toStorableJson(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) =>
      typeof item === "string"
        ? item.toWellFormed().replaceAll("\u0000", "")
        : item
    )
  );
}
