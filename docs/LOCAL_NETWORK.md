**English** · [Русский](LOCAL_NETWORK.ru.md)

# Local Network and LAN server access

This page covers inbound LAN/phone access, local listeners and trusted-proxy checks. Outgoing requests are governed by the three connection modes in [NETWORK-MODES.md](NETWORK-MODES.md) and [CONCEPT.md](CONCEPT.md); **Local only** is the default there.

## Connections and defaults

- On a PC, open [http://127.0.0.1:8775/](http://127.0.0.1:8775/). By default, the Desktop server binds **only to `127.0.0.1`** (`{"autoDetectLan":false}` in `data/home-network.json`).
- **Multi-user hosts (Windows RDS / Citrix / shared VDI):** Do **not** run Desktop (`EDWall-3D.exe`), because `127.0.0.1` is shared across OS user sessions. Use **Portable HTML (`EDWall-3D.html`)** only.
- **Personal phone access on private Wi-Fi:** Open **Network & backups** in the web UI (or the tray control window in `EDWall-3D.exe`), click **Enable phone access**, and scan the QR code containing a single-use exchange code (`?lan_token=...`). On first visit, the server sets an `HttpOnly` `tectum_lan` session cookie (`SameSite=Strict`, plus `Secure` when TLS is configured) and immediately invalidates that QR exchange code against replay. Requests over LAN without a valid session cookie receive `401 Unauthorized`. Idle LAN listeners automatically shut down after `TECTUM_LAN_IDLE_MINUTES` (default `120`, `0` disables). For TLS on LAN, set `TECTUM_LAN_TLS_CERT` and `TECTUM_LAN_TLS_KEY` to local certificate files. Use HTTP phone access only on trusted private Wi-Fi and disable it after use.
- `TECTUM_PUBLIC_URL` sets only the link base for published data marts and never opens anonymous read access to live projects.
- The server validates both the client IP and the `Host` header. By default only numeric local IPv4 ranges are allowed: `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, and `192.168.0.0/16`. For internal corporate DNS names (for example behind TLS SNI), set `TECTUM_ALLOWED_LAN_HOSTS` to a comma-separated hostname allowlist; every DNS result is still verified to be private IPv4 before any TCP connection. Public IPs, unallowlisted domains, proxy forwarding headers, and legacy Tailscale configs are rejected.
- **PostgreSQL sources:** Use a numeric local IPv4 address (or a hostname explicitly listed in `TECTUM_ALLOWED_LAN_HOSTS` with `sslmode=verify-full` for TLS SNI). Only `sslmode=disable` or `sslmode=verify-full` is accepted. Credentials are never stored inside portable projects or exports.
- **External links & NWF assemblies:** Legacy external links in data remain visible as plain text without clickable navigation. For Navisworks NWF files with external references, export the assembly to a self-contained NWD or IFC first.

## Verification

After `npm run build:all`, run:

```sh
npm run test:local
```

The automated checks verify CSP headers, the local-only gateway boundary, loopback-only defaults, LAN toggle, session-key rotation, and `401` enforcement without a key even when `TECTUM_PUBLIC_URL` is configured. Also run `npm run verify:network` for the direct-network-call ban. OS services, VPNs, and third-party browser extensions are outside the application's control. For server deployment with Metabase, see [METABASE.md](METABASE.md).
