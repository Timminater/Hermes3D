export const SPEECH_CONSENT_SCOPES = ["replies", "booth", "cloud"] as const;
export type SpeechConsentScope = (typeof SPEECH_CONSENT_SCOPES)[number];
export type SpeechPlaybackKind = "replies" | "booth" | "preview";
export type AcceptedSpeechRevisions = Partial<Record<SpeechConsentScope, string>>;

const INITIAL_REVISION = "initial";
const UNAVAILABLE = "unavailable";
const LOCAL_CHANGE = "hermes3d:voice-consent-change";
const volatileRevisions = new Map<string, string>();

// Keep revocations even after a later explicit opt-in. A tab accepts a new
// revision only on its initial load or after its own successful opt-in.
export const createSpeechConsentStore = (gatewayKey: string) => {
  const prefix = `hermes3d:voice-consent:${gatewayKey}:`;
  const revocationKey = (scope: SpeechConsentScope) => `${prefix}${scope}:revoked`;
  const approvalKey = (scope: SpeechConsentScope) => `${prefix}${scope}:approved`;

  const read = (key: string) => {
    try {
      return window.localStorage.getItem(key) ?? INITIAL_REVISION;
    } catch {
      return UNAVAILABLE;
    }
  };
  const currentRevision = (scope: SpeechConsentScope) => {
    const key = revocationKey(scope);
    return volatileRevisions.get(key) ?? read(key);
  };
  const acceptedOnLoad = (): AcceptedSpeechRevisions => {
    const accepted: AcceptedSpeechRevisions = {};
    for (const scope of SPEECH_CONSENT_SCOPES) {
      const revision = currentRevision(scope);
      if (revision !== UNAVAILABLE && revision === read(approvalKey(scope))) {
        accepted[scope] = revision;
      }
    }
    return accepted;
  };
  const revoke = (scope: SpeechConsentScope) => {
    const key = revocationKey(scope);
    const revision = window.crypto.randomUUID?.() ?? Array.from(window.crypto.getRandomValues(new Uint32Array(4))).join("-");
    let persisted = true;
    try {
      window.localStorage.setItem(key, revision);
      volatileRevisions.delete(key);
    } catch {
      volatileRevisions.set(key, revision);
      persisted = false;
    }
    window.dispatchEvent(new CustomEvent(LOCAL_CHANGE, { detail: key }));
    return persisted;
  };
  const approve = (scope: SpeechConsentScope, revision: string) => {
    if (revision === UNAVAILABLE || currentRevision(scope) !== revision) return false;
    try {
      window.localStorage.setItem(approvalKey(scope), revision);
      return true;
    } catch {
      return false;
    }
  };
  const permits = (accepted: AcceptedSpeechRevisions, scope: SpeechConsentScope) =>
    accepted[scope] !== undefined && accepted[scope] === currentRevision(scope);

  const getSnapshot = () => SPEECH_CONSENT_SCOPES.map(currentRevision).join("|");
  const subscribe = (notify: () => void) => {
    const keys = new Set(SPEECH_CONSENT_SCOPES.map(revocationKey));
    const onStorage = (event: StorageEvent) => {
      if (!event.key || keys.has(event.key)) notify();
    };
    const onLocalChange = (event: Event) => {
      if (keys.has((event as CustomEvent<string>).detail)) notify();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(LOCAL_CHANGE, onLocalChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(LOCAL_CHANGE, onLocalChange);
    };
  };

  return { acceptedOnLoad, approve, currentRevision, getSnapshot, permits, revoke, subscribe };
};
