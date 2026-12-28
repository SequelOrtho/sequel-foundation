// Shared Sequel UI primitives. Import from "@sequel/foundation/ui" rather than
// the individual files so adoption sites have one stable path.
export { Button, buttonClasses, BUTTON_DISABLED_CLASS, BUTTON_BUSY_CLASS } from "./Button";
export type { ButtonProps, ButtonVariant, ButtonSize } from "./Button";
export { Callout } from "./Callout";
export type { CalloutTone } from "./Callout";
// How long <Callout announce> waits before it puts the words in again (v0.58.7): a test of a hub's result message advances its timers by it.
export { CALLOUT_ANNOUNCE_DELAY_MS } from "./CalloutAnnounce";
// Required-field convention (DESIGN-CONVENTIONS §3): Field + RequiredMark +
// RequiredLegend + FieldError, and checkRequired for the save-time check.
export { Field, RequiredMark, RequiredLegend, FieldError, fieldErrorId, fieldHintId, REQUIRED_LEGEND_TEXT, ALL_REQUIRED_LEGEND_TEXT } from "./Field";
export { checkRequired, requiredMessage, requiredSummary, EMAIL_EXAMPLE } from "./required-fields";
export type { RequiredRule, RequiredCheck } from "./required-fields";
export { CheckCircle, ApprovedBadge } from "./StatusBadges";
export { SaveStateIndicator } from "./SaveState";
export { useSaveRunner, useFormDirty, useDraftSave, SectionSaveBar } from "./SectionSave";
export type { SaveRunner, DraftSave } from "./SectionSave";
// The Save row follows you while there is something to save (DESIGN-CONVENTIONS
// §3, v0.50.0): the form's own commit row, sticky to the bottom of the window
// while active. `SectionSaveBar float` uses it; the rules are pure.
export { FloatingSaveBar, FLOATING_SAVE_GROUND_CLASS } from "./FloatingSaveBar";
export {
  floatingSaveActive,
  floatingSaveRoom,
  floatingSaveClearance,
  floatingSaveBarClasses,
  verticalPaddingSides,
  isStuckAtBottom,
  isTextEntry,
  overflowTrapsSticky,
  FLOATING_SAVE_MIN_VIEWPORT_PX,
  FLOATING_SAVE_MAX_SHARE,
  FLOATING_SAVE_CLEARANCE_PX,
  FLOATING_SAVE_HEIGHT_VAR,
} from "./floating-save";
// Tab-close guard for any surface holding unsaved draft state. useDraftSave
// wires it automatically; call it directly for hand-rolled dirty state.
// allowNextUnload (v0.58.7) is for a hub's own session-ended screen only: its
// comment in unsaved-guard.ts says when to call it.
export { useUnsavedGuard, hasUnsavedChanges, losesUnsavedChanges, allowNextUnload } from "./unsaved-guard";
// The in-app half of that guard: a link inside the app, or the browser's Back
// button, asks before unsaved edits are left (DESIGN-CONVENTIONS §3).
export { UnsavedLeaveGuard, inAppLeaveHref, samePageFragment } from "./UnsavedLeaveGuard";
export type { UnsavedLeaveGuardHandle } from "./UnsavedLeaveGuard";
// Glyph-only control with a real hit area, a focus ring, and a required label.
export { IconButton, iconButtonClasses } from "./IconButton";
export type { IconButtonTone } from "./IconButton";
// Brand palette for chart/SVG code, which cannot take a Tailwind class and so
// cannot follow data-theme / data-entity on its own.
export { useBrandColors, useEntityKey, useSeriesColors, useThemeName } from "./brand-colors";
export { formSnapshot, isListEvent, serverSnapshot, snapshotEqual, snapshotChangedKeys, shallowDirty } from "./form-dirty";
export type { FormSnapshot } from "./form-dirty";
export { Toast } from "./Toast";
export type { ToastTone } from "./Toast";
export { ToastViewport } from "./toast/ToastViewport";
export {
  pushToast,
  dismissToast,
  toastSaved,
  toastError,
  toastUndo,
  UNDO_TOAST_TTL,
  clearAllToasts,
  getToasts,
  useToasts,
} from "./toast/store";
export type { ToastItem, ToastAction, ToastLinkAction, ToastCallbackAction } from "./toast/store";
// Undo for deletes (DESIGN-CONVENTIONS §3): the Undo toast + the inline strip
// that keeps it on screen for the 30-minute window.
export { offerUndo, undoDelete, dismissUndo, clearUndoOffer, useUndoOffer, UndoStrip, postUndo, UNDO_RESTORE_PATH } from "./UndoDelete";
// What a person reads when an Undo's request got no answer (for hubs' tests).
export { undoNotConfirmedRetry, undoNotConfirmedRefused, undoNotConfirmedFact } from "./UndoDelete";
export type { UndoOffer, UndoOfferOptions } from "./UndoDelete";
export { useShowMore, ShowMoreControls, ShowMoreTbody, ShowMoreList } from "./ShowMore";
export { NavProgress } from "./NavProgress";
export {
  startNavProgress,
  endNavProgress,
  resetNavProgress,
  getNavProgress,
  useNavProgress,
  clickStartsNavigation,
  transitionStartsNavigation,
  onRouterTransitionStart,
} from "./nav-progress";
export type { NavProgressPhase, NavProgressSnapshot, NavClickInfo, RouterTransitionInfo } from "./nav-progress";
// The mark for a plain <a> whose answer is sent as an attachment: the bar starts nothing for it.
export { NAV_PROGRESS_ATTR, NAV_PROGRESS_OFF } from "./nav-progress-off";
export { LinkPendingHint } from "./LinkPendingHint";
// Header brand link (logo + title → Home) with the standard departure toast.
export { HomeLink, toastHomeNav, HOME_TOAST_MESSAGE } from "./HomeLink";
export { BackToTop } from "./BackToTop";
export { nextBackToTopState } from "./back-to-top-state";
export type { BackToTopState } from "./back-to-top-state";
// Frozen table headers (DESIGN-CONVENTIONS §3 "Table headers follow the
// page"): mounted once in the root layout; the styling is in brand/theme.css.
export { FrozenTableHeaders } from "./FrozenTableHeaders";
export { FROZEN_KEEP_PX, frozenOffset, focusClearance } from "./frozen-header";
// No table scrolls sideways (DESIGN-CONVENTIONS §3, v0.51.0): a record table
// stacks into labelled cards under its box's stack width (TableBox +
// StackCell, server-safe), and a true grid shows a window of its column axis
// with Previous / Next (ColumnWindowBox + useColumnWindow +
// ColumnWindowControls). The rules are in brand/theme.css.
// Since v0.52.0 a stacking table can opt in to two more things: its cards'
// cells three across on a wide box (`stackAttrs(61, { cardColumns: true })`,
// `<StackCell span>`), and printing as a table (`<TableBox print="table">`).
export { TableBox, StackCell, ColumnWindowBox, stackSize, stackAttrs } from "./TableBox";
export type { StackAttrs } from "./TableBox";
export { useColumnWindow, ColumnWindowControls } from "./ColumnWindow";
export type { ColumnWindow } from "./ColumnWindow";
export {
  STACK_SIZES,
  CARD_COLUMNS,
  COLUMN_PRESETS,
  columnTally,
  clampStart,
  effectiveStart,
  stepStart,
  columnWindowAttrs,
  columnWindowStatus,
  columnCeilingNote,
  readVisibleColumns,
} from "./column-window";
export type { StackSize, ColumnPreset, ColumnBoxAttrs, ColumnCellAttrs } from "./column-window";
export { Breadcrumbs } from "./Breadcrumbs";
// Tile iconography (DESIGN-CONVENTIONS §5): the shared line-glyph set every
// hub tile carries beside its title, and the area tile + grid for hub pages.
export { TileIcon, TILE_ICON_NAMES, TILE_ICON_CLASS, TILE_ICON_MUTED_CLASS, isTileIconName } from "./TileIcon";
export type { TileIconName } from "./TileIcon";
export { AreaTile, AreaTileGrid, areaTileClasses, AREA_TILE_GRID_CLASS } from "./AreaTile";
export type { Crumb } from "./Breadcrumbs";
// URL-backed tabs (DESIGN-CONVENTIONS §5): the page resolves ?tab= through
// pickTab (a plain module, safe to import from a server page) and renders the
// Tabs bar; tabHref/tabClasses serve bespoke links that must match it.
export { Tabs } from "./Tabs";
export { pickTab, tabHref, tabClasses, TAB_COUNT_CLASS } from "./tabs";
export type { TabDef } from "./tabs";
export { ExportBar } from "./ExportBar";
// Page structure and patterns from the UX audit (2026-10-21): skip link + title
// template (DESIGN-CONVENTIONS §5), modal Dialog on native <dialog>, the
// arm-then-confirm focus helper, the RYG stoplight with glyph + word, and
// readable chart chrome.
export { SkipLink, MAIN_CONTENT_ID, SKIP_LINK_TEXT, titleTemplate } from "./SkipLink";
// The bell's unread count in the tab title and on the tab's icon (v0.31.0).
export { UnreadBadge, setUnreadCount, clearUnreadBadge, ICON_BADGE_FILL } from "./UnreadBadge";
export { badgeTitle, stripBadge, stripShownBadge, sameTitleIgnoringBadge, badgeText, iconBadgeGeometry, TITLE_BADGE_MAX, ICON_BADGE_MAX } from "./tab-badge";
export { Dialog } from "./Dialog";
export { useConfirmStep } from "./useConfirmStep";
export { RygStatus, RYG_LABEL } from "./RygStatus";
export type { RygLevel } from "./RygStatus";
// Status tones (DESIGN-CONVENTIONS §2 "A status reads in its colour", v0.44.0):
// success green, failure red, warning amber, on the words and on the label's
// own box border. Pure; also at `@sequel/foundation/status-tone`.
export { STATUS_TONES, statusToneClass, statusToneBorderClass, tonedClass, statusToneProblems, statusToneHex, isTextColourClass, isBorderColourClass } from "./status-tone";
export type { StatusTone } from "./status-tone";
// The first name out of a display name, for a greeting (v0.44.0), and the
// words after "Good Morning, " (`greetingNameOf`, v0.46.0: the first name, or
// "Dr. <Surname>" for a physician credential written first; v0.46.4: the
// record's title and surname for "Avery, Dr. MD"); pure, also at
// `@sequel/foundation/first-name`.
export { firstNameOf, greetingNameOf } from "./first-name";
// The landing page (DESIGN-CONVENTIONS §5 "A landing page greets and shows
// the doors", v0.45.0): a branded band and one large card per destination.
// The rules are pure and also at `@sequel/foundation/landing` for a loader.
export { Landing, LandingBand, LandingCardGrid, LandingCard, LANDING_BAND_GROUND_CLASS, LANDING_BAND_INK_CLASS, LANDING_STAT_MAX, LANDING_MARK_MAX, LANDING_WAITING_UNKNOWN_BADGE_CLASS } from "./LandingPage";
export type { LandingCardProps, LandingStat, LandingWaiting, LandingMark, LandingMarkGlyph } from "./LandingPage";
export { DEFAULT_LANDING_TIME_ZONE, LANDING_SHORTCUT_MAX, hourIn, dayPart, greetingFor, dateInWords, landingWeek, landingShortcuts, isLandingCount, waitingWords } from "./landing";
export type { DayPart, LandingIsoDate, LandingWeek, LandingShortcut } from "./landing";
export { useChartTheme } from "./chart-theme-hook";
export { chartTheme } from "../brand/chart-theme";
export type { ChartTheme } from "../brand/chart-theme";
// Dropdowns (DESIGN-CONVENTIONS §3): AdaptiveSelect renders a native <select>
// up to 12 options and the fuzzy SearchCombobox beyond that; use it for every
// select whose list can grow. comboScore/rankComboOptions expose the matcher.
// Text inputs (DESIGN-CONVENTIONS §3): INPUT_CLASS is the pickers' own box
// (white ground in light mode), so hand-rolled <input>/<textarea> match them.
export { INPUT_CLASS, inputClasses } from "./input-class";
// File pickers (DESIGN-CONVENTIONS §3): the native <input type="file"> with its
// button styled as the outline Button, so it reads as a control.
export { FILE_INPUT_CLASS, fileInputClasses } from "./file-input-class";
export { AdaptiveSelect } from "./AdaptiveSelect";
export type { AdaptiveSelectProps } from "./AdaptiveSelect";
export { SearchCombobox } from "./SearchCombobox";
export {
  comboMatches,
  comboScore,
  rankComboOptions,
  isSearchableSize,
  SEARCHABLE_SELECT_THRESHOLD,
  type ComboOption,
} from "./combo-match";
// List filters that take several values (DESIGN-CONVENTIONS §3): OR within a
// filter, AND across filters, nothing picked = off.
export { MultiSelectFilter } from "./MultiSelectFilter";
export type { MultiSelectOption } from "./MultiSelectFilter";
export { passesMulti, toggleMulti, multiSummary } from "./multi-select";
// List filters are remembered (DESIGN-CONVENTIONS §3): useState for a list's
// filters, search, sort and grouping, kept for this tab so opening an item and
// coming back shows the list as it was left; Sign Out clears them all.
export { useRememberedState } from "./useRememberedState";
export {
  clearRememberedViews,
  readLike,
  parseRemembered,
  REMEMBERED_VIEW_PREFIX,
} from "./remembered-view";
export { useScrollToEdit } from "./useScrollToEdit";
// Popovers stay on screen (DESIGN-CONVENTIONS §3): put useFitInViewport's ref
// on any dropdown / menu / popover panel; the pure geometry is exported too.
export { useFitInViewport } from "./useFitInViewport";
export { horizontalNudge, availableHeightBelow, VIEWPORT_GUTTER } from "./viewport-fit";
export { NoAccessNotice, NotFoundNotice, PageErrorNotice } from "./AccessNotices";
export {
  DEFAULT_ADMIN_LABEL,
  NO_ACCESS_HEADING,
  NOT_FOUND_HEADING,
  PAGE_ERROR_HEADING,
  noAccessMessage,
  notFoundMessage,
  pageErrorMessage,
} from "./access-copy";
export type { AccessCopyOptions } from "./access-copy";
