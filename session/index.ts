// Signing out and ended sessions (DESIGN-CONVENTIONS §4). proxy.ts and route
// handlers import the pure half from "@sequel/foundation/session/policy"
// (no React); layouts and headers import the components from here.
export * from "./policy";
export { announceSignOut, onSessionMessage, isSigningOutHere, SIGN_OUT_LEAVE_MS } from "./channel";
export type { SessionMessage } from "./channel";
export { SignOutForm } from "./SignOutForm";
export { SessionWatch, authjsSessionCheck } from "./SessionWatch";
export type { SessionCheck } from "./SessionWatch";
export { SignedInNotice, MicrosoftSignOutOffer } from "./SignedInNotice";
export { ForgetSignedInState } from "./ForgetSignedInState";
// The idle-timeout warning's pure half (owner ruling 2026-10-21, "add the warning").
export { DEFAULT_WARN_BEFORE_SECONDS, LAST_ACTIVE_KEY, SIGNED_OUT_SCREEN_TEXT, SIGNED_OUT_UNSAVED_TEXT, expiryWarningText, formatCountdown } from "./expiry";
// For a browser call that looks only at a refused answer's status (v0.58.0).
export { REFUSAL_BODY_WAIT_MS, settleRefusal } from "./refused-call";
// Sign Out waits for a save under way (v0.58.3). SessionWatch counts the page's
// own writes; these are for a save that does not go through fetch, and for a
// page that holds an edit it has not sent yet.
export { SIGN_OUT_SAVE_WAIT_MS, SAVE_LAPSE_MS, trackSave, savesInFlight, onBeforeSignOut, waitForSaves, trackSameOriginWrites } from "./saves";
export type { SaveWaitResult } from "./saves";
