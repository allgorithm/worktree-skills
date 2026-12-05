import { spawn } from 'node:child_process'

const MAX_NAME = 200

/** Copies the skill name to the system clipboard. */
export async function copySkillName(name: string): Promise<void> {
  const text = name.trim()
  if (!text) throw new Error('This skill has no name to copy.')
  if (text.length > MAX_NAME) throw new Error('This skill name is too long to copy.')
  await writeClipboard(text)
}

function writeClipboard(text: string): Promise<void> {
  if (process.platform === 'darwin') return writeStdin('pbcopy', [], text)
  if (process.platform === 'win32') return writeStdin('clip', [], text)
  return writeStdin('wl-copy', [], text).catch(() => writeStdin('xclip', ['-selection', 'clipboard'], text))
}

function writeStdin(file: string, args: readonly string[], text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['pipe', 'ignore', 'ignore'] })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('The skill name was not copied.'))
    }, 3000)
    const fail = () => {
      clearTimeout(timer)
      reject(new Error('The skill name was not copied.'))
    }
    child.on('error', fail)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else fail()
    })
    child.stdin.end(text)
  })
}
