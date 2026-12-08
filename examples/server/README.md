# Standalone server configuration examples

These are English, non-secret templates for an independently provisioned
**Shellnet** installation. They are not exports of the owner's server, do not
change either running website, and do not grant contract-owner or registrar
rights. Instance names, accounts, domains and directories are examples.

Read [server architecture](../../docs/SERVER.md) and the
[deployment procedure](../../docs/DEPLOYMENT.md#standalone-shellnet-installation)
before using them. A complete source review needs no server access.

## Files and layout

| File | Destination in the example installation |
| --- | --- |
| `api.env.example` | `/etc/4all-example/shellnet/api.env` |
| `watcher.env.example` | `/etc/4all-example/shellnet/watcher.env` |
| `keeper.env.example` | `/etc/4all-example/shellnet/keeper.env` |
| `registrar.json.example` | `/etc/4all-example/shellnet/registrar.json` |
| `systemd/*.service` | Your systemd unit directory, after review |
| `nginx.conf.example` | Your HTTPS proxy configuration, after domain/TLS review |
| `initialize-archive.cjs` | One-time local archive initialization; refuses an existing file |

Example immutable release root: `/opt/4all-example/shellnet/current`.
Example mutable data root: `/var/lib/4all-example/shellnet`.
The systemd templates use `%i` for the instance, e.g. `shellnet`. Node.js 22 is
assumed at `/opt/node22/bin/node`; adapt that path to your pinned installation.

Create distinct OS accounts/groups `review-api-shellnet`,
`review-registrar-shellnet`, `review-watcher-shellnet` and `review-keeper-shellnet`.
API data folders go under `api/`, registrar data under `registrar/`, and watcher
state under `watcher/`. Use private directories (0700) owned by their writer.
Provision the watcher shared-secret file for the watcher group, with API read
access through its supplementary group. The private registrar key is readable
only by its service group. A `ReadWritePaths` directive does not create folders
or grant Unix ownership; prepare those explicitly.

## Configuration boundaries

The JSON registrar template is disabled. Its public key placeholder must be
replaced with your own provisioned role's public key. Keeper defaults to dry run.
API secret values are left empty; provision them privately. Do not put keys,
credentials or actual user databases in the repository.

The templates show the published Shellnet contract IDs for orientation. To
create wallets in an independent deployment, first deploy your own contract
set, configure your registrar role, and replace every dependent identifier,
code hash and public origin. You cannot activate wallets on the owner's contract
using a newly generated, unrecognized registrar key.

Endpoint and DApp bindings also exist in compiled browser/native code. Configure
`shellnet/network.mjs`, rebuild all copies, and align registrar metadata and
archive scope. Custom hostnames require a reviewed change to the origin allowlist
in that file and the corresponding CSP/origin checks. The builders intentionally
accept only the published Shellnet host or loopback origins by default.

A label such as `mainnet` in an instance name is not a network selector. The
unmodified Mainnet API has source-level bindings, including its archive path;
some overrides in the example API environment apply to the generated Shellnet
runtime only. A separate Mainnet installation needs its own reviewed path,
origin and native-binding adaptation; do not start these examples as an assumed
Mainnet clone.

## Provision privately

Store the registrar signing key and its recoverable backup before enabling any
network action. The API and watcher must share a new random watcher secret.
Generate new Web Push and agent-storage keys for this instance. Existing helpers
`web/server/create-push-config.cjs` and `create-agent-key.cjs` write private files
without printing their values and refuse to overwrite existing files. Review
their default origin/path before use. Import their settings into your private
API environment without committing the files or echoing values to shared logs.

`AI_API_KEY` is needed only for the explanatory assistant. An empty key does not
grant access to another deployment's AI account. Independently provision it.

## Example activation order

1. Build the network-specific sources and provision matching binaries/runtime.
2. Fill and validate configuration; keep registrar disabled and keeper dry.
3. Initialize the permanent archive once and the registrar journal once.
4. Start API and disabled registrar; check loopback health and public routing.
5. Start watcher; verify scope/cursors and internal authentication.
6. Run the keeper in one-cycle dry mode and inspect proposed calls.
7. Only after role/funding/identity checks, enable registration and live keeper.
8. Exercise user flows with your own Shellnet wallets and reconcile recipients.

Example unit names are `4all-review-api@shellnet`,
`4all-review-registrar@shellnet`, `4all-review-watcher@shellnet`, and
`4all-review-keeper@shellnet`. They intentionally differ from production names.
The templates declare network ordering, not proof that contracts or upstream
APIs are ready. The registrar intentionally has no automatic crash restart;
reconcile journal/lock state first. No commands in this directory are executed
by CI or by the normal website build.
