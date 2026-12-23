// Optional build step. Regular server viewers need only Node.
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('../server/', import.meta.url))
execFileSync('cargo', [
  'rustc', '--lib', '--locked', '--target', 'wasm32-unknown-unknown',
  '--profile', 'browser', '--crate-type', 'cdylib', '--target-dir', 'target',
], { cwd: server, stdio: 'inherit' })
mkdirSync(new URL('./src/generated/', import.meta.url), { recursive: true })
copyFileSync(server + 'target/wasm32-unknown-unknown/browser/darkforest.wasm',
  new URL('./src/generated/practice.wasm', import.meta.url))
