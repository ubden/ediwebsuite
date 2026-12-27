# The demo

<https://ubden.github.io/ediwebsuite/> runs the program without an installation: the user interface and the server, both inside the
browser. Nothing a visitor enters leaves the tab, and reloading the page starts over. This folder is not part of an installation.

- `src/server.ts` runs the real routes of `packages/server`. A function answers instead of a port.
- `src/node` holds the parts of Node the server needs, for a browser: SQLite in WebAssembly, files in memory, Buffer, hashes.
- `src/instead` replaces the modules that cannot work in a browser. Connections are simulated and say so. Backups, updates and
  certificates answer that they are not part of the demo. The list is in `vite.config.ts`.
- `src/main.ts` hands the requests of the interface to that server and signs the visitor in, `src/bar.ts` is the line at the top.

```
npm ci                      in the main folder
npm ci --prefix demo
npm run --prefix demo dev   http://localhost:4190/ediwebsuite/
npm run --prefix demo check runs the server of the demo once without a browser
npm run --prefix demo build writes demo/dist
```

A push to `main` publishes it (`.github/workflows/pages.yml`). When a change of the server uses another part of Node, the build or
the check names it.
