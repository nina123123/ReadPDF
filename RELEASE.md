# ReadPDF release checklist

Use a clean checkout on a machine with no personal PDFs or browser profiles in the project. Keep the default local reader usable without any cloud configuration.

## Source review

- Choose a project license with the copyright holder. Check rights to the reader artwork, icons and other assets. Keep the applicable PDF.js, font and codec notices if distributing dependency assets.
- Include the app under `public/`, `server.cjs`, package metadata, synthetic tests, documentation and the unpersonalized [rules template](firestore.rules). The original `prototype/` is only used by its own historical mock tests.
- Inspect every file before committing. Exclude private documents, screenshots of personal material, notes, profiles, browser storage, dependencies, logs, service account keys, personalized rules, environment files and generated test output. Ignore patterns alone cannot enforce this.
- Keep `private: true` in package.json to guard against accidental npm publication. Publishing source on GitHub does not require npm publication.

## Reproduce and verify

1. In a future authorized setup, resolve the pinned dependencies from a clean environment, review dependency advisories and licenses, generate and review the npm lockfile, then commit it. Verify a clean install with `npm ci`. This source snapshot has no generated lockfile.
2. Run `npm test` and `npm run test:browser`. Confirm the ordinary reader loads only loopback assets with sync unconfigured. Run the app with just runtime dependencies as well.
3. Test a real iPhone in Safari and an Android phone in Chrome with synthetic material. Check opening a file, portrait/landscape rotation, swiping, pinch zoom, native selection handles, the soft keyboard, safe-area insets and returning from the background. Verify recovery after browser storage limits and a failed connection.
4. Try varied synthetic or redistributable fixtures, including multi-column pages, different writing systems, scans, a long document and a damaged PDF. Recheck anchors and saved positions whenever text extraction or PDF.js changes.

## Optional cloud release

Ship local-only if live sync is unverified. Before advertising production sync, independently review the key handling, authentication flow, cross-device behavior, security rules and data-deletion process. Follow [SYNC.md](SYNC.md) in an explicitly authorized, isolated environment. Verify deny-by-default access, ownership, malformed writes, interrupted commits, token expiry, missing devices, stale decisions, recovery and quota exhaustion. Use synthetic data and keep billing off.

The server intentionally binds to loopback. A hosted service or public multi-user deployment would require separate infrastructure and security work. The supplied single-owner rules template is unsuitable for an open sign-up service.
