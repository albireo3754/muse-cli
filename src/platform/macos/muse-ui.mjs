function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function walk(node, parent = null, entries = []) {
  if (!node) {
    return entries;
  }
  const entry = { node, parent };
  entries.push(entry);
  for (const child of node.children ?? []) {
    walk(child, entry, entries);
  }
  return entries;
}

export function descendants(node) {
  return walk(node).map(({ node: descendant }) => descendant);
}

function withoutColumns(node, out = []) {
  // Muse 20.1 exposes table cells twice (AXRow, then AXColumn). Read rows only.
  if (!node || node.role === 'AXColumn') return out;
  out.push(node);
  for (const child of node.children ?? []) withoutColumns(child, out);
  return out;
}

function staticText(node) {
  return withoutColumns(node)
    .filter((descendant) => descendant.role === 'AXStaticText')
    .map((descendant) => text(descendant.value))
    .filter(Boolean);
}

function hasControl(node, titles) {
  return descendants(node).some((descendant) =>
    ['AXButton', 'AXPopUpButton'].includes(descendant.role) && titles.includes(text(descendant.title)));
}

function isTimestamp(value) {
  return /^(?:[A-Z][a-z]{2} \d{1,2} at \d{1,2}:\d{2} [AP]M|Today at \d{1,2}:\d{2} [AP]M)$/.test(value) ||
    /^(?:[^:]{0,24}\s)?(?:오전|오후) \d{1,2}:\d{2}$/.test(value);
}

// Muse shows these in a row of their own below a user message that has not reached the server.
const DELIVERY_LABELS = new Map([
  ['Still sending', 'sending'],
  ['아직 전송 중', 'sending'],
  ['Delivery not confirmed', 'undelivered'],
  ['전달 확인되지 않음', 'undelivered'],
]);

export function currentAgentFromSnapshot(snapshot) {
  for (const { node } of walk(snapshot)) {
    const children = node.children ?? [];
    const composerIndex = children.findIndex((child) =>
      child.role === 'AXButton' && /\bMessage\b/.test(text(child.title)) && /\bSend\b/.test(text(child.title)));
    if (composerIndex < 0) {
      continue;
    }

    const candidates = children
      .slice(composerIndex + 1)
      .filter((child) => child.role === 'AXButton' && text(child.title).length > 0)
      .map((child) => text(child.title));
    if (candidates.length > 0) {
      const duplicate = candidates.find((candidate, index) => candidates.indexOf(candidate) !== index);
      return duplicate ?? candidates[0];
    }
  }

  return expandedAgentFromSnapshot(snapshot)?.name ?? null;
}

function expandedAgentFromSnapshot(snapshot) {
  for (const { node } of walk(snapshot)) {
    const labels = (node.children ?? [])
      .filter((child) => child.role === 'AXStaticText')
      .map((child) => text(child.value))
      .filter(Boolean);
    const status = labels.find((label) => ['Connected', 'Disconnected'].includes(label));
    const name = labels.find((label) => label !== status);
    if (name && status) {
      return { name, status: status.toLowerCase() };
    }
  }
  return null;
}

export function agentsFromSnapshot(snapshot, name = currentAgentFromSnapshot(snapshot)) {
  const expanded = expandedAgentFromSnapshot(snapshot);
  return name ? [{ name, current: true, status: expanded?.name === name ? expanded.status : null }] : [];
}

function messageFromNode(node, values = staticText(node)) {
  if (values.length === 0 || values.every(isTimestamp)) {
    return null;
  }

  const prefixed = values.find((value) => /^(?:User|Assistant) message:/.test(value));
  if (prefixed) {
    const [, role, content] = prefixed.match(/^(User|Assistant) message:\s*(.*)$/s);
    return { role: role.toLowerCase(), content };
  }

  if (values[0] === 'You:' || values[0] === '나:') {
    return { role: 'user', content: values.slice(1).join('\n') };
  }

  if (hasControl(node, ['Reply', 'Copy response', '답장', '응답 복사'])) {
    return { role: 'assistant', content: values.join(' ') };
  }

  return null;
}

// Muse 17.1 kept reply controls inside the response row. Muse 20.1 moved them to
// text-less sibling rows, so any row with text that is neither a timestamp nor a
// user message counts as a response.
function messageFromKoreanRow(row, values) {
  if (row.role !== 'AXGroup' || values.every(isTimestamp)) return null;
  return values[0] === '나:'
    ? { role: 'user', content: values.slice(1).join('\n') }
    : { role: 'assistant', content: values.join('\n') };
}

function messagesFromRows(rows = [], readRow = messageFromNode) {
  const messages = [];
  for (const row of rows) {
    const values = staticText(row);
    const delivery = values.length === 1 ? DELIVERY_LABELS.get(values[0]) : undefined;
    if (delivery) {
      if (messages.at(-1)?.role === 'user') messages.at(-1).delivery = delivery;
      continue;
    }
    // Alerts are Muse's own notices, never part of the conversation.
    if (row.subrole === 'AXApplicationAlert') continue;
    const message = readRow(row, values);
    if (message?.content) messages.push(message);
  }
  return messages;
}

function mergeResponses(messages) {
  const merged = [];
  for (const message of messages) {
    const last = merged.at(-1);
    if (message.role === 'assistant' && last?.role === 'assistant') last.content += `\n${message.content}`;
    else merged.push(message);
  }
  return merged;
}

function lowestCommonAncestor(entries) {
  if (entries.length === 0) {
    return null;
  }
  const chains = entries.map((entry) => {
    const chain = [];
    for (let current = entry; current; current = current.parent) {
      chain.unshift(current);
    }
    return chain;
  });
  let ancestor = null;
  for (let index = 0; index < Math.min(...chains.map((chain) => chain.length)); index += 1) {
    if (chains.every((chain) => chain[index].node === chains[0][index].node)) {
      ancestor = chains[0][index];
    } else {
      break;
    }
  }
  return ancestor;
}

export function currentChatFromSnapshot(snapshot) {
  const entries = walk(snapshot);
  const chatContainer = entries.find(({ node }) => ['Chat messages', '채팅 메시지'].includes(text(node.title)))?.node;
  if (chatContainer?.title === '채팅 메시지') {
    return mergeResponses(messagesFromRows(chatContainer.children, messageFromKoreanRow));
  }
  const messages = messagesFromRows(chatContainer?.children);
  if (messages.length > 0) return messages;

  const markers = entries.filter(({ node }) => {
    const value = text(node.value);
    return node.role === 'AXStaticText' && (value === 'You:' || /^(?:User|Assistant) message:/.test(value));
  });
  if (markers.length === 1) {
    const message = messageFromNode(markers[0].node);
    return message ? [message] : [];
  }
  return messagesFromRows(lowestCommonAncestor(markers)?.node.children);
}

// Muse 20.1 drops the Stop button while it works in its browser. The task card is the
// only sign of that work, and the answer follows a few seconds after the card finishes.
const TASK_RUNNING_LABELS = ['브라우저 세션 열기'];
const TASK_FINISHED_LABELS = ['브라우저 미리 보기 열기'];

function currentTask(snapshot) {
  const rows = descendants(snapshot).find((node) => text(node.title) === '채팅 메시지')?.children ?? [];
  const spoken = rows.filter((row) => !staticText(row).every(isTimestamp));
  const turn = spoken.slice(spoken.findLastIndex((row) => staticText(row)[0] === '나:') + 1);
  if (turn.some((row) => hasControl(row, TASK_RUNNING_LABELS))) return 'running';
  return turn.length > 0 && hasControl(turn.at(-1), TASK_FINISHED_LABELS) ? 'finished' : null;
}

const STOP_LABELS = ['중지', '응답 중지', '생성 중지', '답변 중지', '응답 생성 중지', 'Stop', 'Stop generating'];

function isStopControl(node) {
  if (node.role !== 'AXButton') return false;
  const title = text(node.title);
  return (/\bMessage\b/.test(title) && /\bStop\b/.test(title)) || STOP_LABELS.includes(node.title || node.description);
}

function chatStatus(snapshot, last, task) {
  if (last?.delivery) return last.delivery;
  if (task === 'running' || descendants(snapshot).some(isStopControl)) return 'running';
  if (!last) return 'empty';
  return last.role === 'user' ? 'waiting' : 'completed';
}

export function currentMuseUi(snapshot) {
  const messages = currentChatFromSnapshot(snapshot);
  const agent = currentAgentFromSnapshot(snapshot);
  const task = currentTask(snapshot);
  return {
    agent,
    agents: agentsFromSnapshot(snapshot, agent),
    messages,
    status: chatStatus(snapshot, messages.at(-1), task),
    ...(task === 'finished' && { answerPending: true }),
  };
}
