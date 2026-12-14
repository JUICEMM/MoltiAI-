import { describe, expect, it } from 'vitest';
import { agentRunsKey, loadAgentRuns, migratePreV2Storage, saveAgentRuns, WORKSPACE_ID, workspaceSessionFor } from '../src/storage';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
}

describe('pre-V2 browser storage migration', () => {
  it('moves old Sales OS and agent-run data to the V2 workspace keys and drops the old local sign-in', () => {
    const storage = new MemoryStorage();
    storage.setItem('moltiai:sales-os:v1:ws_moltiai_michael', '{"leads":[],"audit":[]}');
    storage.setItem('moltiai-agent-runs:ws_moltiai_michael', '[{"id":"r1"}]');
    storage.setItem('moltiai:workspace-session:v1', '{}');
    storage.setItem('moltiai:workspace-verifiers:v1', '{}');
    migratePreV2Storage(storage);
    expect(storage.getItem(`moltiai:sales-os:v1:${WORKSPACE_ID}`)).toBe('{"leads":[],"audit":[]}');
    expect(storage.getItem(agentRunsKey(WORKSPACE_ID))).toBe('[{"id":"r1"}]');
    expect(storage.getItem('moltiai:sales-os:v1:ws_moltiai_michael')).toBeNull();
    expect(storage.getItem('moltiai:workspace-session:v1')).toBeNull();
    expect(storage.getItem('moltiai:workspace-verifiers:v1')).toBeNull();
  });

  it('never overwrites data already saved under the V2 key', () => {
    const storage = new MemoryStorage();
    storage.setItem('moltiai-agent-runs:ws_moltiai_michael', '[{"id":"old"}]');
    storage.setItem(agentRunsKey(WORKSPACE_ID), '[{"id":"new"}]');
    migratePreV2Storage(storage);
    expect(storage.getItem(agentRunsKey(WORKSPACE_ID))).toBe('[{"id":"new"}]');
  });

  it('survives blocked storage', () => {
    const blocked = { getItem() { throw new Error('blocked'); } } as unknown as Storage;
    expect(() => migratePreV2Storage(blocked)).not.toThrow();
    expect(loadAgentRuns(WORKSPACE_ID, blocked)).toEqual([]);
    expect(() => saveAgentRuns(WORKSPACE_ID, [], blocked)).not.toThrow();
  });

  it('ignores corrupted run history', () => {
    const storage = new MemoryStorage();
    storage.setItem(agentRunsKey(WORKSPACE_ID), '{not json');
    expect(loadAgentRuns(WORKSPACE_ID, storage)).toEqual([]);
  });

  it('the workspace comes from the signed-in email, not a hard-coded account', () => {
    expect(workspaceSessionFor('someone@moltiai.com')).toMatchObject({ email: 'someone@moltiai.com', workspaceId: WORKSPACE_ID });
  });
});
