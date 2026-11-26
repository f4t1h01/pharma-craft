import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Download, Moon, Plus, Sun, Trash2 } from "lucide-react";
import "../src/ui/styles.css";
import { Button, buttonClass, type ButtonSize, type ButtonVariant } from "../src/ui/button";
import { IconButton } from "../src/ui/icon-button";
import { Drawer, DrawerSection } from "../src/ui/drawer";
import { Dialog } from "../src/ui/dialog";
import { Sheet } from "../src/ui/sheet";

const variants: ButtonVariant[] = ["primary", "secondary", "ghost", "danger", "danger-soft", "success"];
const sizes: ButtonSize[] = ["sm", "md", "lg"];

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg bg-card p-card-padding shadow-card">
      <h2 className="mb-4 text-title-02">{title}</h2>
      {children}
    </section>
  );
}

function App() {
  const [dark, setDark] = useState(document.documentElement.getAttribute("data-theme") === "dark");
  const [drawer, setDrawer] = useState(false);
  const [bottom, setBottom] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);

  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("ui-theme", next); } catch { /* storage may be blocked */ }
    setDark(!dark);
  };

  return (
    <div className="min-h-screen bg-canvas p-page-padding font-sans text-body-02-regular text-fg">
      <div className="mx-auto flex max-w-3xl flex-col gap-list-gap">
        <header className="mb-3 flex items-center gap-3">
          <h1 className="flex-1 text-display-01">UI kit</h1>
          <IconButton aria-label="Toggle theme" icon={dark ? <Sun className="size-icon-md" /> : <Moon className="size-icon-md" />} onClick={toggle} />
        </header>

        <Block title="Buttons: variant × size">
          <div className="flex flex-col gap-3">
            {sizes.map((size) => (
              <div key={size} className="flex flex-wrap items-center gap-3">
                <span className="w-8 text-caption-02-regular text-fg-tertiary">{size}</span>
                {variants.map((variant) => (
                  <Button key={variant} variant={variant} size={size}>{variant}</Button>
                ))}
              </div>
            ))}
          </div>
        </Block>

        <Block title="Buttons: states">
          <div className="flex flex-wrap items-center gap-3">
            {variants.map((variant) => (
              <Button key={variant} variant={variant} disabled>{variant} disabled</Button>
            ))}
            <Button loading>Loading</Button>
            <Button icon={<Plus className="size-icon-md" />}>With icon</Button>
            <IconButton aria-label="Delete" variant="danger-soft" icon={<Trash2 className="size-icon-md" />} />
            <Button fullWidth variant="secondary">Full width</Button>
          </div>
        </Block>

        <Block title="Button-like link (same class factory)">
          <a href="#links" className={buttonClass({ variant: "secondary" })}>
            <Download className="size-icon-md" aria-hidden /> Link that looks like a button
          </a>
        </Block>

        <Block title="Overlays">
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => setDrawer(true)}>Right drawer</Button>
            <Button variant="secondary" onClick={() => setBottom(true)}>Bottom drawer</Button>
            <Button variant="secondary" onClick={() => setDialog(true)}>Dialog</Button>
            <Button variant="secondary" onClick={() => setSheet(true)}>Sheet</Button>
          </div>
          <p className="mt-3 text-caption-02-regular text-fg-tertiary">
            Open the right drawer, then its “Open dialog” button: Esc closes the dialog first, the drawer stays.
          </p>
        </Block>

        <div className="h-300" aria-hidden />
      </div>

      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        title="Compound settings"
        description="Neutral panel built from tokens only."
        headerAction={<Button size="sm">Save</Button>}
        aside={<span className="text-caption-02-regular text-fg-tertiary">Unsaved changes</span>}
        footer={<><Button variant="ghost" onClick={() => setDrawer(false)}>Cancel</Button><Button onClick={() => setDrawer(false)}>Apply</Button></>}
      >
        <DrawerSection title="Properties" hint="Calculated by RDKit, never typed by hand.">
          <div className="divide-y divide-line rounded-md bg-card px-4 shadow-element">
            {["Molecular weight", "logP", "TPSA", "QED"].map((row) => (
              <div key={row} className="flex justify-between py-3"><span className="text-fg-secondary">{row}</span><span>—</span></div>
            ))}
          </div>
        </DrawerSection>
        <DrawerSection title="Danger zone" action={<Button size="sm" variant="danger-soft" onClick={() => setDialog(true)}>Open dialog</Button>}>
          <p className="text-fg-secondary">The dialog opens over this drawer.</p>
        </DrawerSection>
        {Array.from({ length: 12 }, (_, i) => <p key={i} className="py-2 text-fg-tertiary">Scrolling content line {i + 1}</p>)}
      </Drawer>

      <Drawer open={bottom} onClose={() => setBottom(false)} title="Bottom drawer" side="bottom" footer={<Button onClick={() => setBottom(false)}>Done</Button>}>
        <p className="text-fg-secondary">The same component with side="bottom" as a phone sheet.</p>
      </Drawer>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Delete project?"
        description="This cannot be undone."
        size="sm"
        footer={<><Button variant="ghost" onClick={() => setDialog(false)}>Cancel</Button><Button variant="danger" onClick={() => setDialog(false)}>Delete</Button></>}
      />
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Sheet" footer={<Button onClick={() => setSheet(false)}>Close</Button>}>
        <p className="text-fg-secondary">Bottom sheet using the shared backdrop and hooks.</p>
      </Sheet>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
