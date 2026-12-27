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
  assert.deepEqual(calls, [['press', '새로운 사이드 채팅'], ['focus', '메시지 보내기'], ['set-value', '메시지 보내기'], ['press', '보내기']]);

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

// Rows captured from Muse 20.1 while it worked in its browser.
const taskCard = (detail, control) => group(group(txt('브라우저')), txt(detail), button(control), button('답장하기'));
const workingCard = taskCard('두 번째 페이지 열기', '브라우저 세션 열기');
const finishedCard = taskCard('완료됨 · 웹 페이지 제목 확인', '브라우저 미리 보기 열기');

test('a browser task keeps the chat running until the answer after it arrives', async () => {
  assert.equal(currentMuseUi(view(question, answer('확인 중이야'), workingCard)).status, 'running');
  assert.equal(currentMuseUi(view(question, answer('확인 중이야'), finishedCard)).answerPending, true);
  assert.equal(currentMuseUi(view(question, finishedCard, answer('끝'))).answerPending, undefined);
  assert.equal(currentMuseUi(view(question, workingCard, question)).status, 'waiting');

  const steps = [view(question, workingCard), ...Array(5).fill(view(question, finishedCard)), view(question, finishedCard, answer('끝'))];
  let index = 0;
  const helper = async () => ({ ok: true, snapshot: steps[Math.min(index++, steps.length - 1)] });
  const result = await waitForMuseResponse({ helper, intervalMs: 1, stableMs: 0, taskStableMs: 5_000 });
  assert.match(result.response.content, /끝$/);
});

test('a new side chat opens from another side chat through the Korean chat list', async () => {
  const back = button('기본 채팅으로 돌아가기');
  const list = button('채팅 채팅 및 사이드 채팅 열기');
  let snapshot = group(back, chat(question), composer());
  const calls = [];
  const helper = async (command, args) => {
    if (command === 'snapshot') return { ok: true, snapshot };
    calls.push(args[0]);
    if (args[0] === back.title) snapshot = group(list, chat(question), composer());
    if (args[0] === list.title) snapshot = group(list, button('새로운 사이드 채팅'), chat(question), composer());
    if (args[0] === '새로운 사이드 채팅') snapshot = group(back, chat(), composer());
    return { ok: true };
  };
  assert.ok((await openNewMuseSideChat({ helper })).created);
  assert.deepEqual(calls, [back.title, list.title, '새로운 사이드 채팅']);

  snapshot = group(back, chat(question), composer('쓰던 초안'));
  await assert.rejects(openNewMuseSideChat({ helper }), { code: 'composer_not_empty' });
  assert.equal(calls.length, 3);
});

test('a composer that drops the first text is written again, and one that never takes it sends nothing', async () => {
  const run = async (acceptAt) => {
    let snapshot = view();
    let writes = 0;
    const pressed = [];
    const helper = async (command, args, options) => {
      if (command === 'snapshot') return { ok: true, snapshot };
      if (command === 'set-value' && ++writes === acceptAt) snapshot = group(chat(), composer(options.input), button('보내기'));
      if (command === 'press') { pressed.push(args[0]); snapshot = view(question); }
      return { ok: true };
    };
    return { sent: await sendCurrentMuseMessage('연결 확인', { helper }).catch((error) => error.code), writes, pressed };
  };
  const second = await run(2);
  assert.ok(second.sent.accepted);
  assert.deepEqual([second.writes, second.pressed], [2, ['보내기']]);
  assert.deepEqual(await run(Infinity), { sent: 'composer_ignored_text', writes: 3, pressed: [] });
});
