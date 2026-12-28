import { expect, it } from 'vitest';
import { limitTools, type Tools } from '../src/tools.ts';

const signal = new AbortController().signal;

function fakeTools() {
  const calls: [string, Record<string, unknown>][] = [];
  const parameters = { type: 'object', properties: { query: {}, file_ids: {} } };
  const tools: Tools = {
    list: [{ name: 'search_files', description: '', parameters }],
    call: async (name, input) => {
      calls.push([name, input]);
      return { text: '', isError: false };
    },
    close: async () => {},
  };
  return { calls, tools };
}

it('sets the files itself, whatever the model sends', async () => {
  const { calls, tools } = fakeTools();
  const limited = limitTools(tools, ['a']);
  await limited.call('search_files', { query: 'q', file_ids: ['b'] }, signal);
  await limited.call('list_files', {}, signal);
  await limitTools(tools, []).call('search_files', { query: 'q' }, signal);
  expect(calls).toEqual([
    ['search_files', { query: 'q', file_ids: ['a'] }],
    ['list_files', { file_ids: ['a'] }],
    ['search_files', { query: 'q', file_ids: [] }],
  ]);
  expect(limited.list[0]!.parameters).toEqual({ type: 'object', properties: { query: {} } });
});

it('refuses other files in tools that take one file', async () => {
  const { calls, tools } = fakeTools();
  const limited = limitTools(tools, ['a']);
  expect((await limited.call('read_file', { file_id: 'b' }, signal)).isError).toBe(true);
  expect((await limited.call('read_file', { file_id: 'a' }, signal)).isError).toBe(false);
  expect(calls).toEqual([['read_file', { file_id: 'a' }]]);
});

it('changes nothing without a limit, except that the model cannot invent one', async () => {
  const { calls, tools } = fakeTools();
  await limitTools(tools).call('search_files', { query: 'q', file_ids: ['invented'] }, signal);
  expect(calls).toEqual([['search_files', { query: 'q' }]]);
});
