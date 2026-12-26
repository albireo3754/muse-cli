import assert from 'node:assert/strict';
import test from 'node:test';

import { runCli } from '../src/cli/run.mjs';
import { openNewMuseSideChat, sendCurrentMuseMessage, waitForMuseResponse } from '../src/platform/macos/muse-actions.mjs';
import { currentMuseUi } from '../src/platform/macos/muse-ui.mjs';

const node = (role, title, children = [], value = '') => ({ role, title, children, value });
const txt = (value) => node('AXStaticText', '', [], value);
const button = (title) => node('AXButton', title);
const group = (...children) => node('AXGroup', '', children);
const chat = (...rows) => node('AXGroup', '채팅 메시지', rows);
const composer = (value = '') => node('AXTextArea', '메시지 보내기', [], value);
const view = (...rows) => group(button('새로운 사이드 채팅'), chat(...rows), composer());

const question = group(txt('나:'), group(txt('연결 확인')));
const answer = (value) => group(group(txt(value)), node('AXPopUpButton', '추가 옵션'));
const showing = (snapshot) => async () => ({ ok: true, snapshot });
// Rows captured from Muse 20.1 when a message did not reach the server.
const undelivered = view(
  group(txt('오전 2:21')),
  question,
  group(node('AXPopUpButton', '추가 옵션')),
  { ...group(txt('전달 확인되지 않음')), subrole: 'AXApplicationAlert' },
  button('다시 시도'),
);
const sending = view(question, group(txt('아직 전송 중')));

test('Korean Muse 17.1 rows report waiting, running and completed', () => {
  assert.equal(currentMuseUi(view(question)).status, 'waiting');
  assert.equal(currentMuseUi(group(view(question), button('응답 중지'))).status, 'running');

  const replied = currentMuseUi(view(question, answer('첫째'), answer('둘째'), group(button('답장'))));
  assert.equal(replied.status, 'completed');
  assert.deepEqual(replied.messages, [
    { role: 'user', content: '연결 확인' },
    { role: 'assistant', content: '첫째\n둘째' },
  ]);
});

test('Korean Muse 20.1 rows ignore controls, timestamps and repeated table cells', () => {
  const table = node('AXTable', '', [node('AXRow', '', [txt('views')]), node('AXColumn', '', [txt('views')])]);
  const ui = currentMuseUi(view(
    group(txt('오후 4:21')),
    question,
    group(node('AXPopUpButton', '추가 옵션')),
    group(button('응답 복사')),
    group(button('답장하기')),
    group(group(txt('결과'), table)),
  ));
  assert.equal(ui.status, 'completed');
  assert.equal(ui.messages.at(-1).content, '결과\nviews');
  assert.equal(currentMuseUi(view(group(txt('오후 4:21')), question)).status, 'waiting');
});

test('delivery notices describe the user message instead of becoming a response', () => {
  const failed = currentMuseUi(undelivered);
  assert.equal(failed.status, 'undelivered');
  assert.deepEqual(failed.messages, [{ role: 'user', content: '연결 확인', delivery: 'undelivered' }]);
  assert.equal(currentMuseUi(sending).status, 'sending');

  const unknownAlert = { ...group(txt('새로운 알림')), subrole: 'AXApplicationAlert' };
  assert.equal(currentMuseUi(view(question, unknownAlert)).status, 'waiting');

  const english = node('AXGroup', 'Chat messages', [group(txt('You:'), txt('hi')), group(txt('Delivery not confirmed'))]);
  assert.equal(currentMuseUi(group(english)).status, 'undelivered');
});

test('waiting fails on an undelivered message and never completes while sending', async () => {
  await assert.rejects(waitForMuseResponse({ helper: showing(undelivered) }), { code: 'message_not_delivered' });

  const pending = await waitForMuseResponse({ helper: showing(sending), timeoutMs: 5, intervalMs: 1, stableMs: 0 });
  assert.equal(pending.completed, false);
  assert.equal(pending.status, 'sending');

  const result = await runCli(['chat', 'wait', '--json'], { accessibilityHelper: showing(undelivered) });
  assert.equal(result.exitCode, 1);
  assert.equal(JSON.parse(result.output).error.code, 'message_not_delivered');
});

test('a side chat is created and a message sent without activating Muse', async () => {
  let snapshot = view();
  const calls = [];
  const helper = async (command, args, options) => {
    if (command === 'snapshot') return { ok: true, snapshot };
    calls.push([command, ...args]);
    if (command === 'set-value') snapshot = group(chat(), composer(options.input), button('보내기'));
    if (args[0] === '보내기') snapshot = view(question);
    return { ok: true };
  };

  assert.ok((await openNewMuseSideChat({ helper })).created);
  assert.ok((await sendCurrentMuseMessage('연결 확인', { helper })).accepted);
  assert.deepEqual(calls, [['press', '새로운 사이드 채팅'], ['set-value', '메시지 보내기'], ['press', '보내기']]);

  snapshot = view(question, answer('완료'));
  assert.equal((await waitForMuseResponse({ helper, stableMs: 0 })).response.content, '완료');
});

test('sending refuses drafts, empty messages and open dialogs', async () => {
  const send = (message, snapshot) => sendCurrentMuseMessage(message, { helper: showing(snapshot) });
  const dialog = { ...node('AXGroup', '설정'), subrole: 'AXApplicationDialog' };
  await assert.rejects(send('연결 확인', group(chat(), composer('쓰던 초안'))), { code: 'composer_not_empty' });
  await assert.rejects(send('  ', view()), { code: 'missing_input' });
  await assert.rejects(send('연결 확인', group(chat(), dialog)), { code: 'muse_dialog_open' });
});
