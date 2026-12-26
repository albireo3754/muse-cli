import { setTimeout as delay } from 'node:timers/promises';

import { CliError } from '../../core/errors.mjs';
import { SNAPSHOT_ARGS, perform, runAccessibilityHelper, takeSnapshot } from './accessibility.mjs';
import { currentMuseUi, descendants } from './muse-ui.mjs';

const COMPOSER_LABELS = ['메시지 보내기', 'Send a message', 'Send message', 'Message'];
const SEND_LABELS = ['보내기', '전송', 'Send', 'Send message'];
const NEW_CHAT_LABELS = ['New side chat', '새로운 사이드 채팅'];

export async function readUi(helper) {
  return currentMuseUi((await takeSnapshot(helper)).snapshot);
}

const findNode = (root, test) => descendants(root).find(test);

// Returns the first title or description that passes, because helper actions address controls by label.
function findLabel(root, test, role) {
  return descendants(root)
    .filter((node) => (!role || node.role === role) && node.enabled !== false)
    .flatMap((node) => [node.title, node.description])
    .find((label) => typeof label === 'string' && test(label));
}

const squash = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

function sameText(shown, sent) {
  const a = squash(shown);
  const b = squash(sent);
  return a === b || (b.length >= 40 && a.slice(0, 40) === b.slice(0, 40));
}

const isComposer = (node) => node.role === 'AXTextArea' && typeof node.title === 'string' &&
  (COMPOSER_LABELS.includes(node.title) || node.title.startsWith('Message in ') || node.title.endsWith('메시지 보내기'));

// Sets the composer through AXValue and presses the send button, so Muse does not have
// to be the frontmost app. The helper's 'submit' command would activate Muse instead.
async function submitWithoutFocus(text, helper, snapshot) {
  const composer = findNode(snapshot, isComposer);
  if (!composer) {
    const dialog = findNode(snapshot, (node) => node.subrole === 'AXApplicationDialog');
    if (dialog) {
      const name = dialog.title || dialog.description || 'dialog';
      throw new CliError(`A Muse dialog is open (${name}). Close it first. Nothing sent.`, { code: 'muse_dialog_open' });
    }
    throw new CliError('Muse composer was not found in the window.', { code: 'composer_not_found' });
  }
  if ((composer.value ?? '') !== '') {
    throw new CliError('Existing draft or unreadable composer. Nothing sent.', { code: 'composer_not_empty' });
  }
  await perform(helper, 'set-value', [composer.title], 'Muse composer did not accept the message.', { input: text });

  let sendLabel;
  for (let attempt = 0; attempt < 16 && !sendLabel; attempt += 1) {
    await delay(attempt === 0 ? 0 : 150);
    const data = await helper('snapshot', SNAPSHOT_ARGS);
    if (!data?.ok || !sameText(findNode(data.snapshot, isComposer)?.value, text)) continue;
    sendLabel = findLabel(data.snapshot, (label) => SEND_LABELS.includes(label), 'AXButton');
  }
  if (!sendLabel) {
    throw new CliError('Muse send button did not appear. The text may be left as a draft in the composer.', { code: 'send_button_not_found' });
  }
  await perform(helper, 'press', [sendLabel], 'Muse send button could not be pressed.');
}

export async function sendCurrentMuseMessage(message, {
  helper = runAccessibilityHelper,
  attempts = 12,
  intervalMs = 250,
} = {}) {
  const text = message.trim();
  if (!text) throw new CliError('Message must not be empty.', { code: 'missing_input' });

  const { snapshot } = await takeSnapshot(helper);
  const before = currentMuseUi(snapshot);
  await submitWithoutFocus(text, helper, snapshot);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const current = await readUi(helper);
    const shown = current.messages.findLast((item) => item.role === 'user' && sameText(item.content, text));
    if (shown && current.messages.length > before.messages.length) {
      return { ok: true, accepted: true, agent: current.agent, message: shown };
    }
    if (attempt + 1 < attempts) await delay(intervalMs);
  }
  throw new CliError('Muse did not show the submitted message before verification timed out.', { code: 'message_not_confirmed' });
}

export async function waitForMuseResponse({
  helper = runAccessibilityHelper,
  timeoutMs = 120_000,
  intervalMs = 1_000,
  stableMs = 4_000,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let latest = await readUi(helper);
  let seen = null;
  let seenAt = 0;
  const userIndex = latest.messages.findLastIndex((item) => item.role === 'user');
  if (userIndex < 0) {
    throw new CliError('No visible user message is available to wait on.', { code: 'user_message_not_found' });
  }

  while (true) {
    if (latest.status === 'undelivered') {
      throw new CliError('Muse could not confirm delivery of the message. Check the chat before sending it again.', { code: 'message_not_delivered' });
    }
    const response = latest.messages.slice(userIndex + 1).findLast((item) => item.role === 'assistant');
    // Muse 20.1 has no reliable "generating" control, so a response only counts as
    // finished once its text has stopped changing for stableMs.
    if (response && latest.status !== 'running') {
      if (seen !== response.content) {
        seen = response.content;
        seenAt = Date.now();
      }
      if (Date.now() - seenAt >= stableMs) {
        return { ok: true, completed: true, agent: latest.agent, response };
      }
    } else {
      seen = null;
    }
    if (Date.now() >= deadline) {
      return { ok: true, completed: false, status: latest.status, agent: latest.agent, response: null };
    }
    await delay(Math.min(intervalMs, Math.max(1, deadline - Date.now())));
    latest = await readUi(helper);
  }
}

export async function openNewMuseSideChat({ helper = runAccessibilityHelper } = {}) {
  const newChatLabel = (root) => findLabel(root, (label) => NEW_CHAT_LABELS.includes(label), 'AXButton');
  let { snapshot } = await takeSnapshot(helper);
  let createLabel = newChatLabel(snapshot);
  if (!createLabel) {
    const chatsLabel = findLabel(snapshot, (label) => label.endsWith('Open chat and side chats'));
    if (!chatsLabel) throw new CliError('Muse Chats control was not found.', { code: 'chats_control_not_found' });
    await perform(helper, 'press', [chatsLabel], 'Muse chat panel could not be opened.');
    await delay(300);
    ({ snapshot } = await takeSnapshot(helper));
    createLabel = newChatLabel(snapshot);
    if (!createLabel) throw new CliError('New side chat button not found.', { code: 'side_chat_button_not_found' });
  }
  await perform(helper, 'press', [createLabel], 'Muse could not create a side chat.');
  if (createLabel !== '새로운 사이드 채팅') return { ok: true, created: true };

  const isEmptyComposer = (node) => node.role === 'AXTextArea' && node.title === '메시지 보내기' && node.value === '';
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await delay(250);
    const fresh = await helper('snapshot', SNAPSHOT_ARGS);
    if (!fresh.ok || fresh.truncated) continue;
    if (findNode(fresh.snapshot, isEmptyComposer) && currentMuseUi(fresh.snapshot).messages.length === 0) {
      return { ok: true, created: true };
    }
  }
  throw new CliError('New Muse conversation not confirmed. Nothing sent.', { code: 'side_chat_not_confirmed' });
}
