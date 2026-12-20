# Security policy

Agent Flight Recorder is a security product: its job is to produce records that can be trusted. We treat security reports as top priority.

## Reporting a vulnerability

Email **contact@noct-tech.com.au** with the subject line `AFR security report`. Please include:

- what you found and where (package, file, version or commit)
- steps to reproduce
- what an attacker could do with it

Do not open a public GitHub issue for a vulnerability.

## What counts as a vulnerability

Anything that lets someone:

- change, remove or reorder recorded events without `afr verify` detecting it
- forge or alter a signed receipt
- recover secrets that redaction should have removed
- run code or inject content through recorded data shown in the viewer

## Supported versions

No release has been published yet. This section will list supported versions from the first release.

## Known limits

- **Key file permissions on Windows.** On Linux and macOS, private signing keys are created readable only by their owner (file mode 0600 in a 0700 folder). Windows ignores these modes; the key folder takes the access rules of the user profile it sits in. Keep the AFR data folder inside your own user profile on Windows.
- **Key folder needs hard links.** The first signing key is claimed with an exclusive hard link, so processes that start at the same time share one identity. The key folder must be on a file system that supports hard links (ext4, APFS, NTFS). Where a hard link is refused (some network shares, FAT32 or locked-down sandboxes), creating the first key fails with an error rather than falling back to last-writer-wins. Windows support is tested in CI on Linux only so far; it has not yet been tested on an unrestricted NTFS volume.
- **What a signature proves.** A valid receipt proves the run log was not changed after it was sealed, by whoever holds the signing key. It does not prove who that is. To check the signer, verify against a list of key IDs you trust (`trustedKeyIds`).
- **Write-time honesty.** A hash chain cannot prove that an agent with full control of the recording machine did not lie when the events were first written.
