import { timeoutSignal } from '../lib/signals';
import { CLOUD_API, cloudMediaType, cloudPath, MAX_CLOUD_FILE, MAX_CLOUD_PROJECT, MAX_CLOUD_TARGET, posterPaths, type CloudProject, type CloudStorage } from './cloudContract';
import { draftProblems, type Draft } from './drafts';
import type { ProjectViews } from './viewStats';

async function cloudRequest(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`${CLOUD_API}${path}`, { credentials: 'same-origin', redirect: 'manual',
    signal: timeoutSignal(init?.body ? 240000 : 15000), ...init });
  if (response.type === 'opaqueredirect' || response.status === 401 || response.status === 302) {
    throw new Error('Sign in to Cloudflare Access, then refresh the online list.');
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('Cloud publishing is not available on this server yet. Local projects are safe.');
  if (!response.ok) {
    const value = await response.json() as { error?: string };
    throw new Error(value.error ?? 'Cloud request failed. Please try again.');
  }
  return response;
}

export async function listCloudProjects(): Promise<CloudProject[]> {
  const value = await (await cloudRequest('/projects')).json() as { projects: CloudProject[] };
  return value.projects;
}

/** Creator only (behind Access): how often each published project was opened, and on which devices. */
export async function getCloudViews(): Promise<ProjectViews[]> {
  const value = await (await cloudRequest('/views')).json() as { projects: ProjectViews[] };
  return value.projects;
}

export async function getCloudStorage(): Promise<CloudStorage> {
  return await (await cloudRequest('/storage')).json() as CloudStorage;
}

export function buildCloudUpload(draft: Draft): FormData {
  const problems = draftProblems(draft);
  if (problems.length) throw new Error(problems.join(' '));
  if (draft.id !== draft.poster.id || draft.poster.unlisted || draft.poster.gift) throw new Error('Only public projects can be published to the scan library.');
  if (!draft.target?.length || draft.target.length > MAX_CLOUD_TARGET) throw new Error('The scan target is missing or exceeds 2 MB.');
  const paths = posterPaths(draft.poster);
  const form = new FormData();
  form.append('poster', JSON.stringify(draft.poster));
  form.append('target', new Blob([new Uint8Array(draft.target)], { type: 'application/octet-stream' }), 'target.mind');
  let total = draft.target.length;
  for (const path of paths) {
    const file = draft.files[path];
    if (!cloudPath(draft.id, path) || !cloudMediaType(path)) throw new Error('Unsupported cloud file format. Use PNG, JPEG, WebP, AVIF, GIF, MP4, WebM, MOV, MP3, M4A, WAV or OGG.');
    if (!file?.size || file.size > MAX_CLOUD_FILE) throw new Error('A media file is empty or bigger than 95 MB.');
    total += file.size;
    form.append(path, file, path.split('/').pop()!);
  }
  if (total > MAX_CLOUD_PROJECT) throw new Error('This project is over 95 MB, the most one upload can carry. Use shorter or smaller videos.');
  return form;
}

export async function publishCloudProject(draft: Draft, revision?: string): Promise<CloudProject> {
  const body = buildCloudUpload(draft);
  const response = await cloudRequest(`/projects/${encodeURIComponent(draft.id)}`, { method: 'PUT',
    headers: { 'If-Match': revision ?? 'new' }, body });
  return response.json() as Promise<CloudProject>;
}

/** Removes the public copy only. The browser-local finalized project is not touched. */
export async function removeCloudProject(project: CloudProject): Promise<void> {
  await cloudRequest(`/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE', headers: { 'If-Match': project.revision } });
}
