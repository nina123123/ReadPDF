# Encrypted sync for ReadPDF

**Off by default.** The reader works without a Firebase project or account. Setup and per-PDF consent are separate. The included tests use synthetic inputs and local fakes. No live Firebase integration, quota behavior or deployed rules have been verified.

## What syncs

| Data | Treatment |
| --- | --- |
| PDF bytes, filename, full extracted text, page images, outline, bookmarks, appearance | Stay on the device. Reopen the same PDF independently on each device. |
| Highlights | Encrypted random annotation ID, page, offset, length, color and quote digest. The other reader reconstructs the quote locally. |
| Notes | Encrypted user-entered memo. Detached notes keep their memo. Their old quote stays local. |
| Page edits | Encrypted changes only. Numbers reference spans of the original local page. Literal text holds insertions. A deletion omits the corresponding range. |
| Progress | Encrypted PDF page and approximate scroll fraction. |
| Compatibility | Encrypted digest of extraction output to detect incompatible text layouts. |

**Anything you type or paste into notes or edits can be included as user input.** Avoid pasting sensitive passages or a filename into these fields. A guard pauses sync for recognized verbatim full-page pastes or extraction failures. It cannot recognize every possible copy or paraphrase. The program does not automatically copy the PDF, extracted pages, selected quotations or file metadata into sync records.

## Future setup for a private installation

These are instructions for a future authorized setup. Running the app or tests does none of this provisioning.

1. Use a dedicated [Firebase Spark project](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans). Confirm **Spark** and **no linked Cloud Billing account**. Linking billing switches the project to Blaze. Skip Analytics, Cloud Storage, Functions, extensions, hosting and any prompt to upgrade. The client cannot check the billing plan.
2. Register a Firebase web app to obtain its project ID and web API key. Only these public client settings are used. Keep them outside the source tree. Never supply a service account key, private key, admin credential, personal access token or account password to the server. Follow [Firebase's API key guidance](https://firebase.google.com/docs/projects/api-keys) for project restrictions.
3. Enable [email/password authentication](https://firebase.google.com/docs/auth/web/password-auth) and provision the intended account through Firebase Authentication. Record its **UID** for the rules. The reader signs in to an existing account only. There is no sign-up, password reset or MFA flow in this app. Hiding sign-up in the UI alone does not prevent outsiders from trying Firebase Auth endpoints.
4. Create a single **(default)** Cloud Firestore database in Native mode, Standard edition, using production/locked rules. Choose the region deliberately. Do not use test mode. Before allowing any client, make a private copy of [firestore.rules](./firestore.rules), replace `REPLACE_WITH_ALLOWED_UID` with the intended UID, review it and apply it to the dedicated database. Do not commit the personalized copy. No IAM grant or Admin SDK is needed by the client.
5. Before use, test the rules in Firebase's rules simulator or a separate authorized emulator setup. Deny unauthenticated users, another UID, a mismatched path, collection listing, deletes, unknown fields and oversized boxes. Permit only the allowlisted owner to get, create and update their own correctly shaped record. Check that no broader matching allow rule exists. See [Firestore access conditions](https://firebase.google.com/docs/firestore/security/rules-conditions) and [field restrictions](https://firebase.google.com/docs/firestore/security/rules-fields).
6. Set these environment variables on the trusted computer **only when ready**. Replace both placeholder values. The server intentionally ignores invalid placeholders.

   ```sh
   export READPDF_FIREBASE_PROJECT='<project-id>'
   export READPDF_FIREBASE_WEB_KEY='<web-api-key>'
   npm start
   ```

   Older installations can keep using the pair `LEAF_FIREBASE_PROJECT` and `LEAF_FIREBASE_WEB_KEY` if neither new variable is set. Keep the original database paths, storage identifiers and encryption format so paired devices continue to work.

   The server publishes these two client settings via the local module `/cloud-config.mjs`. A valid configuration allows the main page to contact just Firebase Auth, its token renewal endpoint and Firestore in addition to local assets. PDF.js worker requests stay same-origin. Without configuration, the network policy only permits local assets. To disable Firebase at the installation level, unset both variables, restart the server and reload all open tabs. This does not delete existing pairings.

7. Use the same trusted build on each device. The bundled server is loopback-only. A phone cannot use a laptop's loopback URL. A physical phone needs its own trusted secure origin with the same assets, configuration and policy. This package does not configure remote hosting. Keep each origin stable for local storage and IndexedDB.
8. First verify with a disposable synthetic PDF and test account after receiving live setup approval. Inspect Firestore and confirm its only fields are version, IV and ciphertext. Do not test live rules with private documents.

No Firebase npm SDK is required. The adapter uses the [Firebase Auth REST API](https://firebase.google.com/docs/reference/rest/auth) and [Firestore REST API with user ID tokens](https://firebase.google.com/docs/firestore/use-rest-api). Ordinary PDF reading still needs the PDF.js dependency listed in the README.

## Pair and use

1. Open a PDF. Choose **Cloud sync** in the sidebar. On the first device select **Create the first cloud copy**. On every later device leave this unchecked.
2. Enter the same Firebase account and a **separate, high-entropy sync phrase** of at least 20 characters. Use a password manager to generate and store it. Keep a separate recovery copy of the phrase and original PDF. The exact phrase, including spaces and capitalization, matters. Never reuse the Firebase password.
3. Read the trusted-browser notice. On a private browser only, check the consent box and press **Enable automatic sync**. Existing local notes, edits, highlights and progress participate immediately. Each file and browser requires its own consent. Only the open document is synchronized.
4. On another device open a byte-identical copy. Renaming is fine. Connect using the same account and phrase. A missing match on a later device should be investigated before ever choosing Create. A different phrase or PDF creates an unrelated address.
5. Sync checks on open, about a second after changes settle, when the browser comes back online, and on return to a visible tab. **Sync now** checks on demand. There is no constant polling or push listener. An idle second view picks up a change on its next check. Wait for **Synced** before switching devices. Actively reading or changing position on both can cause a progress conflict.

### Offline behavior and conflicts

While the app is loaded, reading and editing work without Firebase connectivity. The local app server must still be available for fresh loads and PDF.js assets. The browser stores edits and last-common record digests locally. Closing a tab before sync finishes leaves changes for the next open. No background work runs after closing.

The reader merges by annotation ID, individual edited page and reading position. Changes to different records merge automatically. Two changes to the same page, even different sentences, are a conflict. A deletion versus an edit and divergent progress are conflicts too. **Review** opens the two versions. Copy anything you want to keep from both, choose a version for each item, then **Apply choices and sync**. The chosen version replaces the other. A newer cloud revision invalidates earlier decisions. Unresolvable highlight positions become unlinked rather than pointing at unrelated text.

Writes use [Firestore preconditions](https://firebase.google.com/docs/firestore/reference/rest/v1/Precondition) for first creation and later revisions. Pending fingerprints help identify a committed write whose acknowledgment was lost. A previously synchronized cloud document that disappears is not recreated automatically. Brief connection failures and temporary service errors get up to three delayed retries. After repeated failures, check status and use **Sync now**. A closed PDF is checked again only when reopened. Do not clear local storage while any unsynced changes remain.

## Recovery and removal

- **New or cleared browser** — reopen the same file, use the original account and phrase, and leave Create unchecked. Only successfully synchronized data is recoverable. Bookmarks, detached quotations and pending local changes cannot be restored from Firebase.
- **Expired login or password reset** — resolve account access through the Firebase project administrator. Turn sync off, then reconnect using the same UID and phrase. Changing the account password does not change the encryption key. A newly created account has a different UID.
- **Wrong phrase, damaged data or extraction mismatch** — stop and compare the file, reader version, project and account. Check for an intact local copy. Do not overwrite or delete the old record. There is no plaintext fallback.
- **Lost phrase** — neither Firebase nor a password reset can recover it. If a trusted device still reads your data, preserve that local copy first. Check for pending changes on every other device. To start over, turn sync off, choose **Forget pairing and merge history**, then explicitly create a new encrypted copy with a new phrase on the intact device. Reconnect others to that new pairing deliberately. The old cloud record remains. When all copies of the phrase, trusted keys and local data are lost, the encrypted content is unrecoverable.
- **Turn off** — use **Turn off and remove device key** on each device. This cancels scheduled work and removes the trusted key and stored session for that file. Already accepted writes cannot be recalled. A local merge history remains for reconnection. **Forget pairing** removes it while retaining local reading changes. **Clear this PDF’s saved data** also removes local reading changes. Neither deletes the cloud record.
- **Lost device or cloud removal** — have the administrator revoke sessions or disable access and review the rules. This cannot erase local copies. To remove the remote record, disconnect all devices, verify the opaque record path against the local pairing, then arrange a separate authorized administrative deletion. There is no client delete endpoint, backup history or key rotation service.

## Protection and limits

- Web Crypto derives separate 256-bit encryption and address material with PBKDF2-HMAC-SHA-256, 600,000 iterations, scoped to version, project, UID and local SHA-256 file digest. A one-way digest of the address material names the document under `leafUsers/{uid}/readings/{opaqueId}`. The raw file digest is never a request parameter. Weak phrases still invite offline guessing. See [OWASP's PBKDF2 guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- [AES-256-GCM](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams) uses a new random 96-bit IV and a 128-bit tag for each encryption. Authenticated context binds version, project, UID, address and purpose. Firebase sees sign-in information, UID, opaque addresses, traffic sizes, times and access metadata. Authenticated encryption does not prevent deletion or a privileged operator replaying older valid ciphertext.
- The password goes to Firebase Authentication over HTTPS. The separate phrase remains client-side. The trusted browser stores a non-exportable key and an encrypted refresh token in IndexedDB. Local reading state and record fingerprints are unencrypted. Browser extensions, compromised same-origin code or a person with access to the unlocked browser may read the data or use the key. Avoid shared machines and concurrent tabs editing the same PDF. No independent security audit has been performed.
- One encrypted snapshot per file, capped at 670,000 plaintext UTF-8 bytes before encryption. Each check reads the snapshot and a change can rewrite it. Very large edits, browser quota failures, unsupported Web Crypto or IndexedDB, and permission errors may pause sync. A storage warning means recent edits might exist only in the current tab. Keep it open and use **Retry save** after making space. Sync pauses when the reader cannot safely save changes.
- Keep billing off. The [Firestore free quota](https://firebase.google.com/docs/firestore/quotas) is shared by the project and includes one free database, 1 GiB stored, 50,000 reads and 20,000 writes daily and 10 GiB outbound per month. Check the current limits before activation. Usage limits may suspend sync. Wait for reset instead of enabling billing.
