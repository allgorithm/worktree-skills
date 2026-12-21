declare const process: {
  readonly platform: string
}

declare interface Buffer extends Uint8Array {
  subarray(start?: number, end?: number): Buffer
  lastIndexOf(value: number): number
  toString(encoding?: 'utf8'): string
}

declare const Buffer: {
  alloc(size: number): Buffer
}

declare module 'node:fs/promises' {
  export interface Dirent {
    name: string
    isDirectory(): boolean
    isFile(): boolean
    isSymbolicLink(): boolean
  }
  export interface Stats {
    size: number
    mtimeMs: number
    isDirectory(): boolean
    isFile(): boolean
    isSymbolicLink(): boolean
  }
  export interface FileHandle {
    read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
    close(): Promise<void>
  }
  export function open(path: string, flags: string | number): Promise<FileHandle>
  export function readdir(path: string): Promise<string[]>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function copyFile(src: string, dest: string): Promise<void>
  export function lstat(path: string): Promise<Stats>
  export function stat(path: string): Promise<Stats>
  export function realpath(path: string): Promise<string>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>
  export function writeFile(path: string, data: string): Promise<void>
  export function appendFile(path: string, data: string): Promise<void>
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
  export interface ChildProcess {
    stdin: {
      end(chunk?: string): void
    }
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
    on(event: string, listener: (...args: unknown[]) => void): void
    kill(): void
    unref(): void
  }
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number; encoding: 'utf8' },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): void
  export function spawn(
    command: string,
    args: readonly string[],
    options?: { stdio?: 'ignore' | 'pipe' | readonly ('ignore' | 'pipe')[]; detached?: boolean }
  ): ChildProcess
}
