# Installing Agent Flight Recorder

The store download (`noct-tech-agent-flight-recorder-0.1.0.tgz`) is a release
package of this repository. Installing it is the same as installing a
checkout.

## Requirements

- Node.js 22.13.0 or later
- pnpm 12 (the repository pins `pnpm@12.29.0`; Corepack will provide it)

## Install

```sh
tar -xzf noct-tech-agent-flight-recorder-0.1.0.tgz
cd agent-flight-recorder
corepack enable
pnpm install --frozen-lockfile
pnpm build
```

The command-line tool is now built at `packages/cli/dist/main.js`. Run it
directly:

```sh
node packages/cli/dist/main.js keys
```

Or put it on your PATH as `afr`:

```sh
cd packages/cli && npm link
afr keys
```

## First run

Pick a folder for the recorder's data (keys and runs live there; `--dir`
defaults to the current folder) and create your signing key:

```sh
afr keys create --dir ./afr-data
```

## Try it

The bundled example records a run, seals it and verifies the export:

```sh
node packages/cli/examples/record-and-seal.js ./afr-demo     # prints the run ID
node packages/cli/dist/main.js export <run-id> --dir ./afr-demo --out report.afr
node packages/cli/dist/main.js verify report.afr
```

## Checking who signed a run: trusted keys

`afr verify` on its own proves a bundle has not changed since it was
signed. It does **not** prove who signed it — the output says so:

```text
No trusted-key list given: this proves the run was not changed after
signing, not who signed it.
```

To check the signer, pin their key. Get the signer's key ID or public key
through a channel you already trust — not from the same place the bundle
came from — and pass it with `--trusted-keys`:

```sh
afr verify report.afr --trusted-keys signer.pub.json
```

The trusted-keys file can hold one public key, one key ID, or a JSON array
of either. A bundle signed by any other key then fails with "signed by a
key you have not marked as trusted".

Publish your own key so other people can pin you:

```sh
afr keys show            # prints your active public key; private keys are never printed
```

Publish it somewhere your recipients can check independently (your website
or repository), and tell them your key ID.

When a signer rotates their key, the old key signs the hand-over (kept in
`keys/rotations.jsonl`), so a pinned key stays verifiable across the
rotation — but ask the signer for their new key ID and update your
trusted-keys file; do not accept a new key that arrives with a bundle.

## Licensing

Non-commercial use is free under the PolyForm Noncommercial License
1.0.0. Commercial use needs the commercial licence (see
[LICENCE.md](../LICENCE.md)); the copy delivered with your store purchase
is the one that governs.
