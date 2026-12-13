// Optional key options may contain quoted spaces, e.g. command="sysupgrade --create-backup -",no-pty.
const KEY_LINE = /^((?:[^\s"]|"[^"]*")+\s+)?(ssh-(rsa|ed25519|dss)|ecdsa-sha2-nistp\d+|sk-\S+) [A-Za-z0-9+/=]+( .*)?$/;

export function invalidKeyLines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !KEY_LINE.test(l));
}
