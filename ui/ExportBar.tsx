"use client";

import { buttonClasses } from "./Button";
import { NAV_PROGRESS_OFF } from "./nav-progress-off";

// Export controls for read-only views: print/save-as-PDF (the shared
// @media print stylesheet in brand/theme.css hides the chrome) and an optional
// .xlsx download. Tagged data-no-print so it never appears in printed output.
// No `download` attribute on the link (v0.60.3): a refused export would save the
// sign-in page as if it were the file. So the hub's route must answer with
// Content-Disposition: attachment, or the browser may leave the page.

export function ExportBar({ xlsxHref, xlsxLabel }: { xlsxHref?: string; xlsxLabel?: string }) {
  return (
    <div data-no-print className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={() => window.print()}
        className={buttonClasses({ variant: "outline", size: "sm" })}
      >
        <span aria-hidden>🖨</span> Print / Save as PDF
      </button>
      {xlsxHref && (
        <a
          href={xlsxHref}
          {...NAV_PROGRESS_OFF}
          className={buttonClasses({ variant: "outline", size: "sm" })}
        >
          <span aria-hidden>⬇</span> {xlsxLabel ?? "Download .xlsx"}
        </a>
      )}
    </div>
  );
}
