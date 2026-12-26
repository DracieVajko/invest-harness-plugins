# Security check

Date: 2026-12-26, version 0.2.0 before its first release. Earlier reports are in the git history of this file.

Method: reading the code, automatic scanners, and requests against copies started on `127.0.0.1` with a temporary folder and invented keys. No broker account was used and no order was sent.

## Result

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 1 | 1 | 0 |
| Medium | 2 | 2 | 0 |
| Low | 1 | 0 | 1 |
| Information | 3 | 0 | 3 |

### Fixed

- **High, plugin settings destroyed accounts.** The plugin worker read and wrote YAML with its own simplified code. Saving could lose broker accounts and keys. The engine now does all reading and writing, changes only what was sent and keeps unknown settings.
- **Medium, broker address.** A settings change could point an account with stored keys at another server. Trading 212 accounts now accept only the addresses of Trading 212, also when the account type is missing or changed later.
- **Medium, engine lookup.** The plugin worker could start an `invest-mcp` found in the current folder or `PATH`. It now uses the bundled one or the path in `INVEST_BIN_PATH`.

### Open

- **Low, keys in plain text.** Broker keys are stored unencrypted in `config.yaml`. Use a key that allows reading only.
- **Information:** `chrono` (RUSTSEC-2026-0543) and `unsafe-libyaml` (RUSTSEC-2024-0449) are no longer maintained. No fixed version exists and no exploitable problem is known.
- **Information:** the programs are not signed.
- **Information:** the engine library contains a function that can send an order. No page, command or tool calls it. Safe mode, the read-only account flag and the daily limits are checked inside it.

## Checked on running programs

| Request | Answer |
|---|---|
| Page API without a key, with a wrong key, with the key in the query | 401 |
| Page API with a foreign `Host` or `Origin` | 403 |
| Path traversal in report names | 404 |
| Turning safe mode off without confirmation | 409 |
| Value out of range | 400 |
| Reading settings after saving a key | the key is masked |
| MCP over HTTP without a key or with a wrong one | 401 |
| MCP over HTTP with a foreign `Host` or `Origin` | 403 |
| `--no-auth` on an address other than loopback | refuses to start |

The page sends a strict Content-Security-Policy, `nosniff`, `DENY` for frames, `no-referrer` and `no-store`. The key travels in the URL fragment, is removed from the address and lives in `sessionStorage`. Browser tests put hostile text into settings, alerts and errors.

The key protects against other web pages and other computers. It does not protect against a program running under the same user account.

## Scanners

| Tool | Result |
|---|---|
| gitleaks, 44 commits and the new changes | 1 false positive in the history (`7203b6c`, the name of a `localStorage` entry) |
| semgrep (rust, javascript, github-actions, secrets) | 12 notes of the lowest level: 11 × temporary folder, 1 × reading program arguments. 6 warnings that shell snippets in the two workflow files (with `${{ }}`) were only partly parsed |
| trivy (vulnerabilities, secrets, misconfiguration) | 0 |
| osv-scanner, both lock files | the 2 unmaintained packages above |

## Not checked

A real Trading 212 account, the real Cindy program, and the packed programs on macOS and Linux beyond what the release workflow starts.
