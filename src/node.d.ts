declare module 'node:fs/promises' {
  export interface Dirent {
    name: string
    isDirectory(): boolean
    isFile(): boolean
    isSymbolicLink(): boolean
  }
  export interface Stats {
    size: number
    isDirectory(): boolean
    isFile(): boolean
  }
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function stat(path: string): Promise<Stats>
  export function realpath(path: string): Promise<string>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function writeFile(path: string, data: string): Promise<void>
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>
  export function rename(from: string, to: string): Promise<void>
  export function symlink(target: string, path: string): Promise<void>
}

declare module 'node:path' {
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export function relative(from: string, to: string): string
  export function dirname(path: string): string
  export function basename(path: string): string
  export const sep: string
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number; encoding: 'utf8' },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): void
}
