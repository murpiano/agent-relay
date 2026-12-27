(function(root, factory) {
  const history = factory();
  if (typeof module === 'object' && module.exports) module.exports = history;
  else root.agentRelayPromptHistory = history;
})(globalThis, function() {
  function entries(messages) {
    return messages.filter(message => message.kind === 'user' && typeof message.text === 'string' && message.text.trim())
      .map(message => message.text);
  }

  function move(items, position, draft, direction) {
    if (!items.length || ![-1, 1].includes(direction)) return;
    if (direction < 0) {
      const next = position === null ? items.length - 1 : position - 1;
      return next < 0 ? undefined : { position: next, text: items[next] };
    }
    if (position === null) return;
    const next = position + 1;
    return next >= items.length ? { position: null, text: draft } : { position: next, text: items[next] };
  }

  return { entries, move };
});
