# Installing and using Agent Flight Recorder

It's a black box for your agents.

This guide is for buyers and for anyone you send a recorded run to. It covers the `afr` command-line tool from the release download (`noct-tech-agent-flight-recorder-0.1.0.tgz`).

## What you need

- **Node.js 22.13 or later.** Check with `node -v`.
- Nothing else. The download includes every dependency, and the tool works offline.

**Tested:** Linux with Node 22.23 (install, verify, tamper detection). Windows and macOS are not tested yet. Until they are, treat them as unconfirmed.

## 1. Check the download

Before installing, compare the SHA-256 of `noct-tech-agent-flight-recorder-0.1.0.tgz` with the one published next to the download:

```sh
sha256sum noct-tech-agent-flight-recorder-0.1.0.tgz                        # Linux
shasum -a 256 noct-tech-agent-flight-recorder-0.1.0.tgz                    # macOS
Get-FileHash noct-tech-agent-flight-recorder-0.1.0.tgz -Algorithm SHA256   # Windows PowerShell
```

If they differ, don't install it. Tell us at the address in `SECURITY.md`.

## 2. Install

Unpack it into a folder you will keep, then link the `afr` command:

```sh
mkdir -p ~/tools && tar -xzf noct-tech-agent-flight-recorder-0.1.0.tgz -C ~/tools
npm install -g ~/tools/afr-cli
afr --help
```

`npm install -g` links to that folder rather than copying it. If you move or delete `~/tools/afr-cli`, the `afr` command stops working.

**Without a global install**, run it directly:

```sh
node ~/tools/afr-cli/dist/main.js --help
```

Each run prints `ExperimentalWarning: SQLite is an experimental feature`. That comes from Node's built-in SQLite, which the recorder uses. It is expected and does not affect results.

## 3. Check a run someone sent you

You need two things from the sender:

- the bundle (`report.afr`);
- their **public** key file (`signer.pub.json`).

Get the **key ID** they expect through a different channel from the files. A message or a phone call both work. Matching key IDs are what tell you the key really is theirs.

```sh
afr verify report.afr --trusted-keys signer.pub.json
```

| Result                                        | Meaning                                                                                                                                               |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PASS` and "That key is on your trusted list" | Nothing in the run was changed after signing, and it was signed by the key you trust. Confirm the printed key ID matches the one the sender gave you. |
| `PASS` and "No trusted-key list given"        | The run is unchanged since signing, but the result says nothing about **who** signed it. Add `--trusted-keys`.                                        |
| `FAIL`                                        | The bundle was changed, cut short or damaged, or the signer isn't on your list. Don't rely on it.                                                     |

Exit codes for scripts: `0` verified, `1` failed, `2` wrong usage, `3` file or key error.

## 4. Record and send your own runs

| Step                                | Command                                                        |
| ----------------------------------- | -------------------------------------------------------------- |
| Create a signing key, once          | `afr keys create --dir <recorder-folder>`                      |
| Export a finished run               | `afr export <run-id> --dir <recorder-folder> --out report.afr` |
| Publish your public key             | `afr keys show --dir <recorder-folder> > signer.pub.json`      |
| Find your key ID to give recipients | `afr keys list --dir <recorder-folder>`                        |

Send `report.afr` and `signer.pub.json` together. Send the key ID separately.

## Trusted keys: rules that matter

- **Never send the private key.** `afr keys show` only ever prints the public key. The private key stays in the recorder folder, so back that folder up and restrict who can read it (see `SECURITY.md`).
- **A trusted-key file** can hold one public key, one key ID, or a JSON array of either. Keep one file per sender, or combine several senders in an array.
- **Rotating keys:** `afr keys rotate` makes a new active key. Runs signed earlier keep the old key ID, so leave the old ID on recipients' trusted lists for as long as those runs need checking.
