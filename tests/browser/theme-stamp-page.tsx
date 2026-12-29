// The page scripts/theme-stamp-browser-check.mjs drives: the real ThemeToggle,
// the real Button and the real not-found notice, drawn in the browser into an
// empty document, the way a page Next renders in the browser arrives (an empty
// shell, where the layout's inline theme script does not run).
//
// Nothing is drawn until the check calls window.mountThemeStampPage, so the
// check decides when: after the empty document has had its frames.
import { createRoot } from "react-dom/client";
import { ThemeToggle } from "../../theme/ThemeToggle";
import { NotFoundNotice } from "../../ui/AccessNotices";
import { Button } from "../../ui/Button";

function Page({ storageKey }: { storageKey: string }) {
  return (
    <>
      <header className="flex items-center justify-end gap-2 p-4">
        <ThemeToggle storageKey={storageKey} compact={false} />
      </header>
      <main className="p-4">
        <NotFoundNotice appName="Check" secondary={{ href: "#", label: "Open My Requests" }} />
        <Button id="primary" variant="primary">
          Save Changes
        </Button>
        <Button id="outline" variant="outline">
          Cancel
        </Button>
      </main>
    </>
  );
}

declare global {
  interface Window {
    mountThemeStampPage?: (storageKey: string) => void;
  }
}

window.mountThemeStampPage = (storageKey) => {
  createRoot(document.getElementById("root")!).render(<Page storageKey={storageKey} />);
};
