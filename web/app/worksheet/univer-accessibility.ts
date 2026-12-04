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
  };
  const observer = new MutationObserver(update);
  observer.observe(host, { childList: true, subtree: true });
  update();
  return () => observer.disconnect();
}
