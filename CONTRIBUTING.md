# Contributing

Contributions are welcome.

Useful contributions include protocol critiques, schema improvements, reference implementations, adapters, conformance tests, examples, security analysis, and alternative governance models.

Keep proposals small and explain compatibility impact.

For substantial semantic changes, create an RFC-style proposal under proposals/.
## Publishing

Release tags run the full conformance matrix and produce a tested npm tarball in
the Actions run. The GitHub tag is an installable source distribution.

To enable npm delivery, first establish publication rights for
`trigger-mcp-proxy` on npm and configure its GitHub Actions trusted publisher
for `mowdmd/trigger-protocol` and `publish.yml`. Then set the GitHub repository
Actions variable `NPM_PUBLISH_ENABLED` to `true`. Subsequent release tags
publish the tested tarball automatically. When enabled, a registry rejection
fails the publish job. For the existing rc.2 tag, rerun its failed publish job
after granting npm access.
