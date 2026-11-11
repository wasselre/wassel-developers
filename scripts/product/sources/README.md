# Neutralization sources

Each `<name>.json` file describes one source repository. Select it with:

```sh
node scripts/product/neutralize.mjs --source alkhoyool --patch input.patch output.patch
node scripts/product/neutralize.mjs --source marketers --patch input.patch output.patch
```

The default source is `alkhoyool`, preserving the existing command behavior. Path renaming is currently specific to Alkhoyool; a source with no verified name map leaves paths unchanged.

## Format

- `textRules`: ordered objects with `source` and `flags` for a JavaScript regular expression, and `replacement` for `String.replace`. Order is significant. Keep replacements as literal strings, including capture references such as `$1`.
- `facts`: patterns that `check-neutral.mjs` adds to its company-fact scan. Each has a `label`, `source`, and global `flags`. The optional `accept: "iban"` applies the IBAN checksum before reporting a match. Store narrow patterns for company facts, never dumps of business records or personal phone numbers.
- `_comment`: optional explanation for an intentionally empty rule list.

`check-neutral.mjs` reads every JSON file in this directory. Alkhoyool's facts retain the original IBAN checks so their order and behavior stay unchanged. Marketers has no text rules because the product still uses the `wassell_` and `mos_` names; neither prefix is itself a company fact. Its phone fact is the published website contact number only, and its project patterns come from seed or marketing copy.
