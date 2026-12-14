// A small in-window dialog for results and details that the system dialogs can't show,
// such as release notes, licence text and a Copy Path button.

export interface DialogButton {
  label: string;
  value: string;
  primary?: boolean;
}

export interface DialogOptions {
  title: string;
  headline?: string;
  detail?: string;
  /** Long text shown in an expandable area. */
  more?: { label: string; text: string; open?: boolean };
  /** Text shown in a box with a Copy button, for example a file path. */
  copyText?: string;
  buttons?: DialogButton[];
  /** Custom content, for the Settings dialog. */
  body?: HTMLElement;
  wide?: boolean;
}

/** Shows a dialog and resolves with the value of the button the user selected ("close" for Esc). */
export function showDialog(opts: DialogOptions): Promise<string> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const box = document.createElement("div");
    box.className = "modal" + (opts.wide ? " wide" : "");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", opts.title);
    const h = document.createElement("h2");
    h.textContent = opts.title;
    box.append(h);
    if (opts.headline) {
      const p = document.createElement("p");
      p.className = "headline";
      p.textContent = opts.headline;
      box.append(p);
    }
    if (opts.detail) {
      const p = document.createElement("p");
      p.className = "detail";
      p.textContent = opts.detail;
      box.append(p);
    }
    if (opts.copyText !== undefined) {
      const row = document.createElement("div");
      row.className = "copy-row";
      const code = document.createElement("code");
      code.textContent = opts.copyText;
      const btn = document.createElement("button");
      btn.className = "btn";
      btn.textContent = "Copy Path";
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(opts.copyText!);
          btn.textContent = "Copied";
        } catch {
          const range = document.createRange();
          range.selectNodeContents(code);
          getSelection()?.removeAllRanges();
          getSelection()?.addRange(range);
          btn.textContent = "Press Copy";
        }
      });
      row.append(code, btn);
      box.append(row);
    }
    if (opts.more) {
      const det = document.createElement("details");
      det.open = opts.more.open ?? false;
      const sum = document.createElement("summary");
      sum.textContent = opts.more.label;
      const pre = document.createElement("pre");
      pre.textContent = opts.more.text;
      det.append(sum, pre);
      box.append(det);
    }
    if (opts.body) box.append(opts.body);

    const buttons = opts.buttons ?? [{ label: "Close", value: "close", primary: true }];
    const row = document.createElement("div");
    row.className = "modal-buttons";
    const close = (value: string) => {
      backdrop.remove();
      document.removeEventListener("keydown", onKey, true);
      resolve(value);
    };
    let primary: HTMLButtonElement | null = null;
    for (const b of buttons) {
      const el = document.createElement("button");
      el.className = "btn" + (b.primary ? " primary" : "");
      el.textContent = b.label;
      el.addEventListener("click", () => close(b.value));
      if (b.primary) primary = el;
      row.append(el);
    }
    box.append(row);
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") close("close");
    };
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("pointerdown", (e) => e.target === backdrop && close("close"));
    backdrop.append(box);
    document.body.append(backdrop);
    (primary ?? box.querySelector<HTMLButtonElement>("button"))?.focus();
  });
}
