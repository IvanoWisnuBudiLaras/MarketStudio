/** Label icon-only controls missing accessible names in Univer 1.6.2. */
export function labelUniverControls(host: HTMLElement): () => void {
  const update = () => {
    // The rail is decorative; its child already exposes the interactive slider.
    host.querySelectorAll<HTMLElement>('[role="track"]').forEach((rail) => rail.setAttribute("role", "presentation"));
    host.querySelectorAll<HTMLButtonElement>('button[data-u-comp="sheet-bar-append-button"]').forEach((button) => {
      if (button.hasAttribute("aria-label")) return;
      const scroll = button.closest('[data-u-comp="sheet-bar-scroll-buttons"]');
      const label = scroll
        ? (Array.from(scroll.querySelectorAll("button")).indexOf(button) === 0 ? "Gulir lembar ke kiri" : "Gulir lembar ke kanan")
        : button.closest('[data-slot="dropdown-menu-trigger"]') ? "Daftar lembar" : "Tambah lembar";
      button.setAttribute("aria-label", label);
    });
    host.querySelectorAll<HTMLInputElement>('input[type="text"]').forEach((input) => {
      if (!input.hasAttribute("aria-label") && input.classList.contains("univer-pl-1.5") && input.parentElement?.querySelector('[data-slot="popover-trigger"]')) {
        input.setAttribute("aria-label", "Nama sel");
      }
    });
    // Univer renders the name-box popover trigger as an anchor without href.
    // Give it button semantics and keyboard activation while retaining the
    // original trigger and its live expanded state.
    host.querySelectorAll<HTMLElement>('[data-u-comp="defined-name"] a[data-slot="popover-trigger"]').forEach((trigger) => {
      trigger.setAttribute("role", "button");
      trigger.setAttribute("tabindex", "0");
      trigger.setAttribute("aria-label", "Daftar nama sel");
    });
    // Native toolbar popovers put their live state on a non-focusable div;
    // its child is the actual keyboard-operable button. Transfer the state
    // whenever React updates the wrapper, without changing its event handlers.
    host.querySelectorAll<HTMLElement>('[data-u-command="sheet.command.set-border-basic"] > [data-slot="popover-trigger"], [data-u-command="sheet.command.set-range-font-family"][data-slot="dropdown-menu-trigger"], [data-u-command="sheet.command.set-range-fontsize"][data-slot="dropdown-menu-trigger"]').forEach((wrapper) => {
      const button = wrapper.querySelector<HTMLButtonElement>('button');
      if (!button) return;
      for (const name of ["aria-haspopup", "aria-expanded", "aria-controls"]) {
        const value = wrapper.getAttribute(name);
        if (value === null) continue;
        if (button.getAttribute(name) !== value) button.setAttribute(name, value);
        wrapper.removeAttribute(name);
      }
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const trigger = event.target;
    if (!(trigger instanceof HTMLElement) || !trigger.matches('[data-u-comp="defined-name"] a[data-slot="popover-trigger"]')) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      trigger.click();
    }
  };
  host.addEventListener("keydown", onKeyDown);
  const observer = new MutationObserver(update);
  observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-haspopup", "aria-expanded", "aria-controls"] });
  update();
  return () => { observer.disconnect(); host.removeEventListener("keydown", onKeyDown); };
}
