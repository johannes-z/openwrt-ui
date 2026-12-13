# Releasing

Releases are made by pushing a Git tag; there are no scheduled or nightly builds.

```sh
git tag v0.2.0
git push origin v0.2.0
```

The [release workflow](../.github/workflows/release.yml) then lints, tests and builds, packages the UI with `bun scripts/package.ts`, and publishes a GitHub release named after the tag with `openwrt-ui-<tag>.zip` attached and generated release notes. The zip contains the router file layout (`www/`, `usr/`) and `install.sh`, the same installer `bun run deploy` runs.
