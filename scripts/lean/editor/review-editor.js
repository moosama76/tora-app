/* global document,window,fetch,navigator,atob,crypto,ResizeObserver,Blob,URLSearchParams,setTimeout,clearTimeout */
import {buildMcpHandoffPrompt,createCandidateBanner,connectProjectUpdates,createCopyMcpPromptButton} from './chat-handoff.js';
import {createQuickEditPanel} from './quick-edit-panel.js';
import {bytesToBase64,prepareImageFile,prepareAudioFile,extractVideoKeyframes} from './media-prep.js';
import {reviewElement,makePreview,loadRuntime} from './preview-stage.js';
import {formatBytes,budgetPresentation,variantTextDeltas,download,createBudgetPanel,createQaPanel,createMatrixPanel} from './qa-and-export-panels.js';

var errorLabels = {
  E_NATIVE_STALE: "This playable changed in another tab. Refresh before saving.",
  E_REVIEW_STALE: "This playable changed after your review note was written. Start a new review on the latest version.",
  E_REVIEW_LIMIT: "This request reached its note or storage limit. Start a fresh request.",
  E_REVIEW_CONFLICT: "Two notes ask for conflicting changes. Adjust one and retry.",
  E_REVIEW_SCOPE: "That change is outside the allowed scope.",
  E_REVIEW_OUTSIDE_SCOPE: "The proposed operations touch records outside the authorized review scope.",
  E_REVIEW_ASSET_INGEST: "Review proposals cannot ingest new asset bytes. Upload the asset separately and start a fresh review request.",
  E_REVIEW_ARGUMENT: "Invalid review request or proposal payload.",
  E_REVIEW_EXISTS: "A different review request or proposal already used that ID.",
  E_REVIEW_STATUS: "This review request is no longer in a state that accepts that action.",
  E_REVIEW_NOT_FOUND: "That review request could not be found.",
  E_REVIEW_JOURNAL: "Review journal format error.",
  E_REVIEW_NO_CHANGE: "No changes were detected compared to the current values.",
  E_REVIEW_TEXT_FIT: "That wording is too wide for the space or uses unsupported characters.",
  E_REVIEW_VALUE: "That value is outside the allowed range.",
  E_REVIEW_BUILD: "Tora could not package this update.",
  E_REVIEW_NOTE_COVERAGE: "The proposal did not cover every note in this review request.",
  E_REVIEW_OUTCOME_AUDIO_MISSING: "The packaged preview did not play the requested win/loss sound.",
  E_REVIEW_OUTCOME_AUDIO_MISMATCH: "The packaged preview played a different sound than requested.",
  E_REVIEW_WIN_AUDIO_MUST_BE_NEW: "The chosen win sound is already used in this playable.",
  E_CREATIVE_QA: "Creative QA found a layout, audio, or interaction issue to fix before exporting.",
  E_NATIVE_ASSET_DECODE: "One of those files could not be read as a valid PNG, JPEG, or WAV.",
  E_NATIVE_ASSET_SIZE: "Upload raw files up to 8 MB; optimized delivery assets must fit 700 KB.",
  E_ASSET_SOURCE_DISALLOWED: "That asset source is blocked by your current Asset & sound source setting.",
  E_ASSET_STYLE_FAMILY: "Keep visual artwork within one consistent art style family.",
  E_NATIVE_UNSUPPORTED_TARGET: "That ad-network export target is not supported yet.",
  E_NATIVE_SIZE: "This playable exceeds the selected size limit. Turn on Auto-shrink in Budget or compress large assets.",
  E_UPLOAD_SIZE: "This playable is larger than the selected ad network allows. Turn on Auto-shrink in Budget to shrink it automatically.",
  E_NATIVE_STORE: "Enter a valid Google Play or App Store link before exporting for this ad network.",
  E_ARTIFACT_PLACEHOLDER: "Replace the placeholder store link with your real Google Play or App Store URL before exporting.",
  E_PROJECT_EXISTS: "A project with that ID already exists. Try a different name.",
  E_BUNDLE_INVALID: "That file is not a valid .tora.json playable project.",
  E_BUNDLE_SIZE: "This .tora.json file exceeds the 64 MB import limit.",
  E_QUICK_EDIT_ARGUMENT: "Invalid Quick Edit value. Check your input and try again.",
  E_QUICK_EDIT_TARGET: "That element could not be found in the current version. Refresh and retry.",
  E_CHROMIUM_MISSING: "Playwright Chromium is not installed on this computer. Run `npx playwright install chromium` to enable 4-screen QA."
};
async function reviewRequest(path, body) {
  if (globalThis.toraHostedReview) return globalThis.toraHostedReview.request(path, body);
  const response = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? "The request failed.");
  return result;
}
function reviewShell(markup) {
  document.body.className = "tora-review";
  document.body.innerHTML = markup;
  return (id) => document.getElementById(id);
}
async function copyInstruction(field, status) {
  try {
    await navigator.clipboard.writeText(field.value);
    if (status) status.textContent = "Agent instruction copied.";
  } catch {
    field.focus();
    field.select();
    if (status) status.textContent = "Instruction selected \u2014 press Ctrl/Cmd+C to copy.";
  }
}
function wireAutoGrowTextarea(textarea, { onSubmit, maxHeight = 160 } = {}) {
  const resize = () => {
    textarea.style.height = "40px";
    const next = Math.min(maxHeight, Math.max(40, textarea.scrollHeight));
    textarea.style.height = next + "px";
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  };
  textarea.addEventListener("input", resize);
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      onSubmit?.();
    }
  });
  return resize;
}
function wirePopoverMenu(button, menu) {
  const close = () => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  const toggle = () => {
    const next = menu.hidden;
    menu.hidden = !next;
    button.setAttribute("aria-expanded", String(next));
  };
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    toggle();
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !menu.contains(event.target) && event.target !== button) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      close();
      button.focus();
    }
  });
  return { close, toggle };
}
var statusLabels = {
  waiting: "Waiting for external client",
  claimed: "Claimed by external client",
  building: "Building candidate",
  candidate: "Candidate ready to compare",
  promoted: "Applied \u2713",
  discarded: "Discarded",
  rejected: "Proposal blocked",
  "needs-scope": "Needs broader scope"
};
function populateDemosMenu(menuEl, listEl, currentProjectId = "") {
  if (!menuEl || !listEl) return Promise.resolve([]);
  return reviewRequest("/api/demos").then(({ demos }) => {
    if (!Array.isArray(demos) || !demos.length) return [];
    listEl.replaceChildren(...demos.map((demo) => {
      const btn = reviewElement("button", "", "tora-demo-item");
      btn.type = "button";
      btn.dataset.demoId = demo.id;
      const active = demo.id === currentProjectId;
      btn.dataset.active = String(active);
      const top = reviewElement("span", "", "tora-demo-item-top");
      top.append(
        reviewElement("strong", demo.name),
        reviewElement("span", active ? "Open" : demo.genre, active ? "tora-pill tora-pill-mint" : "tora-pill")
      );
      btn.append(top, reviewElement("span", demo.tagline, "tora-demo-item-desc"));
      btn.onclick = async () => {
        if (active) {
          menuEl.open = false;
          return;
        }
        btn.disabled = true;
        top.lastChild.textContent = "Opening\u2026";
        try {
          const opened = await reviewRequest("/api/demos/open", { id: demo.id });
          window.location.href = "?project=" + encodeURIComponent(opened.projectId ?? demo.id);
        } catch {
          btn.disabled = false;
          top.lastChild.textContent = demo.genre;
        }
      };
      return btn;
    }));
    menuEl.hidden = false;
    return demos;
  }).catch(() => []);
}
async function openReview(projectId, initialMetadata) {
  const $ = reviewShell(`
    <div class="tora-sandbox-banner" id="tora-sandbox-banner" hidden role="region" aria-label="Online Sandbox Notice">
      <span><strong>Online Sandbox:</strong> Edit text, colors, and variants live in your browser, or import/download <code>.tora.json</code>.</span>
      <span class="tora-sandbox-sub">Run <code>npx @tora-editor/tora editor</code> locally for asset compression, Creative QA, and verified ad-network packaging.</span>
    </div>
    <header class="review-header">
      <img class="review-wordmark" src="./brand/tora-logo.png?v=v5" alt="Tora">
      <h1 id="review-title"></h1>
      <nav aria-label="Project actions" class="review-actions">
        <a class="review-button" id="review-new-link" href="?view=new&amp;from=${encodeURIComponent(projectId)}">+ New</a>
        <button type="button" id="review-import-btn" title="Open an editable .tora.json playable file">Import .tora.json</button>
        <input type="file" id="review-import-picker" accept=".json,.tora.json,application/json" hidden>
        <details class="review-menu tora-demo-menu" id="review-demos" hidden>
          <summary>Demos</summary>
          <div class="tora-demo-list" id="review-demo-list"></div>
        </details>
        <button type="button" id="review-undo" hidden title="Undo last edit (Ctrl/Cmd+Z)">Undo</button>
        <button type="button" id="review-redo" hidden title="Redo edit (Ctrl/Cmd+Shift+Z)">Redo</button>
        <details class="review-menu review-qa-menu" id="review-qa-menu">
          <summary id="review-qa-summary">Check QA</summary>
          <div class="tora-qa-panel">
            <p class="tora-budget-intro" id="review-qa-intro">Test this playable across 4 mobile/tablet screen sizes, audio unlock, and ad-network limits.</p>
            <button type="button" id="review-qa-run" class="review-primary">Run 4-Screen QA Check</button>
            <div id="review-qa-results" class="tora-qa-results" hidden></div>
            <p class="review-error" id="review-qa-error" role="alert"></p>
            <p class="tora-export-hint">Automated checks verify layout, audio, and rules only \u2014 always inspect visuals and test on real phones before launch.</p>
          </div>
        </details>
        <details class="review-menu review-budget" id="review-budget">
          <summary id="review-budget-summary">Budget \xB7 checking</summary>
          <div class="tora-budget-panel">
            <p class="tora-budget-intro" id="review-budget-intro">Estimated until this exact export has been packaged.</p>
            <dl class="tora-budget-breakdown" aria-label="Asset budget breakdown">
              <div><dt>Images</dt><dd id="review-budget-images">\u2014</dd></div>
              <div><dt>3D</dt><dd id="review-budget-models">\u2014</dd></div>
              <div><dt>Audio</dt><dd id="review-budget-audio">\u2014</dd></div>
            </dl>
            <div class="tora-budget-assets">
              <strong>Largest assets</strong>
              <ol id="review-budget-top"></ol>
            </div>
            <p class="tora-export-hint" id="review-budget-unused"></p>
            <label class="tora-fit-toggle"><input type="checkbox" id="review-auto-fit">Auto-shrink to fit this ad network's limit</label>
            <p class="tora-export-hint">Auto-shrink optimizes delivery images and audio for export while keeping your original editable project unchanged.</p>
            <p class="review-error" id="review-budget-error" role="alert"></p>
            <button type="button" id="review-budget-refresh">Refresh budget</button>
          </div>
        </details>
        <details class="review-menu" id="review-export-menu">
          <summary>Export</summary>
          <div class="tora-export-panel">
            <label class="tora-export-target-label">Ad network
              <select id="review-export-target" aria-label="Network target"></select>
            </label>
            <form class="review-store" id="review-store">
              <label><span>App Store / Google Play link <span class="tora-optional-tag">(optional)</span></span>
                <input id="review-store-url" type="url" placeholder="https://play.google.com/store/... or App Store">
              </label>
              <span class="tora-export-hint">Optional for browser previews; required when exporting for Unity Ads or AppLovin.</span>
            </form>
            <button type="button" id="review-export" class="review-primary" disabled>Approve &amp; export (Unity Ads)</button>
            <button type="button" id="review-export-draft" disabled>Download browser draft (no store URL)</button>
            <button type="button" id="review-export-matrix" disabled>Export variant matrix</button>
            <section class="tora-matrix-job" id="review-matrix-job" aria-label="Variant matrix export" role="status" aria-live="polite" hidden></section>
            <button type="button" id="review-bundle" disabled>Download editable project (.tora.json)</button>
            <p class="tora-export-hint" id="review-export-verification">Export checks cover static structure and mock-host lifecycle only. Verify the exact file in the selected network's official preview tool and on physical iOS/Android devices before launch. This is not official network acceptance.</p>
          </div>
        </details>
      </nav>
    </header>
    <main class="review-workspace">
      <section class="review-stage" aria-label="Playable">
        <div class="review-toolbar">
          <div id="review-moments" class="review-actions" role="group" aria-label="Review moments"></div>
          <button type="button" id="review-replay-change" hidden>Replay change</button>
          <select id="review-device" aria-label="Preview device size" disabled>
            <option value="modern-phone">Modern Phone (390\xD7700)</option>
            <option value="small-phone">Small Phone (320\xD7568)</option>
            <option value="tablet">Tablet (768\xD71024)</option>
          </select>
          <select id="review-orientation" aria-label="Screen orientation" disabled>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select>
          <button type="button" id="review-safe-areas" aria-pressed="false" title="Show where ad networks place Close X, Mute, and Privacy icons">Safe areas</button>
        </div>
        <section class="review-variants" aria-label="Creative variants">
          <div class="review-variant-strip" id="review-variant-strip" role="group" aria-label="Preview variant"></div>
          <details class="review-variant-delta" id="review-variant-delta" hidden>
            <summary id="review-variant-delta-summary">Variant changes</summary>
            <div class="review-variant-delta-body">
              <div class="review-variant-delta-list" id="review-variant-delta-list"></div>
              <p class="review-variant-diagnostics" id="review-variant-diagnostics"></p>
              <div class="review-actions">
                <button type="button" id="review-variant-edit">Edit variant</button>
                <button type="button" id="review-variant-compare">Compare vs Base</button>
                <button type="button" id="review-variant-reset">Reset to Base</button>
                <button type="button" id="review-variant-delete" class="tora-danger-btn">Delete</button>
              </div>
            </div>
          </details>
          <p class="review-variant-status" id="review-variant-status" role="status"></p>
        </section>
        <div id="review-previews" class="review-previews" data-compare="false" data-orientation="portrait">
          <figure id="review-before" class="review-preview" data-orientation="portrait" data-device="modern-phone">
            <div class="review-preview-bar">
              <figcaption hidden>Before</figcaption>
              <div class="review-preview-controls">
                <button type="button" id="review-before-toggle" class="review-icon-btn" data-role="toggle-play" aria-label="Play Before" aria-pressed="false" disabled></button>
                <button type="button" id="review-before-restart" class="review-icon-btn review-icon-secondary" data-role="restart-play" aria-label="Restart Before" title="Restart" disabled></button>
              </div>
            </div>
            <div class="review-screen"></div>
          </figure>
          <figure id="review-after" class="review-preview" data-orientation="portrait" data-device="modern-phone" hidden>
            <div class="review-preview-bar">
              <figcaption>After</figcaption>
              <div class="review-preview-controls">
                <button type="button" id="review-after-toggle" class="review-icon-btn" data-role="toggle-play" aria-label="Play After" aria-pressed="false" disabled></button>
                <button type="button" id="review-after-restart" class="review-icon-btn review-icon-secondary" data-role="restart-play" aria-label="Restart After" title="Restart" disabled></button>
              </div>
            </div>
            <div class="review-screen"></div>
          </figure>
        </div>
      </section>
      <aside class="review-side tora-chat-side" aria-label="Studio chat">
        <div class="tora-chat-head">
          <div class="tora-side-tabs" role="tablist" aria-label="Editor mode">
            <button type="button" role="tab" id="review-tab-chat" aria-selected="true" aria-controls="review-chat-pane" class="tora-side-tab">Chat</button>
            <button type="button" role="tab" id="review-tab-quick" aria-selected="false" aria-controls="review-quick-edit-pane" class="tora-side-tab">Quick Edit</button>
          </div>
          <button type="button" class="tora-target-btn" id="review-note-toggle" aria-expanded="false" aria-controls="review-attachment" disabled>\u{1F3AF} Target</button>
        </div>

        <div id="review-quick-edit-pane" class="tora-qe-scroll" role="tabpanel" aria-labelledby="review-tab-quick" hidden></div>

        <div id="review-chat-pane" class="tora-chat-pane" role="tabpanel" aria-labelledby="review-tab-chat">
          <div class="tora-chat-scroll" id="review-thread" aria-live="polite">
            <div class="tora-bubble tora-bubble-assistant" id="review-welcome">
              <div class="tora-bubble-meta"><strong>Tora</strong><span>Ready</span></div>
              <p>Describe what to build or change, and choose the native records your connected MCP client may edit. Sending saves a chat handoff only; it never runs a model or stores an API key.</p>
              <div class="tora-starter-row" id="review-quick-chips"></div>
              <details id="review-win-sound" hidden>
                <summary>Win sound</summary>
                <div class="review-win-sound-controls">
                  <select id="review-win-sound-option" aria-label="Win sound"></select>
                  <button type="button" id="review-win-sound-preview">Listen</button>
                  <button type="button" id="review-win-sound-apply">Use sound</button>
                </div>
                <p id="review-win-sound-status" aria-live="polite"></p>
              </details>
            </div>
            <div id="review-requests" class="tora-chat-turns"></div>
            <div id="review-active" class="tora-chat-turns"></div>
            <div id="review-local-log" class="tora-chat-turns"></div>
          </div>

          <div class="tora-chat-dock">
            <div class="tora-candidate-banner" id="review-candidate-banner" hidden>
              Compare Before &amp; After on the left, then choose <strong>Use this version</strong> or <strong>Discard</strong> above to continue reviewing.
            </div>
            <form class="tora-composer" id="review-note">
              <div class="review-attachment" id="review-attachment" hidden>
                <div class="tora-attachment-head">
                  <strong id="review-pick-help">Click the preview or pick what to change</strong>
                  <button type="button" class="tora-attach-remove" id="review-clear-target" aria-label="Clear target">\xD7</button>
                </div>
                <div class="tora-scope-presets" id="review-scope-presets" role="group" aria-label="Quick scope presets"></div>
                <select id="review-target" aria-label="Feedback target"></select>
                <div class="tora-scope-selected" id="review-scope-selected" hidden></div>
                <label class="tora-scope-creates-row">
                  <input type="checkbox" id="review-allow-creates">
                  <span>Allow agent to add new elements</span>
                </label>
                <details id="review-fields" hidden>
                  <summary id="review-fields-summary">Customize exact records</summary>
                  <input type="search" id="review-scope-filter" class="tora-scope-filter" placeholder="Filter records\u2026" aria-label="Filter records">
                  <div id="review-field-options"></div>
                </details>
              </div>

              <div class="tora-attach-strip" id="review-ref-strip" hidden></div>

              <details class="review-note-list" id="review-queued" hidden>
                <summary id="review-queued-label">Notes in this message</summary>
                <ul id="review-queued-notes"></ul>
              </details>

              <div class="tora-composer-bar">
                <div class="tora-plus-wrap">
                  <button type="button" class="tora-plus-btn" id="review-plus-btn" aria-label="Add target, asset, or photo" aria-expanded="false" aria-controls="review-plus-menu">+</button>
                  <div class="tora-plus-menu" id="review-plus-menu" hidden role="menu">
                    <button type="button" role="menuitem" id="rev-menu-target"><strong>Choose review scope</strong><span>Select records the external agent may change</span></button>
                    <button type="button" role="menuitem" id="rev-menu-asset"><strong>Upload game asset</strong><span>Add PNG, JPEG, or WAV/MP3 directly to this playable</span></button>
                    <button type="button" role="menuitem" id="rev-menu-ref"><strong>Attach a review frame</strong><span>Capture visual context for the external agent</span></button>
                    <button type="button" role="menuitem" id="rev-menu-queue"><strong>Queue multiple notes</strong><span>Bundle current message and write another</span></button>
                  </div>
                </div>
                <textarea id="review-note-text" aria-label="Chat message" rows="1" maxlength="2000" placeholder="Describe what to build or change" disabled></textarea>
                <button type="submit" class="review-primary tora-send-btn" id="review-submit" disabled aria-label="Send">Send \u2191</button>
              </div>

              <div class="tora-composer-foot">
                <span id="review-route-hint">External MCP client required to propose changes</span>
              </div>
              <input type="file" id="review-asset-picker" accept=".png,.jpg,.jpeg,.wav,.mp3,.ogg,.m4a" hidden>
              <input type="file" id="review-ref-picker" accept=".png,.jpg,.jpeg,.webp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" hidden>
            </form>
          </div>
        </div>
        <div class="tora-side-foot">
          <p id="review-status" role="status"></p>
          <p class="review-error" id="review-error" role="alert"></p>
        </div>
      </aside>
    </main>
    <dialog class="tora-modal" id="review-variant-dialog" aria-labelledby="review-variant-dialog-title">
      <form class="tora-modal-card tora-variant-form" id="review-variant-form">
        <div class="tora-modal-head">
          <div><h2 id="review-variant-dialog-title">Create a variant</h2><p class="tora-modal-sub">Test a new hook, easier timer, standout CTA, or translation without changing your Base playable.</p></div>
          <button type="button" class="tora-modal-close" id="review-variant-close" aria-label="Close">\xD7</button>
        </div>
        <div class="tora-variant-id-row">
          <label><span>Variant name</span>
            <input id="review-variant-label" type="text" required maxlength="60" autocomplete="off" placeholder="Spanish (LATAM) or Short Hook">
          </label>
          <label><span>Short ID <span class="tora-optional-tag">(auto)</span></span>
            <input id="review-variant-id" type="text" required pattern="[a-z][a-z0-9\\-]{1,47}" maxlength="48" autocomplete="off" placeholder="short-hook">
          </label>
        </div>
        <label>What do you want to test?
          <select id="review-variant-preset">
            <option value="shorter-hook">Shorter opening hook</option>
            <option value="easier-win">Easier win (longer timer)</option>
            <option value="high-contrast-cta">High-contrast Install button</option>
            <option value="locale">Language / Localization</option>
            <option value="custom">Custom (blank override)</option>
          </select>
        </label>
        <label id="review-variant-hook-wrap">Opening hook text <span class="tora-optional-tag">(optional)</span>
          <input id="review-variant-hook-text" type="text" maxlength="40" autocomplete="off" placeholder="PLAY NOW">
        </label>
        <div id="review-variant-language-wrap" class="tora-variant-lang-row" hidden>
          <label><span>Language</span>
            <select id="review-variant-language-select" aria-label="Pick language">
              <option value="es-419">Spanish (LATAM) \xB7 es-419</option>
              <option value="es-ES">Spanish (Spain) \xB7 es-ES</option>
              <option value="fr-FR">French \xB7 fr-FR</option>
              <option value="de-DE">German \xB7 de-DE</option>
              <option value="pt-BR">Portuguese (Brazil) \xB7 pt-BR</option>
              <option value="ja-JP">Japanese \xB7 ja-JP</option>
              <option value="ko-KR">Korean \xB7 ko-KR</option>
              <option value="zh-Hans">Chinese (Simplified) \xB7 zh-Hans</option>
              <option value="zh-Hant">Chinese (Traditional) \xB7 zh-Hant</option>
              <option value="ar">Arabic (RTL) \xB7 ar</option>
              <option value="he">Hebrew (RTL) \xB7 he</option>
              <option value="tr-TR">Turkish \xB7 tr-TR</option>
              <option value="it-IT">Italian \xB7 it-IT</option>
              <option value="hi-IN">Hindi \xB7 hi-IN</option>
              <option value="en-US">English (US) \xB7 en-US</option>
              <option value="custom">Other language code\u2026</option>
            </select>
          </label>
          <label><span class="tora-lang-code-head">Language code <span id="review-variant-rtl-badge" class="tora-pill tora-pill-mint" hidden>RTL auto-layout</span></span>
            <input id="review-variant-language" type="text" maxlength="16" autocomplete="off" placeholder="es-419">
          </label>
        </div>
        <div id="review-variant-localization-fields" class="tora-variant-localization" hidden>
          <div class="tora-loc-toolbar">
            <span id="review-variant-loc-progress" class="tora-export-hint">Translations supplied by you or your connected AI client:</span>
          </div>
          <div id="review-variant-translation-rows" class="tora-loc-table"></div>
          <details class="tora-optional-details" id="review-variant-raw-json">
            <summary>Advanced: Edit raw JSON maps</summary>
            <div class="tora-loc-json-fields">
              <label>Component text map (JSON)<textarea id="review-variant-texts" rows="3" spellcheck="false">{}</textarea></label>
              <label>Runtime action text map (JSON)<textarea id="review-variant-action-texts" rows="3" spellcheck="false">{}</textarea></label>
              <label>String variable map (JSON)<textarea id="review-variant-variables" rows="3" spellcheck="false">{}</textarea></label>
            </div>
          </details>
        </div>
        <p class="review-error" id="review-variant-error" role="alert"></p>
        <div class="tora-modal-actions"><button type="submit" class="review-primary" id="review-variant-create">Create &amp; preview</button></div>
      </form>
    </dialog>
    <dialog class="tora-modal" id="review-matrix-dialog" aria-labelledby="review-matrix-dialog-title">
      <form class="tora-modal-card tora-matrix-form" id="review-matrix-form">
        <div class="tora-modal-head">
          <div><h2 id="review-matrix-dialog-title">Export variant matrix</h2><p class="tora-modal-sub">Runs in the background against this revision. Failures are shown first; successful exports are still written.</p></div>
          <button type="button" class="tora-modal-close" id="review-matrix-close" aria-label="Close">\xD7</button>
        </div>
        <fieldset><legend>Variants</legend><div class="tora-matrix-choices" id="review-matrix-variants"></div></fieldset>
        <fieldset><legend>Network targets</legend><div class="tora-matrix-choices" id="review-matrix-targets"></div></fieldset>
        <p class="tora-export-hint" id="review-matrix-fit"></p>
        <p class="review-error" id="review-matrix-error" role="alert"></p>
        <div class="tora-modal-actions"><button type="submit" class="review-primary" id="review-matrix-start">Start matrix export</button></div>
      </form>
    </dialog>
  `);
  const orientation = $("review-orientation");
  $("review-title").textContent = initialMetadata?.name ?? projectId;
  const sharedImageCache = /* @__PURE__ */ new Map();
  const before = makePreview($("review-before"), orientation, "Before", sharedImageCache);
  const after = makePreview($("review-after"), orientation, "After", sharedImageCache);
  const prefix = "/api/projects/" + encodeURIComponent(projectId);
  const api = (route, body) => reviewRequest(prefix + route, body);
  let metadata = initialMetadata;
  metadata.variants ??= { format: "tora-variants-1", revision: 0, variants: [] };
  metadata.moments ??= [{ id: "opening", label: "Opening" }];
  metadata.targets ??= [];
  metadata.scopes ??= [];
  const isHosted = Boolean(globalThis.toraHostedReview);
  const candidateBanner = createCandidateBanner({
    onInspect: async id => {
      const request = metadata.requests.find(item => item.id === id);
      if (request && request.status === "candidate" && onCurrentVersion(request)) await compare(request);
      else candidateBanner.hide();
    },
    onError: showError,
  });
  let displayedRevision;
  let displayedVariantId;
  let displayedVariantHash;
  let activeVariantId = "base";
  let variantCompare = false;
  let variantDrawSignature;
  let variantSwitchVersion = 0;
  let candidateId;
  let comparisonVersion;
  let moment;
  let draftExpected;
  let pendingRequest;
  let queuedNotes = [];
  let queuedExpected;
  let queuedSignature;
  let editingRequestId;
  let attachedRefFrame = null;
  let selectedScopeIds = /* @__PURE__ */ new Set();
  let scopeFilterText = "";
  let showAllScopeRecords = false;
  let busy = false;
  let actions = Promise.resolve();
  let requestSignature;
  const targetMenu = $("review-target");
  const notePanel = $("review-note");
  const draftText = $("review-note-text");
  const attachment = $("review-attachment");
  const feedbackStatus = $("review-status");
  const threadEl = $("review-thread");
  const winSoundPanel = $("review-win-sound");
  const winSoundSelect = $("review-win-sound-option");
  const winSoundApply = $("review-win-sound-apply");
  const winSoundStatus = $("review-win-sound-status");
  let previewAudio;
  let exportTargets = [
    { id: "unity-ads-ua-playable", label: "Unity Ads", mraidVersion: "3.0", filenameSuffix: "unity", hostKind: "mraid", requiresStoreUrl: true, officialPreviewLabel: "Unity Ads Creative Testing tool" },
    { id: "applovin-growth-playable", label: "AppLovin", mraidVersion: "2.0", filenameSuffix: "applovin", hostKind: "mraid", requiresStoreUrl: true, officialPreviewLabel: "AppLovin Playable Preview", officialPreviewUrl: "https://p.applov.in/playablePreview?create=1" }
  ];
  const exportTargetSelect = $("review-export-target");
  const selectedExportTarget = () => exportTargets.find((target) => target.id === exportTargetSelect.value) ?? exportTargets[0];
  const renderExportTargets = () => {
    const previous = exportTargetSelect.value;
    exportTargetSelect.replaceChildren(...exportTargets.map((target) => {
      const packageLabel = target.packaging === "zip" ? "ZIP" : "HTML", limit = target.maxBytes ? ` \xB7 ${target.sizeComparator === "<" ? "<" : "\u2264"} ${target.maxBytes / 1e6} MB` : "";
      const option = reviewElement("option", `${target.label}${target.mraidVersion ? ` (MRAID ${target.mraidVersion})` : ""} \xB7 ${packageLabel}${limit}`);
      option.value = target.id;
      return option;
    }));
    if (exportTargets.some((target) => target.id === previous)) exportTargetSelect.value = previous;
  };
  const qaPanel = createQaPanel({
    $,
    api,
    isHosted,
    errorLabels,
    getMetadata: () => metadata,
    getTarget: selectedExportTarget,
    getVariant: activeVariant,
    getAutoFit: () => $("review-auto-fit").checked
  });
  const invalidateQaIfStale = qaPanel.invalidateIfStale;
  const { refresh: refreshBudget } = createBudgetPanel({
    $,
    api,
    errorLabels,
    getTarget: selectedExportTarget,
    getVariantId: () => activeVariantId,
    getExpected: () => metadata.expected
  });
  const updateExportButton = () => {
    const target = selectedExportTarget();
    const variant = activeVariant();
    const variantSuffix = variant ? ` \xB7 ${variant.label}` : "";
    $("review-export").textContent = (metadata.accepted ? `Export for ${target.label}` : `Approve & export for ${target.label}`) + variantSuffix;
    $("review-export-matrix").disabled = !metadata.variants.variants.length || Boolean(candidateId);
    $("review-store-url").required = Boolean(target.requiresStoreUrl && !variant?.storeUrl);
    const requirement = document.querySelector("#review-store .tora-optional-tag");
    if (requirement) requirement.textContent = target.requiresStoreUrl ? variant?.storeUrl ? "(variant configured)" : "(required)" : "(dashboard configured)";
    const note = $("review-export-verification");
    if (note) {
      note.replaceChildren();
      note.append(document.createTextNode(`Static structure & mock-host checks only \u2014 not official network acceptance. Test this exact ${target.packaging === "zip" ? "ZIP" : "HTML"} in `));
      if (target.officialPreviewUrl) {
        const link = reviewElement("a", target.officialPreviewLabel ?? `${target.label} preview tool`);
        link.href = target.officialPreviewUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        note.append(link);
      } else {
        note.append(document.createTextNode(target.officialPreviewLabel ?? `${target.label}'s official preview tool`));
      }
      note.append(document.createTextNode(" and on physical iOS/Android devices before launch."));
    }
    invalidateQaIfStale();
    void refreshBudget();
  };
  renderExportTargets();
  exportTargetSelect.onchange = updateExportButton;
  void reviewRequest("/api/creation/capabilities").then((result) => {
    const available = result.networkTargets?.filter((target) => target.hostKind !== "browser");
    if (!available?.length) return;
    exportTargets = available;
    renderExportTargets();
    updateExportButton();
  }).catch(() => {
  });
  document.title = metadata.name + " | Tora review";
  const scrollThread = () => {
    threadEl.scrollTop = threadEl.scrollHeight;
  };
  const popover = wirePopoverMenu($("review-plus-btn"), $("review-plus-menu"));
  const resizeDraft = wireAutoGrowTextarea(draftText, {
    onSubmit: () => notePanel.requestSubmit(),
    maxHeight: 132
  });
  void populateDemosMenu($("review-demos"), $("review-demo-list"), projectId);
  function updateRouteHint() {
    $("review-route-hint").textContent = "Chat messages are handed to your external MCP client; no model runs in Tora.";
  }
  function showError(error) {
    $("review-error").textContent = errorLabels[error.message] ?? error.message;
  }
  function handle(task, clearError = true) {
    return (event) => {
      event?.preventDefault();
      const result = actions.then(async () => {
        busy = true;
        if (clearError) $("review-error").textContent = "";
        try {
          return await task(event);
        } catch (error) {
          showError(error);
          return void 0;
        } finally {
          busy = false;
        }
      });
      actions = result;
      return result;
    };
  }
  $("review-auto-fit").onchange = () => {
    invalidateQaIfStale();
    void refreshBudget(true);
  };
  $("review-budget-refresh").onclick = () => {
    void refreshBudget(true);
  };
  function stopWinSoundPreview() {
    const running = previewAudio;
    previewAudio = void 0;
    if (running && running.state !== "closed") void running.close().catch(() => {
    });
  }
  function updateWinSoundApply() {
    const choice = metadata.winCue?.choices.find((item) => item.key === winSoundSelect.value);
    winSoundApply.disabled = !choice || choice.current || Boolean(candidateId);
  }
  function drawWinSoundControls() {
    winSoundPanel.hidden = isHosted || !metadata.winCue;
    if (!metadata.winCue) return;
    const { choices } = metadata.winCue;
    const selected = winSoundSelect.value || choices.find((choice) => choice.current)?.key || "current";
    const options = choices.map((choice) => {
      const option = reviewElement("option", choice.label + (choice.current ? " (Current)" : ""));
      option.value = choice.key;
      return option;
    });
    if (!choices.some((choice) => choice.current)) {
      const current = reviewElement("option", "Current win sound");
      current.value = "current";
      options.unshift(current);
    }
    winSoundSelect.replaceChildren(...options);
    if (options.some((option) => option.value === selected)) winSoundSelect.value = selected;
    updateWinSoundApply();
  }
  winSoundSelect.onchange = () => {
    stopWinSoundPreview();
    winSoundStatus.textContent = "";
    updateWinSoundApply();
  };
  $("review-win-sound-preview").onclick = async () => {
    const cue = metadata.winCue;
    if (!cue) return;
    stopWinSoundPreview();
    const key = winSoundSelect.value;
    const current = key === "current" || cue.choices.some((choice) => choice.key === key && choice.current);
    const url = current ? prefix + "/win-cue?track=current" : "/api/catalog/win-cues/" + encodeURIComponent(key);
    let context;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      context = previewAudio = new AudioContext();
      const decode = async (path) => {
        const response = await fetch(path);
        if (!response.ok) throw Error("Could not load the sound.");
        return context.decodeAudioData(await response.arrayBuffer());
      };
      await context.resume();
      const [sound, music] = await Promise.all([
        decode(url),
        cue.musicVolume > 0 ? decode(prefix + "/win-cue?track=music") : void 0
      ]);
      if (previewAudio !== context) return;
      const start = context.currentTime + 0.04, impact = start + (music ? 0.24 : 0);
      const gain = context.createGain();
      gain.gain.value = cue.volume;
      gain.connect(context.destination);
      const source = context.createBufferSource();
      source.buffer = sound;
      source.connect(gain);
      if (music) {
        const backing = context.createBufferSource();
        const mix = context.createGain();
        backing.buffer = music;
        backing.loop = true;
        mix.gain.setValueAtTime(cue.musicVolume, start);
        if (cue.duckMusic) mix.gain.setTargetAtTime(cue.musicVolume * 0.2, impact, 0.04);
        backing.connect(mix);
        mix.connect(context.destination);
        backing.start(start);
        backing.stop(impact + sound.duration);
      }
      source.onended = () => {
        if (previewAudio === context) stopWinSoundPreview();
      };
      source.start(impact);
      winSoundStatus.textContent = music ? "Preview with gameplay music" : "Win sound preview";
    } catch {
      if (previewAudio === context) {
        stopWinSoundPreview();
        winSoundStatus.textContent = "Could not preview the sound.";
      }
    }
  };
  winSoundApply.onclick = handle(async () => {
    if (candidateId) throw Error("Choose Use this version or Discard before editing the win sound.");
    stopWinSoundPreview();
    await api("/win-cue", { expected: metadata.expected, key: winSoundSelect.value });
    await updateMetadata();
    winSoundStatus.textContent = "Win sound saved.";
  });
  function syncComparisonChoice() {
    const comparing = Boolean(candidateId) || variantCompare;
    $("review-before").dataset.selected = String(comparing && comparisonVersion === "before");
    $("review-after").dataset.selected = String(comparing && comparisonVersion === "after");
    $("review-replay-change").disabled = false;
    updateWinSoundApply();
    drawVariants();
  }
  function friendlyScopeLabel(scope) {
    if (!scope) return "";
    if (scope.id === "$project.base") return "Project settings (store link, stage)";
    const qe = metadata.quickEdit;
    const textHit = qe?.texts?.find((item) => item.id === scope.id);
    if (textHit) return textHit.roleLabel;
    const colorHit = qe?.colors?.find((item) => item.componentId === scope.id);
    if (colorHit) return colorHit.roleLabel.replace(/\s+color$/i, "");
    const timingHit = qe?.timings?.find((item) => item.behaviorId === scope.id);
    if (timingHit) return timingHit.roleLabel;
    if (scope.label && scope.label !== scope.id && !/^[a-z0-9_.-]+\.[a-z0-9_.-]+$/i.test(scope.label)) return scope.label;
    const tail = scope.id.split(".").filter((part) => part && !["starter", "scene", "harvest", "salvage", "sort", "ui", "hud", "group", "layout"].includes(part.toLowerCase()));
    const source = (tail.length ? tail.slice(-2) : scope.id.split(".").slice(-2)).join(" ");
    const spaced = source.replace(/[-_]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim();
    return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : scope.id;
  }
  function relatedScopesFor(scope) {
    if (!scope) return [];
    return metadata.scopes.filter(
      (item) => item.id !== scope.id && (item.componentId === scope.id || item.parentId === scope.id || scope.parentId && item.id === scope.parentId || item.references?.includes(scope.id) || scope.references?.includes(item.id))
    );
  }
  function scopePresets() {
    const presets = [];
    const qe = metadata.quickEdit;
    const ctaIds = /* @__PURE__ */ new Set();
    for (const item of qe?.texts ?? []) if (item.isCta) {
      ctaIds.add(item.id);
      if (item.parentId) ctaIds.add(item.parentId);
    }
    for (const item of qe?.colors ?? []) if (item.isCta) ctaIds.add(item.componentId);
    const validCta = [...ctaIds].filter((id) => metadata.scopes.some((s) => s.id === id));
    if (validCta.length) presets.push({ id: "cta", label: "Install button", ids: validCta });
    const activeScene = before.state?.()?.scene;
    const textIds = metadata.scopes.filter((s) => s.collection === "components" && s.contract === "native.text.v1" && (!activeScene || s.sceneId === activeScene)).map((s) => s.id).slice(0, 32);
    if (textIds.length) presets.push({ id: "texts", label: "Visible text", ids: textIds });
    const timingIds = (qe?.timings ?? []).map((item) => item.behaviorId).filter((id) => metadata.scopes.some((s) => s.id === id));
    if (timingIds.length) presets.push({ id: "timing", label: "Timing", ids: timingIds });
    const audioIds = metadata.scopes.filter((s) => s.collection === "gameplay" && s.kind === "audio").map((s) => s.id).slice(0, 32);
    if (audioIds.length) presets.push({ id: "audio", label: "Audio", ids: audioIds });
    if (metadata.scopes.some((s) => s.id === "$project.base")) {
      presets.push({ id: "base", label: "Project settings", ids: ["$project.base"] });
    }
    return presets;
  }
  function paintOutline() {
    if (attachment.hidden) {
      before.outlines([]);
      return;
    }
    const componentIds = [...selectedScopeIds].filter((id) => metadata.scopes.some((item) => item.id === id && item.collection === "components"));
    before.outlines(componentIds);
  }
  function drawQuickChips() {
    const row = $("review-quick-chips");
    const chips = [];
    if (!isHosted && metadata.scopes.length) {
      chips.push({
        label: "Pick what to change",
        run: () => {
          toggleAttachment(true);
          targetMenu.focus();
        }
      });
    }
    if (!isHosted && metadata.winCue) {
      chips.push({
        label: "Change win sound",
        run: () => {
          winSoundPanel.open = true;
          winSoundSelect.focus();
        }
      });
    }
    chips.push({
      label: "Quick Edit copy & colors",
      run: () => setSideTab("quick")
    });
    row.replaceChildren(...chips.map((chip) => {
      const btn = reviewElement("button", chip.label, "tora-starter-chip");
      btn.type = "button";
      btn.onclick = handle(chip.run);
      return btn;
    }));
  }
  function drawScopePresets() {
    const row = $("review-scope-presets");
    const presets = scopePresets();
    row.hidden = !presets.length;
    row.replaceChildren(...presets.map((preset) => {
      const active = preset.ids.length > 0 && preset.ids.every((id) => selectedScopeIds.has(id));
      const btn = reviewElement("button", preset.label, "tora-scope-chip");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(active));
      btn.onclick = () => {
        if (active) {
          for (const id of preset.ids) selectedScopeIds.delete(id);
        } else {
          selectedScopeIds = new Set(preset.ids);
          targetMenu.value = preset.ids[0] ?? "";
        }
        drawFields();
      };
      return btn;
    }));
  }
  function drawSelectedPills() {
    const box = $("review-scope-selected");
    const ids = [...selectedScopeIds];
    const selectedTarget = metadata.scopes.find((scope) => scope.id === targetMenu.value);
    const missingRelated = selectedTarget ? relatedScopesFor(selectedTarget).filter((item) => !selectedScopeIds.has(item.id)) : [];
    box.hidden = ids.length === 0 && missingRelated.length === 0;
    const nodes = [];
    const visible = ids.slice(0, 4);
    for (const id of visible) {
      const scope = metadata.scopes.find((item) => item.id === id);
      const pill = reviewElement("span", "", "tora-scope-pill");
      pill.append(reviewElement("span", friendlyScopeLabel(scope) || id));
      const remove = reviewElement("button", "\xD7", "tora-scope-pill-x");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove " + (friendlyScopeLabel(scope) || id));
      remove.onclick = () => {
        selectedScopeIds.delete(id);
        if (targetMenu.value === id) targetMenu.value = "";
        drawFields();
      };
      pill.append(remove);
      nodes.push(pill);
    }
    if (ids.length > visible.length) {
      const more = reviewElement("button", `+${ids.length - visible.length} more`, "tora-scope-link");
      more.type = "button";
      more.onclick = () => {
        $("review-fields").open = true;
      };
      nodes.push(more);
    }
    if (missingRelated.length) {
      const addRel = reviewElement("button", `+ Include related (${missingRelated.length})`, "tora-scope-link");
      addRel.type = "button";
      addRel.title = missingRelated.map((item) => friendlyScopeLabel(item)).slice(0, 6).join(", ");
      addRel.onclick = () => {
        for (const item of missingRelated) {
          if (selectedScopeIds.size < 64) selectedScopeIds.add(item.id);
        }
        drawFields();
      };
      nodes.push(addRel);
    }
    if (ids.length > 1) {
      const clear = reviewElement("button", "Clear", "tora-scope-link");
      clear.type = "button";
      clear.onclick = () => {
        selectedScopeIds.clear();
        targetMenu.value = "";
        drawFields();
      };
      nodes.push(clear);
    }
    box.replaceChildren(...nodes);
  }
  function drawFields() {
    const validIds = new Set(metadata.scopes.map((scope) => scope.id));
    for (const id of [...selectedScopeIds]) if (!validIds.has(id)) selectedScopeIds.delete(id);
    const selected = metadata.scopes.find((scope) => scope.id === targetMenu.value);
    const query = scopeFilterText.trim().toLowerCase();
    let list;
    if (query) {
      list = metadata.scopes.filter(
        (scope) => scope.id.toLowerCase().includes(query) || friendlyScopeLabel(scope).toLowerCase().includes(query) || scope.collection.toLowerCase().includes(query)
      );
    } else if (selected && !showAllScopeRecords) {
      list = [selected, ...relatedScopesFor(selected)];
      for (const id of selectedScopeIds) {
        if (!list.some((item) => item.id === id)) {
          const extra = metadata.scopes.find((item) => item.id === id);
          if (extra) list.push(extra);
        }
      }
    } else if (!showAllScopeRecords && metadata.scopes.length > 24) {
      const keyIds = /* @__PURE__ */ new Set([
        "$project.base",
        ...selectedScopeIds,
        ...(metadata.quickEdit?.texts ?? []).map((item) => item.id),
        ...(metadata.quickEdit?.colors ?? []).map((item) => item.componentId),
        ...(metadata.quickEdit?.timings ?? []).map((item) => item.behaviorId)
      ]);
      list = metadata.scopes.filter((scope) => keyIds.has(scope.id) || scope.collection === "scenes");
    } else {
      list = metadata.scopes;
    }
    $("review-fields").hidden = false;
    $("review-fields-summary").textContent = selectedScopeIds.size ? `Customize exact records (${selectedScopeIds.size} selected)` : "Customize exact records";
    const items = list.slice(0, 120).map((scope) => {
      const friendly = friendlyScopeLabel(scope);
      const label = reviewElement("label");
      const input = reviewElement("input");
      input.type = "checkbox";
      input.value = scope.id;
      input.dataset.reviewScope = "true";
      input.checked = selectedScopeIds.has(scope.id);
      input.onchange = () => {
        if (input.checked) selectedScopeIds.add(scope.id);
        else selectedScopeIds.delete(scope.id);
        drawScopePresets();
        drawSelectedPills();
        $("review-fields-summary").textContent = selectedScopeIds.size ? `Customize exact records (${selectedScopeIds.size} selected)` : "Customize exact records";
        paintOutline();
      };
      label.append(input, reviewElement("span", friendly));
      if (friendly.toLowerCase() !== scope.id.toLowerCase()) {
        label.append(reviewElement("code", scope.id, "tora-scope-id"));
      }
      return label;
    });
    if (!query && !showAllScopeRecords && list.length < metadata.scopes.length) {
      const showAll = reviewElement("button", `Show all ${metadata.scopes.length} records`, "tora-scope-link");
      showAll.type = "button";
      showAll.onclick = () => {
        showAllScopeRecords = true;
        drawFields();
      };
      items.push(showAll);
    } else if (query && list.length === 0) {
      items.push(reviewElement("span", "No matching records.", "tora-export-hint"));
    }
    $("review-field-options").replaceChildren(...items);
    drawScopePresets();
    drawSelectedPills();
    paintOutline();
  }
  function setTargetOptions() {
    const activeId = targetMenu.value;
    const prompt = reviewElement("option", "Pick an element to change\u2026");
    prompt.value = "";
    const keyIds = /* @__PURE__ */ new Set([
      "$project.base",
      ...(metadata.quickEdit?.texts ?? []).map((item) => item.id),
      ...(metadata.quickEdit?.colors ?? []).map((item) => item.componentId),
      ...(metadata.quickEdit?.timings ?? []).map((item) => item.behaviorId)
    ]);
    const keyGroup = [], visualGroup = [], logicGroup = [];
    for (const scope of metadata.scopes) {
      const friendly = friendlyScopeLabel(scope);
      const text = friendly.toLowerCase() === scope.id.toLowerCase() ? scope.id : `${friendly} (${scope.id})`;
      const option = reviewElement("option", text);
      option.value = scope.id;
      if (keyIds.has(scope.id)) keyGroup.push(option);
      else if (scope.collection === "components") visualGroup.push(option);
      else logicGroup.push(option);
    }
    const groups = [prompt];
    const addGroup = (label, options) => {
      if (!options.length) return;
      const group = reviewElement("optgroup");
      group.label = label;
      group.append(...options);
      groups.push(group);
    };
    addGroup("Key elements", keyGroup);
    addGroup("Visual objects", visualGroup);
    addGroup("Scenes, rules & assets", logicGroup);
    targetMenu.replaceChildren(...groups);
    targetMenu.value = metadata.scopes.some((scope) => scope.id === activeId) ? activeId : "";
    drawFields();
  }
  function selectMoment(next) {
    moment = next;
    before.seek(moment);
    if (candidateId || variantCompare) after.seek(moment);
    before.picker.dataset.active = !attachment.hidden || activeSideTab === "quick" ? "true" : "false";
    for (const button of $("review-moments").children)
      button.setAttribute("aria-pressed", String(button.dataset.moment === moment));
    setTargetOptions();
    if (candidateId) $("review-replay-change").hidden = !metadata.moments.some((item) => item.id === moment);
  }
  function visibleMoment() {
    const variables = before.state().variables;
    if (moment) return moment;
    const rules = metadata.momentRules;
    if (rules) {
      const progress = Number(variables[rules.progressVariable] ?? 0);
      if (variables[rules.phaseVariable] === "cta") return progress < rules.goal && metadata.moments.some((item) => item.id === "timeout") ? "timeout" : "end-card";
      if (progress > 0 && metadata.moments.some((item) => item.id === rules.progressMoment)) return rules.progressMoment;
    }
    return metadata.moments[0]?.id ?? "live";
  }
  function toggleAttachment(open) {
    attachment.hidden = !open;
    $("review-note-toggle").setAttribute("aria-expanded", String(open));
    $("review-note-toggle").dataset.active = String(open);
    before.picker.dataset.active = open ? "true" : "false";
    if (open) {
      before.freeze();
      moment = visibleMoment();
      showAllScopeRecords = false;
      scopeFilterText = "";
      $("review-scope-filter").value = "";
      setTargetOptions();
    } else {
      targetMenu.value = "";
      selectedScopeIds.clear();
      showAllScopeRecords = false;
      scopeFilterText = "";
      $("review-scope-filter").value = "";
      $("review-fields").open = false;
      const allowCreatesBox = $("review-allow-creates");
      if (allowCreatesBox) allowCreatesBox.checked = false;
      drawFields();
    }
  }
  function renderRefStrip() {
    const strip = $("review-ref-strip");
    if (!attachedRefFrame) {
      strip.hidden = true;
      strip.replaceChildren();
      return;
    }
    strip.hidden = false;
    const chip = reviewElement("div", "", "tora-attach-chip");
    const img = reviewElement("img");
    img.src = attachedRefFrame.previewUrl;
    img.alt = "";
    const info = reviewElement("div", "", "tora-attach-info");
    info.append(reviewElement("strong", attachedRefFrame.name), reviewElement("span", "Reference visual attached to next message"));
    const remove = reviewElement("button", "\xD7", "tora-attach-remove");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove reference photo");
    remove.onclick = () => {
      attachedRefFrame = null;
      renderRefStrip();
    };
    chip.append(img, info, remove);
    strip.replaceChildren(chip);
  }
  function activeVariant() {
    return metadata.variants?.variants.find((variant) => variant.id === activeVariantId);
  }
  function clearVariantComparison() {
    if (!variantCompare) return;
    variantCompare = false;
    comparisonVersion = void 0;
    after.hide();
    $("review-previews").dataset.compare = "false";
    $("review-before").querySelector("figcaption").hidden = true;
    $("review-after").querySelector("figcaption").textContent = "After";
    syncComparisonChoice();
  }
  const RTL_LANG_RE = /^(ar|fa|he|iw|ps|sd|ug|ur|yi)(?:-|$)/i;
  let editingVariantId = null;
  let variantIdManuallyEdited = false;
  let variantLabelAutoFilled = false;
  let deleteConfirmVariantId = null;
  let deleteConfirmTimer = null;
  function resetVariantDeleteConfirm() {
    clearTimeout(deleteConfirmTimer);
    deleteConfirmTimer = null;
    deleteConfirmVariantId = null;
    const btn = $("review-variant-delete");
    if (btn) btn.textContent = "Delete";
  }
  function slugifyVariantId(label) {
    const slug = String(label ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").replace(/-+$/, "").slice(0, 44);
    return slug.length >= 2 ? slug : "";
  }
  function friendlyLocalizableRole(kind, key) {
    const qeMatch = metadata.quickEdit?.texts?.find((item) => item.id === key);
    if (qeMatch?.roleLabel) return qeMatch.roleLabel;
    if (kind === "actionTexts") return "In-game popup";
    if (kind === "variables") return "Dynamic text";
    const tail = String(key).split(".").slice(-2).join(" ").replace(/[-_]+/g, " ");
    return tail ? tail[0].toUpperCase() + tail.slice(1) : "Text";
  }
  function syncRtlBadge() {
    const code = $("review-variant-language").value.trim();
    const isRtl = RTL_LANG_RE.test(code);
    $("review-variant-rtl-badge").hidden = !isRtl;
    const select = $("review-variant-language-select");
    const hasOpt = [...select.options].some((opt) => opt.value === code);
    select.value = hasOpt ? code : "custom";
  }
  function renderTranslationTable(values) {
    const container = $("review-variant-translation-rows");
    const localizable = metadata.variants.localizable ?? { texts: {}, actionTexts: {}, variables: {} };
    const buckets = [
      { key: "texts", textareaId: "review-variant-texts", entries: Object.entries(localizable.texts ?? {}) },
      { key: "actionTexts", textareaId: "review-variant-action-texts", entries: Object.entries(localizable.actionTexts ?? {}) },
      { key: "variables", textareaId: "review-variant-variables", entries: Object.entries(localizable.variables ?? {}) }
    ];
    const currentMaps = {
      texts: { ...localizable.texts ?? {}, ...values?.texts ?? {} },
      actionTexts: { ...localizable.actionTexts ?? {}, ...values?.actionTexts ?? {} },
      variables: { ...localizable.variables ?? {}, ...values?.variables ?? {} }
    };
    const syncTextareas = () => {
      $("review-variant-texts").value = JSON.stringify(currentMaps.texts, null, 2);
      $("review-variant-action-texts").value = JSON.stringify(currentMaps.actionTexts, null, 2);
      $("review-variant-variables").value = JSON.stringify(currentMaps.variables, null, 2);
      const pairs = buckets.flatMap((bucket) => bucket.entries.map(([k, orig]) => [String(orig), String(currentMaps[bucket.key][k] ?? "")]));
      const translated = pairs.filter(([orig, val]) => val.trim().length > 0 && val.trim() !== orig.trim()).length;
      const filled = pairs.filter(([, val]) => val.trim().length > 0).length;
      $("review-variant-loc-progress").textContent = pairs.length ? `${translated} / ${pairs.length} translated (${filled} filled)` : "No visible text strings found to translate.";
    };
    const rows = [];
    for (const bucket of buckets) {
      for (const [recordId, original] of bucket.entries) {
        const row = reviewElement("div", "", "tora-loc-row");
        const origWrap = reviewElement("div", "", "tora-loc-orig");
        origWrap.append(
          reviewElement("span", friendlyLocalizableRole(bucket.key, recordId), "tora-pill"),
          reviewElement("strong", String(original))
        );
        const input = reviewElement("input");
        input.type = "text";
        input.maxLength = 512;
        input.value = currentMaps[bucket.key][recordId] ?? original;
        input.placeholder = String(original);
        input.dataset.locBucket = bucket.key;
        input.dataset.locKey = recordId;
        input.setAttribute("aria-label", `Translation for ${original}`);
        if (RTL_LANG_RE.test($("review-variant-language").value.trim())) input.dir = "rtl";
        input.oninput = () => {
          currentMaps[bucket.key][recordId] = input.value;
          syncTextareas();
        };
        row.append(origWrap, input);
        rows.push(row);
      }
    }
    container.replaceChildren(...rows.length ? rows : [reviewElement("p", "No localizable text strings in this project.", "tora-export-hint")]);
    syncTextareas();
  }
  function syncVariantDialogVisibility() {
    const preset = $("review-variant-preset").value;
    const locale = preset === "locale";
    const hook = preset === "shorter-hook" && !editingVariantId;
    $("review-variant-hook-wrap").hidden = !hook;
    $("review-variant-language-wrap").hidden = !locale;
    $("review-variant-localization-fields").hidden = !locale;
    $("review-variant-language").required = locale;
    if (locale) syncRtlBadge();
  }
  function openVariantDialog(existingVariant = null) {
    editingVariantId = existingVariant ? existingVariant.id : null;
    variantIdManuallyEdited = Boolean(existingVariant);
    variantLabelAutoFilled = false;
    $("review-variant-error").textContent = "";
    $("review-variant-form").reset();
    $("review-variant-dialog-title").textContent = existingVariant ? `Edit variant \xB7 ${existingVariant.label}` : "Create a variant";
    $("review-variant-create").textContent = existingVariant ? "Save changes" : "Create & preview";
    $("review-variant-id").readOnly = Boolean(existingVariant);
    $("review-variant-preset").disabled = Boolean(existingVariant);
    if (existingVariant) {
      $("review-variant-id").value = existingVariant.id;
      $("review-variant-label").value = existingVariant.label;
      $("review-variant-preset").value = existingVariant.preset ?? "custom";
      $("review-variant-language").value = existingVariant.language ?? "";
      const existingTexts = Object.fromEntries(Object.entries(existingVariant.texts ?? {}).map(([k, v]) => [k, typeof v?.text === "string" ? v.text : ""]));
      renderTranslationTable({
        texts: existingTexts,
        actionTexts: existingVariant.actionTexts ?? {},
        variables: existingVariant.variables ?? {}
      });
    } else {
      $("review-variant-language").value = "";
      renderTranslationTable(null);
    }
    syncVariantDialogVisibility();
    $("review-variant-dialog").showModal();
    ($("review-variant-label") || $("review-variant-id")).focus();
  }
  function drawVariants() {
    const variants = metadata.variants?.variants ?? [];
    const signature = JSON.stringify([variants, metadata.variants?.diagnostics, activeVariantId, candidateId, variantCompare]);
    if (signature === variantDrawSignature) return;
    variantDrawSignature = signature;
    const strip = $("review-variant-strip");
    const choices = [];
    const choice = (id, label) => {
      const button = reviewElement("button", label, "review-variant-pill");
      button.type = "button";
      button.id = "review-variant-" + id;
      button.disabled = Boolean(candidateId);
      button.setAttribute("aria-pressed", String(activeVariantId === id));
      button.onclick = handle(() => selectVariant(id));
      return button;
    };
    if (variants.length) {
      choices.push(choice("base", "Base"));
      for (const variant2 of variants) choices.push(choice(variant2.id, variant2.label));
    }
    const add = reviewElement("button", "+ Variant", "review-variant-add");
    add.type = "button";
    add.id = "review-variant-add";
    add.disabled = Boolean(candidateId);
    add.setAttribute("aria-haspopup", "dialog");
    add.onclick = () => openVariantDialog(null);
    choices.push(add);
    strip.replaceChildren(...choices);
    const variant = activeVariant();
    $("review-variant-delta").hidden = !variant;
    if (variant) {
      $("review-variant-delta-summary").textContent = `Changes \xB7 ${variant.label}${variant.language ? " (" + variant.language + ")" : ""}`;
      const rows = variantTextDeltas(variant);
      const list = $("review-variant-delta-list");
      if (rows.length) {
        list.replaceChildren(...rows.map((row) => {
          const item = reviewElement("div", "", "review-variant-delta-row");
          item.append(reviewElement("span", row.kind, "tora-pill"), reviewElement("code", row.id), reviewElement("p", row.text || "(style override)"));
          if (row.detail) item.append(reviewElement("code", row.detail));
          return item;
        }));
      } else {
        list.replaceChildren(reviewElement("p", "No overrides yet. Use Quick Edit or Edit variant to customize this variant without changing Base."));
      }
      const diagnostics = (metadata.variants?.diagnostics ?? []).filter((item) => item.variantId === variant.id);
      $("review-variant-diagnostics").textContent = diagnostics.map((item) => `${item.recordId ? item.recordId + ": " : ""}${item.reason ?? item.code}`).join("\n");
      $("review-variant-edit").disabled = Boolean(candidateId);
      $("review-variant-compare").textContent = variantCompare ? "Close comparison" : "Compare vs Base";
      $("review-variant-compare").disabled = Boolean(candidateId);
      $("review-variant-reset").disabled = Boolean(candidateId);
      $("review-variant-delete").disabled = Boolean(candidateId);
    }
    updateExportButton();
  }
  const assetsByRevision = /* @__PURE__ */ new Map();
  async function revisionAssets(revision) {
    if (assetsByRevision.has(revision)) return assetsByRevision.get(revision);
    const render = await api("/render?revision=" + encodeURIComponent(revision));
    assetsByRevision.set(revision, render.assets);
    while (assetsByRevision.size > 4) assetsByRevision.delete(assetsByRevision.keys().next().value);
    return render.assets;
  }
  async function projectData(revision) {
    const encoded = encodeURIComponent(revision);
    const [document2, assets] = await Promise.all([api("?revision=" + encoded), revisionAssets(revision)]);
    return { project: document2.project, assets };
  }
  async function previewData(revision, variantId) {
    if (variantId === "base") return projectData(revision);
    const query = new URLSearchParams({ variant: variantId, revision });
    const [materialized, assets] = await Promise.all([api("/variants?" + query), revisionAssets(revision)]);
    return { project: { ...materialized.project, assets }, assets, variant: materialized.variant };
  }
  async function mountCurrent() {
    const revision = metadata.expected.revisionId;
    const variantId = activeVariantId;
    const variantHash = metadata.variants?.hash;
    const data = await previewData(revision, variantId);
    if (variantId !== activeVariantId || revision !== metadata.expected.revisionId) return;
    before.mount(data);
    displayedRevision = revision;
    displayedVariantId = variantId;
    displayedVariantHash = variantHash;
    if (moment && metadata.moments.some((item) => item.id === moment)) selectMoment(moment);
    else before.playback();
  }
  async function selectVariant(id, { force = false } = {}) {
    if (candidateId) throw Error("Choose Use this version or Discard before switching variants.");
    if (!force && id === activeVariantId && !variantCompare) return;
    if (id !== "base" && !metadata.variants.variants.some((variant) => variant.id === id)) throw Error("That variant is no longer available.");
    const version = ++variantSwitchVersion;
    const revision = metadata.expected.revisionId;
    clearVariantComparison();
    resetVariantDeleteConfirm();
    activeVariantId = id;
    drawVariants();
    updateExportButton();
    quickEditCtrl.render();
    invalidateQaIfStale();
    const isDraftStore = (url) => !url || url === "https://play.google.com/store/apps/details?id=com.playablelab.draft" || /id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(url);
    const activeStoreUrl = activeVariant()?.storeUrl ?? metadata.storeUrl;
    if (document.activeElement !== $("review-store-url")) $("review-store-url").value = isDraftStore(activeStoreUrl) ? "" : activeStoreUrl ?? "";
    $("review-variant-status").textContent = "Loading " + (activeVariant()?.label ?? "Base") + "\u2026";
    try {
      const data = await previewData(revision, id);
      if (version !== variantSwitchVersion || id !== activeVariantId || revision !== metadata.expected.revisionId) return;
      before.applyVariant(data);
      displayedRevision = revision;
      displayedVariantId = id;
      displayedVariantHash = metadata.variants?.hash;
      if (moment && metadata.moments.some((item) => item.id === moment)) selectMoment(moment);
      else before.playback();
      $("review-variant-status").textContent = "Previewing " + (activeVariant()?.label ?? "Base") + ".";
    } catch (error) {
      if (version === variantSwitchVersion) $("review-variant-status").textContent = "";
      throw error;
    }
  }
  async function compareActiveVariant() {
    if (candidateId) throw Error("Choose Use this version or Discard before comparing a variant.");
    if (variantCompare) {
      clearVariantComparison();
      await mountCurrent();
      drawVariants();
      return;
    }
    const variant = activeVariant();
    if (!variant) return;
    const version = ++variantSwitchVersion;
    const revision = metadata.expected.revisionId;
    $("review-variant-status").textContent = "Loading Base comparison\u2026";
    const [baseline, selected] = await Promise.all([projectData(revision), previewData(revision, variant.id)]);
    if (version !== variantSwitchVersion || variant.id !== activeVariantId || revision !== metadata.expected.revisionId) return;
    before.mount(baseline);
    after.show();
    after.mount(selected);
    displayedRevision = revision;
    displayedVariantId = "base";
    displayedVariantHash = metadata.variants?.hash;
    variantCompare = true;
    comparisonVersion = void 0;
    toggleAttachment(false);
    $("review-previews").dataset.compare = "true";
    $("review-before").querySelector("figcaption").textContent = "Base";
    $("review-before").querySelector("figcaption").hidden = false;
    $("review-after").querySelector("figcaption").textContent = variant.label;
    const checkpoint = moment && metadata.moments.some((item) => item.id === moment) ? moment : metadata.moments[0]?.id;
    if (checkpoint) selectMoment(checkpoint);
    else {
      before.playback();
      after.playback();
    }
    $("review-variant-status").textContent = "";
    syncComparisonChoice();
    drawVariants();
  }
  $("review-variant-edit").onclick = () => {
    const variant = activeVariant();
    if (variant) openVariantDialog(variant);
  };
  $("review-variant-delete").onclick = handle(async () => {
    const variant = activeVariant();
    if (!variant) return;
    if (deleteConfirmVariantId !== variant.id) {
      resetVariantDeleteConfirm();
      deleteConfirmVariantId = variant.id;
      $("review-variant-delete").textContent = "Confirm delete?";
      deleteConfirmTimer = setTimeout(resetVariantDeleteConfirm, 4e3);
      return;
    }
    resetVariantDeleteConfirm();
    const deleted = await api("/variants", {
      action: "delete",
      variantId: variant.id,
      expectedVariantRevision: metadata.variants.revision
    });
    metadata.variants = { ...metadata.variants, ...deleted };
    variantDrawSignature = void 0;
    await selectVariant("base", { force: true });
    $("review-variant-status").textContent = `Deleted variant "${variant.label}".`;
  });
  $("review-variant-compare").onclick = handle(compareActiveVariant);
  $("review-variant-reset").onclick = handle(() => selectVariant("base"));
  $("review-variant-close").onclick = () => $("review-variant-dialog").close();
  $("review-variant-dialog").addEventListener("click", (event) => {
    if (event.target === $("review-variant-dialog")) $("review-variant-dialog").close();
  });
  $("review-variant-id").addEventListener("input", () => {
    variantIdManuallyEdited = Boolean($("review-variant-id").value.trim());
  });
  $("review-variant-label").addEventListener("input", () => {
    variantLabelAutoFilled = false;
    if (!variantIdManuallyEdited && !editingVariantId) {
      $("review-variant-id").value = slugifyVariantId($("review-variant-label").value);
    }
  });
  function applySelectedLanguageDefaults(selectEl) {
    const optLabel = selectEl.selectedOptions[0]?.textContent?.split(" \xB7 ")[0] ?? "";
    if (!editingVariantId && optLabel && (!$("review-variant-label").value.trim() || variantLabelAutoFilled)) {
      $("review-variant-label").value = optLabel.replace(/\s*\(RTL\)\s*/i, "").trim();
      variantLabelAutoFilled = true;
      if (!variantIdManuallyEdited) $("review-variant-id").value = slugifyVariantId($("review-variant-label").value);
    }
  }
  $("review-variant-language-select").onchange = (event) => {
    const code = event.target.value;
    if (code !== "custom") {
      $("review-variant-language").value = code;
      applySelectedLanguageDefaults(event.target);
    } else {
      $("review-variant-language").focus();
    }
    syncRtlBadge();
    const isRtl = RTL_LANG_RE.test($("review-variant-language").value.trim());
    for (const input of $("review-variant-translation-rows").querySelectorAll("input[data-loc-key]")) {
      input.dir = isRtl ? "rtl" : "ltr";
    }
  };
  $("review-variant-language").addEventListener("input", () => {
    syncRtlBadge();
    const isRtl = RTL_LANG_RE.test($("review-variant-language").value.trim());
    for (const input of $("review-variant-translation-rows").querySelectorAll("input[data-loc-key]")) {
      input.dir = isRtl ? "rtl" : "ltr";
    }
  });
  $("review-variant-preset").onchange = () => {
    syncVariantDialogVisibility();
    if ($("review-variant-preset").value === "locale") {
      const select = $("review-variant-language-select");
      if (!$("review-variant-language").value.trim()) {
        const picked = select.value;
        if (picked && picked !== "custom") {
          $("review-variant-language").value = picked;
          applySelectedLanguageDefaults(select);
        }
      }
      syncRtlBadge();
      renderTranslationTable(null);
    }
  };
  $("review-variant-form").onsubmit = handle(async () => {
    const submit = $("review-variant-create");
    submit.disabled = true;
    $("review-variant-error").textContent = "";
    try {
      const preset = $("review-variant-preset").value, locale = preset === "locale", readMap = (id2) => {
        const value = JSON.parse($(id2).value || "{}");
        if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((entry) => typeof entry !== "string")) throw Error("Translation maps must contain string values.");
        return value;
      };
      const label = $("review-variant-label").value.trim();
      const id = $("review-variant-id").value.trim() || slugifyVariantId(label);
      if (!id) throw Error("Enter a valid short ID (lowercase letters, numbers, and hyphens).");
      const localization = locale ? { texts: readMap("review-variant-texts"), actionTexts: readMap("review-variant-action-texts"), variables: readMap("review-variant-variables") } : {};
      let result;
      if (editingVariantId) {
        const existing = metadata.variants.variants.find((item) => item.id === editingVariantId);
        const lang = locale ? $("review-variant-language").value.trim() : existing?.language;
        const rtlDir = lang && RTL_LANG_RE.test(lang) ? "rtl" : void 0;
        const updatedVariant = {
          ...existing ?? { id, preset },
          id: editingVariantId,
          label,
          ...locale ? {
            preset: "locale",
            language: lang,
            texts: Object.fromEntries(Object.entries(localization.texts).map(([k, text]) => [k, { ...existing?.texts?.[k] ?? {}, text, ...rtlDir ? { direction: rtlDir } : {} }])),
            actionTexts: localization.actionTexts,
            variables: localization.variables
          } : {}
        };
        result = await api("/variants", {
          action: "upsert",
          variant: updatedVariant,
          expectedVariantRevision: metadata.variants.revision
        });
      } else {
        const hookText = preset === "shorter-hook" ? $("review-variant-hook-text").value.trim() : "";
        result = await api("/variants", {
          action: "preset",
          id,
          label,
          preset,
          ...hookText ? { text: hookText } : {},
          ...locale ? { language: $("review-variant-language").value.trim(), ...localization } : {},
          expectedVariantRevision: metadata.variants.revision
        });
      }
      metadata.variants = { ...metadata.variants, ...result };
      variantDrawSignature = void 0;
      editingVariantId = null;
      $("review-variant-dialog").close();
      $("review-variant-form").reset();
      await selectVariant(result.variant.id, { force: true });
    } catch (error) {
      $("review-variant-error").textContent = errorLabels[error.message] ?? error.message;
    } finally {
      submit.disabled = false;
    }
  });
  async function closeCandidate() {
    candidateBanner.hide();
    candidateId = void 0;
    comparisonVersion = void 0;
    after.hide();
    $("review-previews").dataset.compare = "false";
    $("review-replay-change").hidden = true;
    $("review-before").querySelector("figcaption").textContent = "Before";
    $("review-before").querySelector("figcaption").hidden = true;
    $("review-after").querySelector("figcaption").textContent = "After";
    syncComparisonChoice();
    await mountCurrent();
    requestSignature = void 0;
  }
  let pendingComparison;
  async function compare(request) {
    if (candidateId === request.id) return;
    if (pendingComparison?.id === request.id) return pendingComparison.ready;
    const ready = mountComparison(request);
    pendingComparison = { id: request.id, ready };
    try {
      await ready;
    } finally {
      if (pendingComparison?.ready === ready) pendingComparison = void 0;
    }
  }
  async function mountComparison(request) {
    clearVariantComparison();
    const [baseline, candidate] = await Promise.all([
      displayedRevision === (request.baseline ?? request.expected).revisionId && displayedVariantId === "base" ? void 0 : projectData((request.baseline ?? request.expected).revisionId),
      api("/review?candidate=" + encodeURIComponent(request.id))
    ]);
    if (baseline) {
      before.mount(baseline);
      displayedRevision = (request.baseline ?? request.expected).revisionId;
      displayedVariantId = "base";
      displayedVariantHash = metadata.variants?.hash;
    }
    comparisonVersion = void 0;
    toggleAttachment(false);
    $("review-previews").dataset.compare = "true";
    $("review-before").querySelector("figcaption").textContent = "Before";
    $("review-before").querySelector("figcaption").hidden = false;
    $("review-after").querySelector("figcaption").textContent = "After";
    after.show();
    after.mount(candidate);
    candidateId = request.id;
    candidateBanner.hide();
    const requestedMoment = request.notes?.find((note) => note.target)?.moment ?? request.notes?.[0]?.moment ?? request.moment;
    const checkpoint = metadata.moments.some((item) => item.id === requestedMoment) ? requestedMoment : metadata.moments[0]?.id;
    if (checkpoint) selectMoment(checkpoint);
    syncComparisonChoice();
    drawRequests();
  }
  const unresolved = ["waiting", "claimed", "needs-scope", "rejected", "building"];
  const onCurrentVersion = (request) => (request.baseline ?? request.expected).revisionId === metadata.expected.revisionId;
  const notesOf = (request) => request.notes ?? [request];
  function editSavedNotes(request) {
    if (draftText.value.trim() || queuedNotes.length) throw Error("Send or clear your current message before reusing a past one.");
    editingRequestId = request.id;
    queuedNotes = [];
    queuedExpected = void 0;
    draftExpected = metadata.expected;
    draftText.value = notesOf(request).map((note) => note.text ?? note.note).filter(Boolean).join("\n");
    resizeDraft();
    toggleAttachment(true);
    targetMenu.value = "";
    selectedScopeIds = new Set(notesOf(request).flatMap((note) => note.scope ?? []));
    drawFields();
    if (request.readOnly || !selectedScopeIds.size) $("review-fields").open = true;
    const allowCreatesBox = $("review-allow-creates");
    if (allowCreatesBox) allowCreatesBox.checked = notesOf(request).some((note) => note.allowCreates === true);
    $("review-queued").open = false;
    feedbackStatus.textContent = request.readOnly ? "Historical request: choose a new scope, then create a review on the current baseline." : "Review the scope, then create a fresh request on the current baseline.";
    draftText.focus();
    drawRequests();
    drawQueued();
  }
  function composeChatTurn(request) {
    const turn = reviewElement("div", "", "tora-chat-turn");
    const current = onCurrentVersion(request), status = request.status;
    const notes = notesOf(request);
    const userBubble = reviewElement("div", "", "tora-bubble tora-bubble-user");
    const userMeta = reviewElement("div", "", "tora-bubble-meta");
    userMeta.append(reviewElement("strong", request.readOnly ? "Historical chat" : "You"));
    userBubble.append(userMeta);
    const list = reviewElement("ul", "", "review-note-items");
    for (const note of notes) {
      const row = reviewElement("li");
      row.append(reviewElement("strong", noteLabel(note)), reviewElement("p", note.text ?? note.note));
      list.append(row);
    }
    userBubble.append(list);
    turn.append(userBubble);
    const response = reviewElement("div", "", "tora-bubble tora-bubble-assistant");
    response.dataset.status = status;
    const meta = reviewElement("div", "", "tora-bubble-meta");
    meta.append(reviewElement("strong", "External agent"), reviewElement("span", !current ? "Earlier version" : statusLabels[status] ?? status, "tora-status-badge"));
    response.append(meta);
    if (request.readOnly) response.append(reviewElement("p", "Read-only history. Create a new scoped review to reuse these notes."));
    if (status === "building") response.append(reviewElement("p", "The external client is building and checking a candidate."));
    if (request.candidate) response.append(reviewElement("p", request.candidate.summary));
    if (request.candidate?.changedIds?.length) {
      const details = reviewElement("details", "", "tora-diff-details");
      details.append(reviewElement("summary", "Changed records (" + request.candidate.changedIds.length + ")"));
      const changed = reviewElement("ul");
      for (const id of request.candidate.changedIds) changed.append(reviewElement("li", id));
      details.append(changed);
      response.append(details);
    }
    if (request.reason) response.append(reviewElement("p", errorLabels[request.reason] ?? request.reason));
    if (request.creativeQa?.blockers?.length) {
      const diagnostics = reviewElement("pre", JSON.stringify(request.creativeQa.blockers, null, 2));
      response.append(diagnostics);
    }
    const controls = reviewElement("div", "", "review-actions");
    const action = (label, callback, primary = false, parent = controls) => {
      const button = reviewElement("button", label, primary ? "review-primary" : "");
      button.type = "button";
      button.onclick = handle(callback);
      parent.append(button);
      return button;
    };
    if (status === "candidate" && current && !request.readOnly) {
      if (candidateId !== request.id) action("Compare preview", () => compare(request));
      action("Use this version", async () => {
        await api("/review", { action: "promote", requestId: request.id });
        metadata = await api("/review");
        await closeCandidate();
        await updateMetadata(false);
        feedbackStatus.textContent = "Version applied.";
      }, true);
      action("Discard", async () => {
        await api("/review", { action: "discard", requestId: request.id });
        metadata = await api("/review");
        if (candidateId === request.id) await closeCandidate();
        await updateMetadata(false);
      });
    } else if (request.readOnly || status === "discarded") {
      action(request.readOnly ? "Create new review from these notes" : "Reuse notes", () => editSavedNotes(request));
    } else if (unresolved.includes(status) && !["building"].includes(status)) {
      action("Edit notes and scope", () => editSavedNotes(request));
    }
    if (current && !request.readOnly && ["waiting", "claimed", "needs-scope", "rejected"].includes(status)) {
      const prompt = buildMcpHandoffPrompt({projectId, request});
      controls.append(createCopyMcpPromptButton({
        prompt,
        onStatus: text => { feedbackStatus.textContent = text; },
      }));
      const manual = reviewElement("details", "", "review-manual");
      manual.append(reviewElement("summary", "View external-agent handoff"));
      const instruction = reviewElement("textarea");
      instruction.setAttribute("aria-label", "Agent handoff");
      instruction.readOnly = true;
      instruction.rows = 4;
      instruction.value = prompt;
      action("Copy handoff", () => copyInstruction(instruction, feedbackStatus), false, manual);
      manual.append(instruction);
      controls.append(manual);
    }
    if (controls.childElementCount) response.append(controls);
    turn.append(response);
    return turn;
  }
  function drawRequests() {
    const chronological = metadata.requests.filter((request) => request.status !== "superseded");
    const activeCandidate = [...chronological].reverse().find((request) => onCurrentVersion(request) && request.status === "candidate");
    const activeResolving = [...chronological].reverse().find((request) => onCurrentVersion(request) && request.status === "building");
    $("review-candidate-banner").hidden = !activeCandidate;
    if (!activeCandidate || activeCandidate.id === candidateId) candidateBanner.hide();
    const signature = JSON.stringify([chronological, metadata.expected.revisionId, candidateId]);
    if (signature === requestSignature) return;
    requestSignature = signature;
    const historyItems = chronological.filter((item) => item !== activeCandidate && item !== activeResolving);
    const activeItems = [activeResolving, activeCandidate].filter(Boolean);
    $("review-requests").replaceChildren(...historyItems.map((request) => composeChatTurn(request)));
    $("review-active").replaceChildren(...activeItems.map((request) => composeChatTurn(request)));
    scrollThread();
  }
  let activeSideTab = "chat";
  let safeAreasVisible = false;
  const quickEditCtrl = createQuickEditPanel({
    container: $("review-quick-edit-pane"),
    projectId,
    api,
    getMetadata: () => metadata,
    getAssetDataUrl: (assetId) => {
      const list = assetsByRevision.get(displayedRevision);
      const match = Array.isArray(list) ? list.find((item) => item.id === assetId) : null;
      return match?.data ? `data:${match.mime};base64,${match.data}` : "";
    },
    isCandidateActive: () => Boolean(candidateId),
    getActiveVariant: () => activeVariant() ?? null,
    getActiveVariantLabel: () => activeVariant()?.label ?? "",
    onUpdated: async () => {
      await updateMetadata(true, false);
      await refreshBudget(true);
    },
    onSelectMoment: (nextMoment) => {
      if (metadata.moments.some((item) => item.id === nextMoment)) selectMoment(nextMoment);
    },
    onHighlight: (ids) => {
      before.outlines(ids ?? []);
    },
    onStatus: (msg) => {
      feedbackStatus.textContent = msg;
    },
    onError: (err) => {
      if (!err) $("review-error").textContent = "";
      else showError(typeof err === "string" ? Error(err) : err);
    },
    prepareImageFile,
    prepareAudioFile,
    formatBytes,
    reviewElement,
    isHosted
  });
  function setSideTab(tab) {
    activeSideTab = tab === "quick" ? "quick" : "chat";
    const isQuick = activeSideTab === "quick";
    $("review-tab-chat").setAttribute("aria-selected", String(!isQuick));
    $("review-tab-quick").setAttribute("aria-selected", String(isQuick));
    $("review-chat-pane").hidden = isQuick;
    $("review-quick-edit-pane").hidden = !isQuick;
    $("review-note-toggle").hidden = isQuick || !metadata.scopes.length;
    if (isQuick) {
      toggleAttachment(false);
      quickEditCtrl.render();
      before.picker.dataset.active = before.isPlaying() ? "false" : "true";
    } else {
      before.outlines([]);
      before.picker.dataset.active = attachment.hidden ? "false" : "true";
    }
  }
  $("review-tab-chat").onclick = () => setSideTab("chat");
  $("review-tab-quick").onclick = () => setSideTab("quick");
  async function updateMetadata(fetchLatest = true, automaticCompare = false) {
    if (fetchLatest) metadata = await api("/review");
    metadata.variants ??= { format: "tora-variants-1", revision: 0, variants: [] };
    metadata.moments ??= [{ id: "opening", label: "Opening" }];
    metadata.targets ??= [];
    metadata.scopes ??= [];
    if (activeVariantId !== "base" && !metadata.variants.variants.some((variant) => variant.id === activeVariantId)) {
      activeVariantId = "base";
      variantSwitchVersion++;
      clearVariantComparison();
    }
    const variantContextChanged = displayedVariantHash !== metadata.variants.hash;
    if (variantCompare && (displayedRevision !== metadata.expected.revisionId || variantContextChanged)) clearVariantComparison();
    $("review-title").textContent = metadata.name;
    updateRouteHint();
    const staleNote = draftExpected && draftExpected.revisionId !== metadata.expected.revisionId;
    if (staleNote) feedbackStatus.textContent = "The playable changed. Press play to sync the preview.";
    const activeCandidate = metadata.requests.find((request) => request.id === candidateId);
    if (candidateId && (activeCandidate?.status !== "candidate" || !onCurrentVersion(activeCandidate))) {
      toggleAttachment(false);
      await closeCandidate();
      feedbackStatus.textContent = "Reopened the latest playable version.";
    }
    drawQueued();
    drawQuickChips();
    drawWinSoundControls();
    $("review-undo").hidden = !metadata.canUndo;
    $("review-redo").hidden = !metadata.canRedo;
    drawVariants();
    updateExportButton();
    quickEditCtrl.render();
    invalidateQaIfStale();
    const isDraftStore = (url) => !url || url === "https://play.google.com/store/apps/details?id=com.playablelab.draft" || /id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(url);
    const activeStoreUrl = activeVariant()?.storeUrl ?? metadata.storeUrl;
    if (document.activeElement !== $("review-store-url")) $("review-store-url").value = isDraftStore(activeStoreUrl) ? "" : activeStoreUrl ?? "";
    if (!candidateId && !variantCompare && !staleNote && (displayedRevision !== metadata.expected.revisionId || displayedVariantId !== activeVariantId || variantContextChanged)) await mountCurrent();
    drawRequests();
    const candidate = metadata.requests.findLast((request) => request.status === "candidate" && onCurrentVersion(request));
    if (automaticCompare && candidate && !candidateId && !draftText.value.trim() && !queuedNotes.length) await compare(candidate);
    return metadata;
  }
  for (const item of metadata.moments) {
    const button = reviewElement("button", item.label);
    button.type = "button";
    button.dataset.moment = item.id;
    button.disabled = true;
    button.setAttribute("aria-pressed", "false");
    button.onclick = handle(() => selectMoment(item.id));
    $("review-moments").append(button);
  }
  $("review-replay-change").onclick = handle(() => {
    const version = comparisonVersion ?? "after";
    comparisonVersion = version;
    syncComparisonChoice();
    before.seek(moment);
    after.seek(moment);
    (version === "after" ? after : before).seek(moment, { motion: true });
  });
  async function toggleVersionPlay(version, restart = false) {
    const target = version === "after" ? after : before;
    const other = version === "after" ? before : after;
    if (!restart && target.isPlaying()) {
      target.freeze();
      if (version === "before" && activeSideTab === "quick") before.picker.dataset.active = "true";
      return;
    }
    if (candidateId || variantCompare) {
      comparisonVersion = version;
      other.freeze();
      syncComparisonChoice();
    }
    if (draftText.value.trim()) draftExpected = metadata.expected;
    drawQueued();
    toggleAttachment(false);
    moment = void 0;
    for (const button of $("review-moments").children) button.setAttribute("aria-pressed", "false");
    if (version === "before" && !candidateId && displayedRevision !== metadata.expected.revisionId) {
      await mountCurrent();
    } else if (restart) {
      target.playback();
    } else {
      target.resume();
    }
    if (version === "before") before.picker.dataset.active = "false";
    feedbackStatus.textContent = "";
  }
  $("review-before-toggle").onclick = handle(() => toggleVersionPlay("before", false));
  $("review-before-restart").onclick = handle(() => toggleVersionPlay("before", true));
  $("review-after-toggle").onclick = handle(() => toggleVersionPlay("after", false));
  $("review-after-restart").onclick = handle(() => toggleVersionPlay("after", true));
  const deviceSelect = $("review-device");
  function applyViewport() {
    const deviceId = deviceSelect.value;
    $("review-previews").dataset.orientation = orientation.value;
    before.orient();
    after.orient();
    before.setDevice(deviceId);
    after.setDevice(deviceId);
    before.freeze();
    if (candidateId || variantCompare) after.freeze();
    if (moment && metadata.moments.some((item) => item.id === moment)) selectMoment(moment);
  }
  deviceSelect.onchange = handle(applyViewport);
  orientation.onchange = handle(applyViewport);
  $("review-safe-areas").onclick = () => {
    safeAreasVisible = !safeAreasVisible;
    $("review-safe-areas").setAttribute("aria-pressed", String(safeAreasVisible));
    before.setSafeAreas(safeAreasVisible);
    after.setSafeAreas(safeAreasVisible);
  };
  $("review-note-toggle").onclick = handle(() => toggleAttachment(attachment.hidden));
  $("review-clear-target").onclick = handle(() => toggleAttachment(false));
  targetMenu.onchange = () => {
    showAllScopeRecords = false;
    selectedScopeIds = targetMenu.value ? /* @__PURE__ */ new Set([targetMenu.value]) : /* @__PURE__ */ new Set();
    drawFields();
  };
  $("review-scope-filter").oninput = (event) => {
    scopeFilterText = event.target.value;
    drawFields();
  };
  $("rev-menu-target").onclick = () => {
    popover.close();
    toggleAttachment(true);
    targetMenu.focus();
  };
  $("rev-menu-asset").onclick = () => {
    popover.close();
    $("review-asset-picker").click();
  };
  $("rev-menu-ref").onclick = () => {
    popover.close();
    $("review-ref-picker").click();
  };
  $("rev-menu-queue").onclick = handle(() => {
    popover.close();
    if (!draftText.value.trim()) throw Error("Write a message first, then click Queue to add another note to the same turn.");
    queuedExpected ??= draftExpected ?? metadata.expected;
    queuedNotes.push(readDraft());
    draftExpected = void 0;
    draftText.value = "";
    resizeDraft();
    toggleAttachment(false);
    drawQueued();
    $("review-queued").open = true;
    draftText.focus();
  });
  $("review-asset-picker").onchange = handle(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (candidateId) throw Error("Apply or discard the active candidate before uploading a new asset.");
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    feedbackStatus.textContent = `Preparing ${file.name}\u2026`;
    const prepared = ["wav", "mp3", "ogg", "m4a", "aac"].includes(ext) ? await prepareAudioFile(file) : await prepareImageFile(file, { asReference: false });
    const baseId = file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z]+/, "asset-").slice(0, 60);
    const assetId = `${baseId || "asset"}-${Date.now().toString(36).slice(-4)}`;
    feedbackStatus.textContent = `Uploading ${prepared.name}\u2026`;
    const uploaded = await api("/assets", {
      expected: metadata.expected,
      asset: {
        id: assetId,
        mime: prepared.mime,
        data: prepared.data,
        rights: "Creator uploaded directly in Tora Studio and confirmed commercial rights."
      }
    });
    feedbackStatus.textContent = "";
    const log = reviewElement("div", "", "tora-bubble tora-bubble-assistant");
    const meta = reviewElement("div", "", "tora-bubble-meta"), receipt = uploaded.asset.optimization;
    meta.append(reviewElement("strong", "Tora"), reviewElement("span", "Asset added", "tora-status-badge"));
    const savings = receipt ? ` \xB7 ${receipt.mode}-optimized from ${formatBytes(receipt.originalBytes)} (${receipt.savedPercent >= 0 ? "-" : "+"}${Math.abs(receipt.savedPercent)}%)` : "";
    log.append(meta, reviewElement("p", `Added "${prepared.name}" (${formatBytes(uploaded.asset.bytes)}${savings}) as asset "${assetId}". Use Quick Edit or your connected AI client to assign it.`));
    if (receipt && receipt.originalBytes <= 7e5 && receipt.originalHash !== uploaded.asset.hash) {
      const lossless = reviewElement("button", "Use lossless", "review-button");
      lossless.type = "button";
      lossless.onclick = handle(async () => {
        lossless.disabled = true;
        try {
          const restored = await api("/assets", { expected: metadata.expected, asset: { id: assetId, mime: receipt.originalMime, sourceHash: receipt.originalHash, optimize: "lossless", rights: uploaded.asset.rights } });
          log.append(reviewElement("p", `Lossless delivery restored (${formatBytes(restored.asset.bytes)}).`));
          await updateMetadata();
        } catch (error) {
          lossless.disabled = false;
          throw error;
        }
      });
      log.append(lossless);
    }
    $("review-local-log").append(log);
    await updateMetadata();
    scrollThread();
  });
  $("review-ref-picker").onchange = handle(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (file.type.startsWith("video/") || ["mp4", "webm", "mov"].includes(ext)) {
      feedbackStatus.textContent = `Grabbing visual keyframe from ${file.name}\u2026`;
      const extracted = await extractVideoKeyframes(file, { frameCount: 1 });
      attachedRefFrame = extracted.frames[0];
    } else {
      feedbackStatus.textContent = `Preparing reference photo ${file.name}\u2026`;
      attachedRefFrame = await prepareImageFile(file, { asReference: true });
    }
    feedbackStatus.textContent = "";
    renderRefStrip();
    draftText.focus();
  });
  before.picker.onclick = (event) => {
    const hit = before.pick(event);
    if (activeSideTab === "quick") {
      if (quickEditCtrl.focusFromHit(hit)) {
        before.outlines(hit.slice(0, 1));
      }
      return;
    }
    const targetId = hit.find((id) => metadata.scopes.some((scope) => scope.collection === "components" && scope.id === id));
    if (targetId) {
      targetMenu.value = targetId;
      selectedScopeIds = /* @__PURE__ */ new Set([targetId]);
      showAllScopeRecords = false;
      drawFields();
    }
  };
  new ResizeObserver(paintOutline).observe(before.picker);
  function noteLabel(note) {
    if (note.allowCreates && note.scope?.length === 1 && note.scope[0] === "$project.base") return "New playable brief";
    if (note.scope?.length) return note.scope.map((id) => friendlyScopeLabel(metadata.scopes.find((scope) => scope.id === id)) || id).join(", ");
    return metadata.targets.find((item) => item.id === note.target)?.label ?? metadata.moments.find((item) => item.id === note.moment)?.label ?? "Scoped review";
  }
  function drawQueued() {
    const stale = [queuedExpected, draftExpected].some((expected) => expected && expected.revisionId !== metadata.expected.revisionId);
    const hasText = Boolean(draftText.value.trim());
    const unavailable = Boolean(candidateId);
    $("review-note-toggle").hidden = activeSideTab === "quick" || !metadata.scopes.length;
    $("review-note-toggle").disabled = unavailable;
    draftText.disabled = unavailable;
    $("review-queued").hidden = queuedNotes.length === 0;
    $("review-queued-label").textContent = queuedNotes.length + (queuedNotes.length === 1 ? " note queued" : " notes queued");
    $("review-submit").disabled = stale || unavailable || !hasText && !queuedNotes.length;
    const signature = JSON.stringify([stale, queuedNotes.map((note) => [note.scope, note.moment, note.text])]);
    if (signature === queuedSignature) return;
    queuedSignature = signature;
    const items = queuedNotes.map((note, index) => {
      const item = reviewElement("li");
      item.append(reviewElement("strong", noteLabel(note)), reviewElement("p", note.text ?? note.note));
      const remove = reviewElement("button", "Remove");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove note " + (index + 1));
      remove.onclick = handle(() => {
        queuedNotes.splice(index, 1);
        if (!queuedNotes.length) queuedExpected = void 0;
        drawQueued();
      });
      item.append(remove);
      return item;
    });
    if (queuedNotes.length && stale) items.push(reviewElement("li", "Remove these notes to revise the current version."));
    $("review-queued-notes").replaceChildren(...items);
  }
  function readDraft() {
    const text = draftText.value.trim();
    if (!text) throw Error("Write a visual review note first.");
    const scope = selectedScopeIds.size ? [...selectedScopeIds] : [...$("review-field-options").querySelectorAll("input[data-review-scope]:checked")].map((input) => input.value);
    if (!scope.length) throw Error("Pick a target (click the preview, use a quick preset, or choose from the menu) before sending.");
    const frame = attachedRefFrame?.data && attachedRefFrame.data.length < 25e4 ? attachedRefFrame.data : before.capture();
    const activeScene = before.state()?.scene;
    const sceneId = metadata.scopes.some((item) => item.collection === "scenes" && item.id === activeScene) ? activeScene : void 0;
    return {
      noteId: crypto.randomUUID(),
      text,
      scope,
      allowCreates: $("review-allow-creates")?.checked === true,
      moment: moment ?? visibleMoment(),
      ...sceneId ? { sceneId } : {},
      ...frame && frame.length < 25e4 ? { frame } : {}
    };
  }
  draftText.oninput = () => {
    if (draftText.value.trim()) draftExpected ??= metadata.expected;
    else draftExpected = void 0;
    drawQueued();
  };
  notePanel.onsubmit = handle(async () => {
    if (!queuedNotes.length && !draftText.value.trim()) return;
    const baseline = queuedExpected ?? draftExpected ?? metadata.expected;
    if (baseline.revisionId !== metadata.expected.revisionId || draftExpected && draftExpected.revisionId !== metadata.expected.revisionId) throw Error(errorLabels.E_REVIEW_STALE);
    const notes = draftText.value.trim() ? [...queuedNotes, readDraft()] : queuedNotes;
    const replaced = metadata.requests.find((request) => request.id === editingRequestId && !request.readOnly && onCurrentVersion(request) && unresolved.includes(request.status));
    const input = { action: "request", baseline, notes, ...replaced ? { replacesRequestId: replaced.id } : {} };
    const fingerprint = JSON.stringify({
      ...input,
      notes: notes.map(({ noteId, ...rest }) => {
        void noteId;
        return rest;
      })
    });
    if (new Blob([JSON.stringify(input)]).size > 1048400) throw Error("These notes are too large together. Remove one and retry.");
    if (pendingRequest?.fingerprint !== fingerprint) pendingRequest = { fingerprint, input, id: crypto.randomUUID() };
    $("review-submit").disabled = true;
    $("review-submit").textContent = "Saving\u2026";
    try {
      await api("/review", { ...pendingRequest.input, requestId: pendingRequest.id });
    } finally {
      $("review-submit").textContent = "Send \u2191";
      drawQueued();
    }
    pendingRequest = void 0;
    draftText.value = "";
    resizeDraft();
    draftExpected = void 0;
    queuedNotes = [];
    queuedExpected = void 0;
    editingRequestId = void 0;
    attachedRefFrame = null;
    renderRefStrip();
    toggleAttachment(false);
    await updateMetadata(true);
    feedbackStatus.textContent = "Review request saved. Copy its handoff for your connected AI client.";
  });
  const matrixPanel = createMatrixPanel({
    $,
    api,
    handle,
    errorLabels,
    getMetadata: () => metadata,
    getExportTargets: () => exportTargets,
    getSelectedTarget: selectedExportTarget,
    getAutoFit: () => $("review-auto-fit").checked,
    selectVariant
  });
  const { renderChoices: renderMatrixChoices } = matrixPanel;
  $("review-export-matrix").onclick = handle(() => {
    if (candidateId) throw Error("Choose Use this version or Discard before exporting a variant matrix.");
    if (!metadata.variants.variants.length) throw Error("Create a variant before exporting a matrix.");
    renderMatrixChoices();
    $("review-matrix-dialog").showModal();
  });
  $("review-matrix-close").onclick = () => $("review-matrix-dialog").close();
  $("review-matrix-dialog").addEventListener("click", (event) => {
    if (event.target === $("review-matrix-dialog")) $("review-matrix-dialog").close();
  });
  $("review-matrix-form").onsubmit = handle(async () => {
    const variants = [...$("review-matrix-variants").querySelectorAll("input:checked")].map((input) => input.value);
    const targets = [...$("review-matrix-targets").querySelectorAll("input:checked")].map((input) => input.value);
    if (!variants.length || !targets.length) return;
    const submit = $("review-matrix-start");
    submit.disabled = true;
    $("review-matrix-error").textContent = "";
    try {
      await matrixPanel.start({
        variants,
        targets,
        revision: metadata.expected.revisionId,
        fitTargetBudget: $("review-auto-fit").checked,
        onStarted: () => $("review-matrix-dialog").close()
      });
    } catch (error) {
      $("review-matrix-error").textContent = errorLabels[error.message] ?? error.message;
    } finally {
      submit.disabled = false;
    }
  });
  async function syncOptionalStoreUrl() {
    const entered = $("review-store-url").value.trim();
    const variant = activeVariant();
    const currentUrl = variant?.storeUrl ?? metadata.storeUrl ?? "";
    if (entered === currentUrl || !entered && selectedExportTarget().requiresStoreUrl) return;
    if (variant) {
      const nextVariant = globalThis.structuredClone(variant);
      if (entered) nextVariant.storeUrl = entered;
      else delete nextVariant.storeUrl;
      await api("/variants", {
        action: "upsert",
        variant: nextVariant,
        expectedVariantRevision: metadata.variants?.revision
      });
    } else if (isHosted) {
      await api("/quick-edit", { expected: metadata.expected, edits: [{ kind: "storeUrl", url: entered }] });
    } else {
      const envelope = { format: "tora-transaction-1", expected: metadata.expected, operations: [{ kind: "setStore", url: entered }] };
      const preview = await api("/transactions/preview", envelope);
      await api("/transactions", { ...envelope, previewDigest: preview.previewDigest });
    }
    metadata = await api("/review");
    if (candidateId) await closeCandidate();
  }
  $("review-store").onsubmit = handle(async () => {
    const entered = $("review-store-url").value.trim();
    if (!entered) return;
    await syncOptionalStoreUrl();
    feedbackStatus.textContent = "Store destination saved.";
    await updateMetadata(false);
  });
  $("review-import-btn").onclick = () => $("review-import-picker").click();
  $("review-import-picker").onchange = handle(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 64 * 1024 * 1024) throw Error("E_BUNDLE_SIZE");
    feedbackStatus.textContent = `Importing ${file.name}\u2026`;
    const bundleText = await file.text();
    const imported = await reviewRequest("/api/projects/import", { bundleText, copy: true });
    window.location.href = imported.editorUrl ?? "?project=" + encodeURIComponent(imported.projectId);
  });
  $("review-qa-run").onclick = handle(() => qaPanel.run());
  $("review-undo").onclick = handle(async () => {
    await api("/history", { expected: metadata.expected, action: "undo" });
    metadata = await api("/review");
    if (candidateId) await closeCandidate();
    await updateMetadata(false);
  });
  $("review-redo").onclick = handle(async () => {
    await api("/history", { expected: metadata.expected, action: "redo" });
    metadata = await api("/review");
    if (candidateId) await closeCandidate();
    await updateMetadata(false);
  });
  document.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const tag = document.activeElement?.tagName;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
    if (event.key.toLowerCase() === "z" && !event.shiftKey && metadata.canUndo && !busy) {
      event.preventDefault();
      $("review-undo").click();
    } else if ((event.key.toLowerCase() === "z" && event.shiftKey || event.key.toLowerCase() === "y") && metadata.canRedo && !busy) {
      event.preventDefault();
      $("review-redo").click();
    }
  });
  $("review-export").onclick = handle(async () => {
    if (candidateId) throw Error("Choose Use this version or Discard before exporting.");
    const target = selectedExportTarget();
    const variant = activeVariant();
    await syncOptionalStoreUrl();
    const storeUrl = variant?.storeUrl ?? metadata.storeUrl;
    if (target.requiresStoreUrl && (!storeUrl || /id=com\.(?:example|yourcompany|yourapp|demo|test)\./i.test(storeUrl))) {
      $("review-store-url").focus();
      throw Error(storeUrl ? "E_ARTIFACT_PLACEHOLDER" : "E_NATIVE_STORE");
    }
    const { revisionId, contentHash } = metadata.expected;
    const artifact = await api("/export", {
      revisionId,
      target: target.id,
      fitTargetBudget: $("review-auto-fit").checked,
      ...variant ? { variantId: variant.id } : {}
    });
    if (!metadata.accepted) await api("/accept", { revisionId, contentHash });
    const variantSuffix = variant ? "-" + variant.id : "";
    if (artifact.archiveBase64) {
      const bytes = Uint8Array.from(atob(artifact.archiveBase64), (character) => character.charCodeAt(0));
      download(artifact.archiveFilename ?? projectId + variantSuffix + "-" + target.filenameSuffix + ".zip", bytes, "application/zip");
    } else download(target.id === "standalone-browser-draft" ? projectId + variantSuffix + "-draft.html" : "index.html", artifact.html, "text/html");
    const draftHint = storeUrl === "https://play.google.com/store/apps/details?id=com.playablelab.draft" ? " Replace the draft Store URL before uploading to a live campaign." : "";
    feedbackStatus.textContent = `Approved ${variant?.label ?? "Base"} revision downloaded for ${target.label}. Static and mock-host checks passed; official preview and device verification are still required.${draftHint}`;
    await updateMetadata();
    await refreshBudget(true);
  });
  $("review-export-draft").onclick = handle(async () => {
    if (candidateId) throw Error("Choose Use this version or Discard before exporting.");
    await syncOptionalStoreUrl();
    const { revisionId } = metadata.expected;
    const variant = activeVariant();
    const { html } = await api("/export", {
      revisionId,
      target: "standalone-browser-draft",
      fitTargetBudget: $("review-auto-fit").checked,
      ...variant ? { variantId: variant.id } : {}
    });
    download(projectId + (variant ? "-" + variant.id : "") + "-draft.html", html, "text/html");
    feedbackStatus.textContent = `Standalone ${variant?.label ?? "Base"} browser draft downloaded.`;
    await refreshBudget(true);
  });
  $("review-bundle").onclick = handle(async () => {
    const bundle = await api("/review?bundle=1");
    download(projectId + ".tora.json", bundle.text ?? JSON.stringify(bundle), "application/json");
    feedbackStatus.textContent = "Editable project downloaded.";
  });
  const refresh = handle(() => updateMetadata(true, false), false);
  try {
    await loadRuntime();
    await mountCurrent();
    await updateMetadata(false, true);
    for (const name of ["review-before-toggle", "review-before-restart", "review-after-toggle", "review-after-restart", "review-orientation", "review-device", "review-export", "review-export-draft", "review-bundle"]) $(name).disabled = false;
    for (const button of $("review-moments").children) button.disabled = false;
    if (isHosted) {
      $("tora-sandbox-banner").hidden = false;
      $("review-qa-menu").hidden = true;
      $("review-export-matrix").hidden = true;
      winSoundPanel.hidden = true;
      setSideTab("quick");
    } else if (new URLSearchParams(window.location.search).get("tab") === "quick-edit") {
      setSideTab("quick");
    }
    const projectUpdates = connectProjectUpdates({
      projectId,
      hosted: isHosted,
      refresh: () => refresh(),
      onCandidate: id => { if (id && id !== candidateId) candidateBanner.show(id); },
      onCandidateCleared: () => candidateBanner.hide(),
    });
    window.addEventListener("pagehide", () => projectUpdates.close(), { once: true });
  } catch (error) {
    showError(error);
  }
}
export {
  budgetPresentation,
  bytesToBase64,
  copyInstruction,
  errorLabels,
  extractVideoKeyframes,
  formatBytes,
  openReview,
  populateDemosMenu,
  prepareAudioFile,
  prepareImageFile,
  reviewElement,
  reviewRequest,
  reviewShell,
  variantTextDeltas,
  wireAutoGrowTextarea,
  wirePopoverMenu
};
