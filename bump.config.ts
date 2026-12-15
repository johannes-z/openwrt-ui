import { execFileSync } from 'node:child_process';
import { defineConfig } from 'bumpp';

const CHANGELOG = 'CHANGELOG.md';

export default defineConfig({
  files: ['package.json', 'openwrt/Makefile'],
  // Runs after the version bump and before the commit, so the changelog lands in the release commit.
  execute: (operation) => {
    execFileSync('git-cliff', ['--tag', `v${operation.state.newVersion}`, '--output', CHANGELOG], { stdio: 'inherit' });
    operation.update({ updatedFiles: [...operation.state.updatedFiles, CHANGELOG] });
  },
});
