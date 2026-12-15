# Releasing

Releases are made by pushing a Git tag; there are no scheduled or nightly builds. `bun run release` (bumpp, configured in `bump.config.ts`) bumps both versions, regenerates [CHANGELOG.md](../CHANGELOG.md) from the Conventional Commits with git-cliff (`cliff.toml`), commits, tags and pushes in one step. By hand, which leaves CHANGELOG.md unchanged:

```sh
git tag v0.2.0
git push origin v0.2.0
```

The [release workflow](../.github/workflows/release.yml) then lints, tests and builds, packages the UI with `bun scripts/package.ts`, and publishes a GitHub release named after the tag, with that tag's changelog section from git-cliff as release notes and these assets:

| Asset                  | Used by                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `openwrt-ui-<tag>.zip` | Manual installation: the router file layout (`www/`, `usr/`) and `install.sh`, the installer `bun run deploy` also runs |
| `openwrt-ui.tar.gz`    | The one-line installer; same content as the zip, in a format the router can unpack                                      |
| `install.sh`           | The one-line installer itself (`openwrt/online-install.sh`)                                                             |

The last two keep fixed names, so `releases/latest/download/…` always points to the newest release.
