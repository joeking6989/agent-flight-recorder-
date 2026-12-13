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
