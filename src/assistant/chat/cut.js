/* =============================================================================================================
	Dot
===============================================================================================================
	Copyright (c) 2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

// Cutting the conversation back: acts match on the segment id, and every cut steps
// back over a call left without its answer. Pure over the history; the session applies.

export class ChatCut {
  // The history entry the clicked bubble ends at, or -1, bubble and entry are different
  // objects (one bubble, many recorded rounds), which is why the link is the segment id.
  static clearPoint(messages, message) {
    const segment = message && message.segment;
    if (!segment) {
      return -1;
    }
    let last = -1;
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i].segment === segment) {
        last = i;
      }
    }
    return last;
  }

  // The history entry the question's segment opens at, or -1, the question is the
  // first entry carrying the turn's id, recorded before any round.
  static segmentStart(messages, message) {
    const segment = message && message.segment;
    if (!segment) {
      return -1;
    }
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i].segment === segment) {
        return i;
      }
    }
    return -1;
  }

  // How many messages the stream would draw from a record on, by `ChatMessage.draws`.
  static drawnCount(messages, from = 0) {
    let count = 0;
    for (let i = from; i < messages.length; i += 1) {
      if (messages[i].draws()) {
        count += 1;
      }
    }
    return count;
  }

  // The cut: the kept prefix, or null when the segment is absent; zero kept is allowed.
  static truncateBefore(messages, message) {
    const at = ChatCut.segmentStart(messages, message);
    if (at < 0) {
      return null;
    }
    const kept = messages.slice(0, at);
    while (kept.length) {
      const last = kept[kept.length - 1];
      if (!last.toolCalls && !last.toolCallId) {
        break;
      }
      kept.pop();
    }
    return { messages: kept };
  }

  // The journal's retention: the last `keep` rounds stand, history and file together,
  // cut on a segment boundary so no `tool_calls` pair splits; null when nothing goes.
  static dropOldRounds(messages, keep) {
    const wanted = Math.max(1, Math.round(Number(keep) || 0));
    const rounds = [];
    for (const message of messages) {
      const id = message.segment || 0;
      if (!rounds.includes(id)) {
        rounds.push(id);
      }
    }
    if (rounds.length <= wanted) {
      return null;
    }
    const oldest = rounds[rounds.length - wanted];
    let from = messages.findIndex((m) => (m.segment || 0) >= oldest);
    // A kept history must still start with a question, a `tool` reply cannot be the
    // first row a dialect is handed.
    while (
      from >= 0 &&
      from < messages.length &&
      messages[from].role !== "user"
    ) {
      from += 1;
    }
    if (from <= 0 || from >= messages.length) {
      return null;
    }
    return { messages: messages.slice(from), dropped: from };
  }
}
