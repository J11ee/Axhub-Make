import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { FREE_PRD_PREFIX, type PrdGitChange, type PrdGitRelease, type PrdGitTopic } from '../common/prdGit.ts';
import { PrdGitError } from './prdGitWorkspace.ts';

type PageChange = NonNullable<PrdGitRelease['prototypeChanges']>[number];

function byPage(changes: PrdGitChange[], prototypeChanges: PageChange[], pageTitles: Readonly<Record<string, string>>) {
  const pages = new Map<string, { pageId: string; title: string; prototype?: { kind: PageChange['kind']; description: string }; prd?: PrdGitTopic[] }>();
  for (const { pageId, kind, description } of prototypeChanges) {
    pages.set(pageId, { pageId, title: pageTitles[pageId], prototype: { kind, description: description || '本页原型简述' } });
  }
  for (const { pageId, id } of changes) {
    const page = pages.get(pageId) ?? { pageId, title: pageTitles[pageId] };
    (page.prd ??= []).push({ changeIds: [id], description: '本项业务变更简述' });
    pages.set(pageId, page);
  }
  return {
    pages: [...pages.values()].filter(({ pageId }) => !pageId.startsWith(FREE_PRD_PREFIX)),
    freeDocuments: [...pages.values()].filter(({ pageId }) => pageId.startsWith(FREE_PRD_PREFIX)),
  };
}

export function releaseRecordTemplate(draftId: string, prototypeId: string, prototypeName: string, generatedAt: string,
  commitHash: string, previousCommitHash: string | undefined, changes: PrdGitChange[], prototypeChanges: PageChange[],
  pageTitles: Readonly<Record<string, string>>) {
  return {
    release: {
      id: createHash('sha256').update('prd-git-release-record:' + draftId).digest('hex'),
      prototypeId, prototypeName, generatedAt, commitHash, previousCommitHash: previousCommitHash ?? null, versionName: '本次版本名称',
    },
    summary: '本次发布摘要',
    details: byPage(changes, prototypeChanges, pageTitles),
  };
}

export function readReleaseRecord(file: string, template: ReturnType<typeof releaseRecordTemplate>, prototypeChanges: PageChange[]) {
  const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  function invalid(): never {
    throw new PrdGitError('发布记录与本次原型、Git 提交或差异明细不匹配。请按提示词重新生成发布记录。');
  }
  function object(input: unknown, fields: string[]): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
    if (Object.keys(input).length !== fields.length || fields.some((key) => !Object.hasOwn(input, key))) invalid();
    return input as Record<string, unknown>;
  }
  function string(input: unknown, limit: number) {
    if (typeof input !== 'string' || !input.trim() || input.length > limit) invalid();
    return input.trim();
  }
  const record = object(value, Object.keys(template));
  const release = object(record.release, Object.keys(template.release));
  for (const key of ['id', 'prototypeId', 'prototypeName', 'generatedAt', 'commitHash', 'previousCommitHash'] as const) {
    if (release[key] !== template.release[key]) invalid();
  }
  const versionName = string(release.versionName, 200);
  const summary = string(record.summary, 4000);
  const details = object(record.details, Object.keys(template.details));
  const prdTopics: PrdGitTopic[] = [];
  const prototypeDescriptions = new Map<string, string>();
  for (const group of ['pages', 'freeDocuments'] as const) {
    const expected = new Map(template.details[group].map((page) => [page.pageId, page]));
    const actual = details[group];
    if (!Array.isArray(actual) || actual.length !== expected.size) invalid();
    for (const item of actual) {
      const entry = expected.get(item?.pageId);
      if (!entry) invalid();
      expected.delete(entry.pageId);
      const page = object(item, Object.keys(entry));
      if (page.title !== entry.title) invalid();
      if (entry.prototype) {
        const change = object(page.prototype, Object.keys(entry.prototype));
        if (change.kind !== entry.prototype.kind) invalid();
        prototypeDescriptions.set(entry.pageId, string(change.description, 2000));
      }
      if (entry.prd) {
        const ids = new Set(entry.prd.flatMap(({ changeIds }) => changeIds));
        if (!Array.isArray(page.prd)) invalid();
        for (const item of page.prd) {
          const topic = object(item, ['changeIds', 'description']);
          if (!Array.isArray(topic.changeIds) || !topic.changeIds.length) invalid();
          const changeIds = topic.changeIds.map((id: unknown) => {
            if (typeof id !== 'string' || !ids.delete(id)) invalid();
            return id;
          });
          prdTopics.push({ changeIds, description: string(topic.description, 2000) });
        }
        if (ids.size) invalid();
      }
    }
  }
  return { versionName, summary, descriptions: {}, prdTopics,
    prototypeChanges: prototypeChanges.map((change) => ({ ...change, description: prototypeDescriptions.get(change.pageId)! })) };
}
