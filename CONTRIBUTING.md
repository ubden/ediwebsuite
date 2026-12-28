# Contributing

## Layout

| Package | What it is | May import |
|---|---|---|
| `packages/core` | EDI engine. No I/O, no dependencies, runs in browser and Node | nothing |
| `packages/label` | Transport labels: layout, SVG, ZPL, scan decoding (`.`), PDF (`./node`) | `bwip-js`, `pdfkit` |
| `packages/protocols` | OFTP2, AS2, CMS. No database, storage comes in through callbacks | `asn1js`, Node |
| `packages/server` | HTTP API, SQLite or PostgreSQL, queue, connections | all of the above |
| `packages/web` | React user interface | `core`, `label` |
| `docker` | Image and Compose file, see [Docker and PostgreSQL](docs/docker.md) | `server`, `web` |
| `demo` | [The demo](demo/README.md) on GitHub Pages: server and interface inside a browser. Not part of an installation | `server`, `web` |

## Rules

- Node runs the TypeScript directly, there is no build step outside `packages/web`. Use erasable syntax only: no `enum`,
  no `namespace`, no constructor parameter properties. Import with the `.ts` extension and `import type` for types.
- Everything is table driven. A new VDA record or EDIFACT release is data, not code.
- Read tolerantly, write strictly. A damaged file produces issues with a position and an explanation, never a crash.
- Part numbers are never trimmed.
- Do not copy text from VDA, Odette or UN/CEFACT documents. Positions, lengths and codes are facts, wording is ours.
- Do not copy code from GPL, AGPL or LGPL projects.
- If a detail is not confirmed by a source, say so in the code (`unverified: true` or a comment) and in the user interface.
- Every user visible text exists in Turkish, English and German.
- SQL has to run on SQLite and on PostgreSQL. Migrations are written for SQLite, `packages/server/src/postgres/sql.ts` translates the types. In queries use
  what both know: `ON CONFLICT` instead of `INSERT OR …`, every column of the result in `GROUP BY`, no functions of only one of them.
- The guides in `docs/` and `docs/tr/` say the same, change both.

## Commands

```
npm test                          all tests
npx vitest run packages/core      one package
npm run typecheck                 all packages, in parallel
npm run dev                       server with restart on 4170 plus Vite on http://localhost:5173
node scripts/licenses.mjs         writes THIRD-PARTY.md, run it after changing packages
```

The tests of the server run on SQLite. With `WEBEDI_TEST_DATABASE=postgres://user:password@localhost:5432/postgres` they run on that PostgreSQL instead. Every
test makes a database of its own there and removes it. GitHub does both.

`scripts/test/smoke.mjs` goes through a running installation from outside, and `scripts/test/pwa.mjs` tries the installed app in a real Chrome. Both
make sample data, so use them with an installation that is thrown away. The workflow *Docker* runs them on the image.

## Publishing a version

1. `node scripts/version.mjs 2.1.0` writes the number into every package.
2. Describe the changes in `CHANGELOG.md` under `## 2.1.0 - <date>`. This text appears on the page *About* of every installed copy.
3. Commit, wait for the workflow *Check*, then push the tag: `git tag v2.1.0 && git push origin v2.1.0`. The workflow *Release* tests again, packs
   the program with `node scripts/release.mjs` and publishes it, then the image. Installed copies find it within a day.

An update must be able to go back: a migration only adds a new file in `packages/server/migrations`, it never changes an old one.

## Ports in tests

Every port that a test opens is moved to 127.0.0.1 by `scripts/test/loopback.ts`. Leave that in place: the computer may have a public address.
