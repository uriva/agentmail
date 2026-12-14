# General & Coding Style

- Minimal comments; prefer functional programming with `gamla` (`pipe`, `map`,
  `filter`).
- Use `const` (camelCase), arrow functions (without braces when possible),
  destructured parameters, ternaries over `if/else` returns, static top-of-file
  imports, and `export const` (no `export default`).
- Avoid `let`, `for`/`while` loops, classes, `switch`/`case`, parameter default
  values (use currying or constants), `try`/`catch` unless necessary, and `as`
  type assertions.
- Keep functions at the module level and avoid enlarging existing functions.
- Trust strict types; no defensive programming.

# Deno & Deployment

- Dependencies live in `deno.json` (no `package.json`).
- Deployed to Cloudflare Workers (`agentmail`, `wrangler.jsonc`) at
  `https://theagentmail.net` and `https://api.theagentmail.net` via
  `npx wrangler deploy`.
- When changing MCP tools, API key scopes, webhooks, pricing, or self-hosting,
  keep `web/src/docs.tsx`, `web/src/guideMcp.tsx`, `web/src/selfHost.tsx`,
  `web/public/llms.txt`, `skills/theagentmail/SKILL.md`,
  `web/public/.well-known/skills/theagentmail/SKILL.md`, `README.md`, and
  `src/planData.ts` in sync (enforced in CI by `test/docs_sync.test.ts`).

## Continuous Simplification

- **Actively simplify as you go:** Every time you touch a file or fix a bug,
  look for opportunities to delete dead code, collapse duplicated logic into
  shared helpers, flatten nesting, and shrink local complexity rather than
  stacking new layers on top of old ones.
- **Fix the root mechanism, not symptoms:** Prefer removing an unnecessary
  abstraction, branch, or special case over adding another defensive patch or
  flag.
- **Net-simpler diffs:** Leave every module you touch cleaner, smaller, and
  easier to read than you found it, without changing unrelated behavior.
