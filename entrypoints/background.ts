// Background service worker: toolbar icon click adds the header rule and injects the content UI.
import type { Browser } from 'wxt/browser';
import { setMicGranted } from '@/lib/storage';
import { RECORDING_PORT } from '@/lib/messages';
import type {
  MicResponse,
  OffscreenMessage,
  OffscreenStartResponse,
  OffscreenStopResponse,
  RecordResponse,
  RuntimeMessage,
} from '@/lib/messages';

// One session rule per tab; the tab id doubles as the rule id.
async function addFrameRule(tabId: number, host: string) {
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [tabId],
    addRules: [
      {
        id: tabId,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
          ],
        },
        condition: {
          tabIds: [tabId],
          resourceTypes: ['sub_frame'],
          requestDomains: [host],
          initiatorDomains: [host],
        },
      },
    ],
  });
}

async function removeFrameRule(tabId: number) {
  await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] });
}

/** Adds the header rule and injects the content script. Needs activeTab (URL must be readable). */
async function activate(tab: Browser.tabs.Tab): Promise<boolean> {
  if (tab.id === undefined || !tab.url) return false;
  let host: string;
  try {
    const url = new URL(tab.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    host = url.hostname;
  } catch {
    return false;
  }
  try {
    await addFrameRule(tab.id, host);
    await browser.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['/content-scripts/content.js'],
    });
    return true;
  } catch {
    return false;
  }
}

// ---- Screen recording: tabCapture stream id -> offscreen recorder -> review page ----
const OFFSCREEN_URL = 'offscreen.html';
/**
 * The tab being recorded. Chrome stops an idle service worker after about 30 seconds and its
 * variables are lost, so this lives in session storage. The recorder page itself (the offscreen
 * document) is the real sign that a recording is running.
 */
const RECORDING_TAB_KEY = 'recordingTabId';

async function getRecordingTab(): Promise<number | undefined> {
  const value = (await browser.storage.session.get(RECORDING_TAB_KEY))[RECORDING_TAB_KEY];
  return typeof value === 'number' ? value : undefined;
}

async function setRecordingTab(tabId: number | undefined) {
  if (tabId === undefined) await browser.storage.session.remove(RECORDING_TAB_KEY);
  else await browser.storage.session.set({ [RECORDING_TAB_KEY]: tabId });
}

async function hasOffscreenDocument(): Promise<boolean> {
  const contexts = await browser.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [browser.runtime.getURL(`/${OFFSCREEN_URL}`)],
  });
  return contexts.length > 0;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await browser.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA'],
    justification: 'Record the tab video with MediaRecorder.',
  });
}

async function closeOffscreenDocument() {
  if (await hasOffscreenDocument()) await browser.offscreen.closeDocument();
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- Microphone permission: asked once, in a small window, because the hidden recorder page
// cannot show Chrome's prompt itself ----
const MIC_BLOCKED =
  'Microphone access was blocked. Allow it for Device Lab in Chrome’s site settings, then try again.';
let pendingMic: { windowId: number | undefined; resolve: (r: MicResponse) => void } | null = null;

function requestMic(): Promise<MicResponse> {
  if (pendingMic)
    return Promise.resolve({ ok: false, error: 'A permission window is already open.' });
  return new Promise<MicResponse>((resolve) => {
    const entry = { windowId: undefined as number | undefined, resolve };
    pendingMic = entry;
    browser.windows
      .create({
        url: browser.runtime.getURL('/media-permission.html'),
        type: 'popup',
        width: 440,
        height: 260,
      })
      .then((win) => {
        entry.windowId = win?.id;
      })
      .catch((e: unknown) => finishMic({ ok: false, error: errorText(e) }));
  });
}

function finishMic(result: MicResponse) {
  const pending = pendingMic;
  if (!pending) return;
  pendingMic = null;
  void setMicGranted(result.ok);
  if (pending.windowId !== undefined) void browser.windows.remove(pending.windowId).catch(() => {});
  pending.resolve(result);
}

async function startRecording(
  tabId: number,
  options: Extract<RuntimeMessage, { type: 'record-start' }>['options'],
): Promise<RecordResponse> {
  if (await hasOffscreenDocument()) {
    return { ok: false, error: 'A recording is already running. Stop it first.' };
  }
  try {
    // Needs the tab's activeTab grant, given by the toolbar click.
    const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
    await ensureOffscreenDocument();
    const response = (await browser.runtime.sendMessage({
      target: 'offscreen',
      type: 'offscreen-start',
      streamId,
      options,
    } satisfies OffscreenMessage)) as OffscreenStartResponse | undefined;
    if (!response?.ok) {
      await closeOffscreenDocument();
      if (response?.error === 'MIC_DENIED') {
        await setMicGranted(false); // ask again next time
        return { ok: false, error: MIC_BLOCKED };
      }
      return { ok: false, error: response?.error ?? 'The recorder did not answer.' };
    }
    await setRecordingTab(tabId);
    return { ok: true };
  } catch (e) {
    await closeOffscreenDocument().catch(() => {});
    const text = errorText(e);
    return {
      ok: false,
      error: /activeTab|permission|invoked/i.test(text)
        ? 'Chrome no longer allows recording this tab. Click the Device Lab icon again, then retry.'
        : `Could not start recording: ${text}`,
    };
  }
}

/** A stop already on its way; a second Stop waits for it instead of stopping twice. */
let stopping: Promise<RecordResponse> | null = null;

function stopRecording(): Promise<RecordResponse> {
  stopping ??= stopOnce().finally(() => {
    stopping = null;
  });
  return stopping;
}

async function stopOnce(): Promise<RecordResponse> {
  await setRecordingTab(undefined);
  // Ask the recorder page directly: it is still running even if this worker was restarted.
  if (!(await hasOffscreenDocument())) return { ok: false, error: 'No recording is running.' };
  try {
    const response = (await browser.runtime.sendMessage({
      target: 'offscreen',
      type: 'offscreen-stop',
    } satisfies OffscreenMessage)) as OffscreenStopResponse | undefined;
    if (!response?.ok)
      return { ok: false, error: response?.error ?? 'The recorder did not answer.' };
    await browser.tabs.create({
      url: `${browser.runtime.getURL('/recording.html')}?id=${response.id}`,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  } finally {
    await closeOffscreenDocument().catch(() => {});
  }
}

/** Pauses or resumes the recorder page. */
async function setPaused(paused: boolean): Promise<RecordResponse> {
  if (!(await hasOffscreenDocument())) return { ok: false, error: 'No recording is running.' };
  try {
    const response = (await browser.runtime.sendMessage({
      target: 'offscreen',
      type: paused ? 'offscreen-pause' : 'offscreen-resume',
    } satisfies OffscreenMessage)) as RecordResponse | undefined;
    return response ?? { ok: false, error: 'The recorder did not answer.' };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

export default defineBackground(() => {
  browser.action.onClicked.addListener((tab) => {
    void activate(tab);
  });

  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
    if (message.type === 'close' && sender.tab?.id !== undefined) {
      void removeFrameRule(sender.tab.id);
      return;
    }
    if (message.type === 'record-start' && sender.tab?.id !== undefined) {
      startRecording(sender.tab.id, message.options).then(sendResponse);
      return true;
    }
    if (message.type === 'record-stop') {
      stopRecording().then(sendResponse);
      return true;
    }
    if (message.type === 'record-pause' || message.type === 'record-resume') {
      setPaused(message.type === 'record-pause').then(sendResponse);
      return true;
    }
    if (message.type === 'request-mic') {
      requestMic().then(sendResponse);
      return true;
    }
    if (message.type === 'keepalive') return; // only keeps this worker awake
    if (message.type === 'mic-result') {
      finishMic(message.ok ? { ok: true } : { ok: false, error: message.error ?? MIC_BLOCKED });
      return;
    }
    if (message.type === 'capture') {
      // Needs the tab's activeTab grant (given by the toolbar click); captures what is on screen.
      const windowId = sender.tab?.windowId ?? browser.windows.WINDOW_ID_CURRENT;
      browser.tabs
        .captureVisibleTab(windowId, { format: 'png' })
        .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
        .catch((e: unknown) =>
          sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }),
        );
      return true; // the answer comes asynchronously
    }
  });

  // Closing the permission window without choosing counts as "no".
  browser.windows.onRemoved.addListener((windowId) => {
    if (pendingMic && pendingMic.windowId === windowId) {
      pendingMic.windowId = undefined;
      finishMic({ ok: false, error: 'Microphone permission was not given.' });
    }
  });

  // The in-page script holds this connection open while it records. If the page reloads or
  // navigates away, the connection closes and its Stop button is gone: stop here, keep the video.
  // (A normal Stop clears the recording tab first, so the later disconnect does nothing.)
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== RECORDING_PORT) return;
    const tabId = port.sender?.tab?.id;
    port.onDisconnect.addListener(() => {
      void getRecordingTab().then((recording) => {
        if (tabId !== undefined && tabId === recording) void stopRecording();
      });
    });
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void removeFrameRule(tabId);
    // The tab went away mid-recording: keep what was recorded and show it.
    void getRecordingTab().then((recording) => {
      if (tabId === recording) void stopRecording();
    });
  });
});
