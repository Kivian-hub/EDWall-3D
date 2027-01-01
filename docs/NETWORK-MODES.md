**English** · [Русский](NETWORK-MODES.ru.md)

# Connection modes and the network gateway

This document describes the enforcement of the network policy described in [CONCEPT.md](CONCEPT.md). It applies to the main web application, Portable HTML, the Dashboard 3D Viewer, and the Node-side gateway.

## Defaults and persistence

- **Local only** is the default for every new browser profile and for the server. A project or snapshot never carries network permissions: importing a project, opening a snapshot, or switching the interface language does not change the active mode or the allowlist.
- The browser stores mode, approved origins and the bounded egress log in `localStorage` under `tectum.network.v1:<profile>` in the current origin. For `file://` the profile key includes the HTML pathname, so opening a copy from another path starts in **Local only**.
- The egress log is limited to 200 entries. It is stored only in the browser profile; it is not written to a project, a published snapshot, an export, or an HTML file.
- Live Demo sets `__TECTUM_DEMO__` and is locked to **Local only**. Its mode cannot be changed from the settings dialog and cannot be widened by previously stored profile state.
- The server reads `<data-directory>/network-policy.json` at startup. A missing or invalid file means **Local only**. An administrator can edit the file (`mode`, `allowlist`) to set the server mode; the server exposes the loaded value as `startPortal(...).networkPolicy` and logs the mode at its normal CLI startup. Server-side policy changes require a restart.

## Modes

| Mode | External requests allowed | Additional rules |
| --- | --- | --- |
| **Local only** | None. | Same-origin application API calls (`apiFetch`) and `data:`/`blob:` URLs are local application traffic, not egress. No external origin, even an approved one, is usable. |
| **Local network** | Only explicitly approved origins whose allowlist scope is `lan`. | `http:` and `https:` origins are allowed. The origin must be an exact scheme + host + port entry in the allowlist for the named consumer. |
| **Approved internet services** | Explicitly approved `https:` origins with scope `internet`, for the named consumer. Approved `lan` origins from **Local network** remain usable because this is the wider mode. | In this mode all approved external requests are read-only in this release: `GET` and `HEAD` only. Other HTTP methods are denied. |

An allowlist entry is stored and displayed as: `origin` (scheme, host, port), `scope` (`lan` or `internet`), `label`, `consumer` (connector id), `addedAt`, and `reason`. Wildcards and credentials in URLs are rejected. The same origin is approved separately per consumer and per scope. Any unapproved port, scheme, host, consumer or origin is a different permission and is denied by default.

### Local network: honest limits

- In the browser, the boundary is the **origin allowlist** plus browser CORS and Private Network Access rules. The browser does not expose resolved IP addresses to the page, so a browser cannot verify that an approved hostname resolves only to private addresses. Use internal hostnames only when the local DNS and network are trusted. This is not an SSRF-proof boundary and the interface does not claim to be one.
- The Node gateway checks every DNS answer on every hop. In **Local network** every answer must be a private IPv4 address (loopback, RFC 1918). A public answer, an IPv6 answer, or a mixed answer is rejected before connecting. The validated address is pinned for the socket, while the original hostname is preserved for the HTTP `Host` header and TLS SNI. Redirects are followed only manually after the next URL passes the same origin, consumer, DNS and pin checks.
- In **Approved internet services**, the Node gateway requires HTTPS, an exact approved origin and consumer, `GET` or `HEAD`, and only globally routable DNS answers. Private, loopback, link-local, documentation, multicast and IPv4-mapped/translated answers are rejected. A mixed answer rejects the whole connection. Redirects are checked again at every hop; an origin that is not approved for the same consumer is rejected before any lookup or connection.

### Browser redirects and credentials

Browser `netFetch` forces `redirect: 'error'`, `credentials: 'omit'` and `referrerPolicy: 'no-referrer'` for approved external requests. It never sends ambient cross-origin cookies; a connector must pass an explicit token in a request header. Tokens live only in session memory (`setSessionSecret` in the runtime); they are not put in URLs, the egress log, the project, an export or a snapshot. The **Forget session tokens** button clears them. The browser still applies CORS and Private Network Access restrictions; they are not bypassed.

The service worker does not intercept cross-origin requests. It has no policy role and cannot replace an approved response with a synthetic error. In Portable, static CSP still restricts scripts, styles, images, workers and frames, while `connect-src` allows `https:` and `http:` so the JavaScript gateway, not the fixed single-file CSP, is the egress boundary.

The server also limits connections to approved addresses for its network mode. In local mode only the application and local data are allowed. After changing the server configuration, restart the server and reopen the page.

## Single gateway and static enforcement

- Browser egress goes through `netFetch(input, { purpose, connectorId, ...fetchInit })` exported by `src/network-runtime.js`. The runtime is implemented in `core/network/net-fetch.mjs` and uses the shared allow/deny decision from `core/network/policy.mjs` and the allowlist rules from `core/network/allowlist.mjs`.
- Server-side three-mode connectors use `createNodeNetFetch` from `server/net-fetch.mjs`; it imports the same `evaluateNetworkRequest` decision contract. The standalone Metabase viewer continues to use its existing `server/local-fetch.mjs` local-only adapter; that adapter is not widened and has no internet mode. The inbound LAN/phone-access policy in [LOCAL_NETWORK.md](LOCAL_NETWORK.md) is a different concern.
- Direct `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` in feature/server code are rejected by ESLint (`no-restricted-globals`) and by `npm run verify:network`. `public/sw.js` is the only whitelisted Fetch user because it is the same-origin application-shell cache; `server/launch.mjs` uses a loopback-only `node:http` health probe for its own not-yet-started server process.
- `apiFetch` resolves same-origin application API requests and routes them through `netFetch` as local application traffic. `data:` and `blob:` URLs are not network requests.

## What leaves and what the egress log contains

The egress log records one line per external attempt, including denied and aborted attempts: time, origin only, consumer, purpose, HTTP method, response byte size (the `Content-Length` header when present, otherwise `size unknown`), result (`ok`, `blocked`, `error`, `aborted`), HTTP status when available, and an error code. It never stores the path query, request or response body, headers, cookies, tokens, or an approvals' reasons.

The settings dialog shows the latest entries and a **Clear log** button. **Forget session tokens** clears the in-memory token map. **Revoke** removes an allowlist entry. Switching to **Local only** (or narrowing the mode) aborts pending browser `netFetch` requests immediately; revoking an entry does the same for requests that depended on it. New requests consult the current policy before any fetch call.

## Using the setting

1. Open the mode indicator in the header (for example **Local only**) or open Settings and find **Connection mode**.
2. Choose a wider mode only after reading and accepting the confirmation. The warning states what request data may leave and to which class of service. The mode change is first validated, pending requests that are no longer allowed are aborted, and only then the profile is saved.
3. In **Local network** or **Approved internet services**, fill **Approved origins**: origin URL, consumer connector id, optional label and reason, then confirm. Entries are listed with scope, consumer, label, timestamp and reason; **Revoke** removes them.
4. Expand **Network activity** to see the egress log. Use **Clear log** or **Forget session tokens** to remove local records or session-only credentials.
5. Choosing **Local only** takes effect immediately and needs no confirmation.

## Verification

```sh
npm run verify:network
npm run lint
npm test
npm run test:local
npm run test:browser
```

The test suites cover Local-only denial with zero fetches, LAN allowlist and exact-origin matching, public/mixed DNS rejection, pinned sockets and TLS SNI, redirect outside the allowlist, spoofed forwarding headers (the existing TCP/proxy guard), mode changes during a request, permission revocation, profile persistence/reset, token/log redaction, Live Demo lock and the settings UI.
