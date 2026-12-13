export function buildMcpHandoffPrompt({projectId, request, requestId, baseline, creation = false} = {}) {
  const id = request?.id ?? requestId;
  const expected = request?.baseline ?? request?.expected ?? baseline;
  const lines = [
    'Project: ' + projectId,
    'Review request: ' + id,
    'Baseline: ' + JSON.stringify(expected),
    creation
      ? 'This is a creation handoff. Build the complete editable playable described by the request notes, including gameplay, win/timeout end cards, and a Store CTA.'
      : 'This is a scoped review handoff. Address every stored note without exceeding its authorized records.',
    'Read tora_brief and discover tora_capabilities. Call tora_review_claim with the project and request IDs, inspect the returned baseline and notes, then make native edits.',
    'Follow CORE_AUTHORING for the requested states. Check the player decision, HUD, music and cues. Preserve intentional assets and identify any inherited demo roles.',
    'Run tora_qa (pass includeImages:true for inline triage sheets), inspect the visual evidence, listen to packaged playback and compare muted play. Call tora_review_propose with native operations, every note ID in addressedNoteIds, and a concise summary. Leave acceptance to Studio.',
  ];
  return lines.join('\n');
}

export function createCopyMcpPromptButton({
  prompt,
  label = 'Copy MCP prompt',
  onStatus = () => {},
  documentRef = globalThis.document,
  clipboard = globalThis.navigator?.clipboard,
} = {}) {
  const button = documentRef.createElement('button');
  button.type = 'button';
  button.className = 'tora-copy-mcp-prompt';
  button.textContent = label;
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (!clipboard?.writeText) throw Error('Clipboard unavailable');
      await clipboard.writeText(prompt);
      onStatus('MCP prompt copied.');
    } catch {
      documentRef.querySelectorAll?.('.tora-copy-mcp-fallback').forEach(node => node.remove());
      const field = documentRef.createElement('textarea');
      field.className = 'tora-copy-mcp-fallback';
      field.readOnly = true;
      field.value = prompt;
      field.setAttribute('aria-label', 'MCP prompt');
      field.style.position = 'fixed';
      field.style.left = '12px';
      field.style.bottom = '12px';
      field.style.zIndex = '10000';
      documentRef.body.append(field);
      field.focus();
      field.select();
      let copied = false;
      try { copied = documentRef.execCommand?.('copy') === true; } catch { /* Selection fallback remains available. */ }
      if (copied) {
        field.remove();
      } else {
        const dismiss = () => field.remove();
        field.addEventListener?.('copy', () => { globalThis.setTimeout?.(dismiss, 0); }, {once: true});
        field.addEventListener?.('blur', dismiss, {once: true});
        field.addEventListener?.('keydown', event => { if (event.key === 'Escape') dismiss(); });
      }
      onStatus(copied ? 'MCP prompt copied.' : 'Prompt selected — press Ctrl/Cmd+C to copy.');
    } finally {
      button.disabled = false;
    }
  };
  return button;
}

export function createCandidateBanner({
  onInspect,
  onError = () => {},
  documentRef = globalThis.document,
  parent = globalThis.document?.body,
} = {}) {
  const element = documentRef.createElement('div');
  element.className = 'tora-candidate-banner tora-mcp-candidate-banner';
  element.setAttribute('role', 'status');
  element.hidden = true;
  element.style.position = 'fixed';
  element.style.right = '16px';
  element.style.bottom = '16px';
  element.style.zIndex = '1000';
  element.style.maxWidth = '360px';
  const message = documentRef.createElement('span');
  message.textContent = 'New proposal ready from your MCP client';
  const inspect = documentRef.createElement('button');
  inspect.type = 'button';
  inspect.className = 'review-primary';
  inspect.textContent = 'Inspect candidate';
  inspect.style.marginLeft = '12px';
  element.append(message, inspect);
  parent.append(element);
  let candidateId = null;
  const hide = () => {
    candidateId = null;
    element.hidden = true;
    delete element.dataset.candidateId;
  };
  inspect.onclick = async () => {
    const targetId = candidateId;
    if (!targetId) return;
    inspect.disabled = true;
    try {
      await onInspect(targetId);
      if (candidateId === targetId) hide();
    } catch (error) {
      onError(error);
    } finally {
      inspect.disabled = false;
    }
  };
  return {
    element,
    show(id) {
      if (!id) return;
      candidateId = id;
      element.dataset.candidateId = id;
      element.hidden = false;
    },
    hide,
  };
}

export function connectProjectUpdates({
  projectId,
  refresh,
  onCandidate = () => {},
  onCandidateCleared = () => {},
  hosted = Boolean(globalThis.toraHostedReview),
  EventSourceImpl = globalThis.EventSource,
  pollIntervalMs = 5000,
  setIntervalImpl = globalThis.setInterval,
  clearIntervalImpl = globalThis.clearInterval,
} = {}) {
  let closed = false;
  let mode = 'disabled';
  let source;
  let pollTimer;
  let refreshing = false;
  let queue = Promise.resolve();
  let lastCandidateId = null;

  const candidateFromMetadata = metadata => {
    if (!Array.isArray(metadata?.requests)) return null;
    return metadata.requests.findLast(request => request.status === 'candidate' &&
      (request.baseline ?? request.expected)?.revisionId === metadata.expected?.revisionId)?.id ?? null;
  };
  const refreshAndNotify = async payload => {
    if (refreshing || closed) return;
    refreshing = true;
    try {
      const metadata = await refresh(payload);
      if (closed) return;
      const candidateId = payload && Object.hasOwn(payload, 'latestCandidateId')
        ? payload.latestCandidateId
        : candidateFromMetadata(metadata);
      if (candidateId && candidateId !== lastCandidateId) await onCandidate(candidateId, payload ?? metadata);
      else if (!candidateId && lastCandidateId) await onCandidateCleared();
      lastCandidateId = candidateId;
    } catch {
      // The next SSE event or polling tick retries without replacing project state.
    } finally {
      refreshing = false;
    }
  };
  const enqueue = payload => {
    queue = queue.then(() => refreshAndNotify(payload));
    return queue;
  };
  const stopSource = () => {
    if (source) source.close();
    source = undefined;
  };
  const startPolling = () => {
    if (closed || hosted || mode === 'polling') return;
    stopSource();
    mode = 'polling';
    void enqueue();
    pollTimer = setIntervalImpl(() => { void enqueue(); }, pollIntervalMs);
  };

  if (!hosted) {
    if (typeof EventSourceImpl === 'function') {
      mode = 'sse';
      try {
        source = new EventSourceImpl('/api/projects/' + encodeURIComponent(projectId) + '/events');
        source.addEventListener('project-updated', event => {
          let payload;
          try { payload = JSON.parse(event.data); } catch { return; }
          void enqueue(payload);
        });
        source.onerror = startPolling;
      } catch {
        startPolling();
      }
    } else startPolling();
  }

  return {
    get mode() { return mode; },
    close() {
      if (closed) return;
      closed = true;
      mode = 'closed';
      stopSource();
      if (pollTimer) clearIntervalImpl(pollTimer);
    },
  };
}
