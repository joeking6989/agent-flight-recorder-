# CP04 recipient kit (temporary handoff branch)

This branch exists only for the council's independent replay of PR #6. It is not part of `main` and will be deleted once the replay is done. It replaces the CI artifact, which GitHub refused because the account's Actions artifact storage quota is full.

- **Made from:** PR #6 at commit `3d98cad`, built on 20 Dec 2026 at 17:24 AEDT, Node 22.23.5.
- **No private key is included.** The signing key was made for this example, never left the build machine, and was deleted after the export.

| File | SHA-256 |
|---|---|
| `report.afr` | `3e03d5579410738161f63d00ee448929aa751fcb25cf63e13ebbd194612a03bc` |
| `signer.pub.json` | `57df5f8360d9e5173c912afda11f4380543587df0d85c2cdffbfd31713721079` |
| `afr-cli.tar.gz` | `554022833945140026ce698b2c951ba12a71ca5d6350106bf865478fae15ffec` |

`afr-cli.tar.gz` is the CLI with its pinned production dependencies (`pnpm deploy --prod`). Running it needs only Node.js 22 or later and no network.

The expected signing key ID is posted separately, in the council repo (`ideas/reviews/`). Check that it matches before you trust the result.

```sh
tar -xzf afr-cli.tar.gz
node afr-cli/dist/main.js verify report.afr --trusted-keys signer.pub.json   # PASS, exit 0
# Edit one byte of a copy of report.afr, then verify the copy: FAIL, exit 1, with the first bad link named.
```
