import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execGit } from './managementApi.git.ts';

export interface GitRecording {
  record: boolean;
  updatedAt?: string;
}

function recordingFile(root: string): string {
  const dotGit = path.join(root, '.git');
  if (fs.statSync(dotGit).isDirectory()) return path.join(dotGit, 'axhub-recording.json');
  const pointer = fs.readFileSync(dotGit, 'utf8').trim().match(/^gitdir: (.+)$/u)?.[1];
  if (!pointer) throw new Error('无法定位当前项目的 Git 元数据目录');
  return path.resolve(root, pointer, 'axhub-recording.json');
}

function readRecordingFile(root: string): string {
  const file = recordingFile(root);
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '{}';
    throw error;
  }
}

export function readRecordings(root: string): Record<string, GitRecording> {
  return JSON.parse(readRecordingFile(root));
}

export function recordingStamp(root: string): string {
  return createHash('sha256').update(readRecordingFile(root)).digest('hex');
}

export function writeRecording(root: string, hash: string, record: boolean): GitRecording {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(hash)) throw new Error('需要完整的 Git 提交哈希');
  const file = recordingFile(root);
  const recordings = readRecordings(root);
  const value = { record, updatedAt: new Date().toISOString() };
  const pending = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(pending, JSON.stringify({ ...recordings, [hash]: value }, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(pending, { force: true });
  }
  return value;
}

export async function recordingHistory(root: string, prototypeId: string, head: string, extraPaths: string[]) {
  const [scope, ...related] = extraPaths.length ? extraPaths : [`src/prototypes/${prototypeId}`];
  const paths = [scope, ...new Set(related.filter((file) => file !== scope && !file.startsWith(`${scope}/`)))];
  const { stdout } = await execGit(['--literal-pathspecs', 'log', '--first-parent', '--format=%H%x00%s%x00', head, '--', ...paths], root);
  const recordings = readRecordings(root);
  const fields = stdout.split('\0');
  const result: Array<{ hash: string; message: string } & GitRecording> = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const hash = fields[i].trim();
    if (hash) result.push({ hash, message: fields[i + 1], ...(recordings[hash] ?? { record: true }) });
  }
  return result;
}
