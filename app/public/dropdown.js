// Draws every <select> as a styled dropdown. The hidden select still holds the value,
// so app.js keeps working as before. Option text is only ever set with textContent.
(() => {
  const value = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  // headings shown at the top of the open list, by select id
  const TITLES = { mine: "Saved bills", payer: "Who paid?", cur: "Currency" };

  document.querySelectorAll("select").forEach((select) => {
    const box = make("div", "dd"), head = make("button", "dd-head"), panel = make("div", "dd-panel");
    const label = make("span", "dd-text");
    head.type = "button";
    head.setAttribute("aria-expanded", "false");
    head.append(label, make("span", "dd-arrow", "▼"));
    select.before(box);
    box.append(select, head, panel);

    const open = (on) => {
      box.classList.toggle("open", on);
      head.setAttribute("aria-expanded", on);
    };
    // "2026-12-24 · Bali trip" becomes a bold name with the date under it
    const parts = (text) => {
      const m = /^(\d{4}-\d\d-\d\d) · (.*)$/.exec(text);
      return m ? [m[2], m[1]] : [text];
    };
    const draw = () => {
      const current = select.selectedOptions[0];
      label.textContent = current ? current.textContent : "Select…";
      head.disabled = select.disabled;
      head.setAttribute("aria-label", (TITLES[select.id] || select.getAttribute("aria-label") || "Choose") + ": " + label.textContent);
      const rows = [...select.options].map((o) => {
        const row = make("button", "dd-row");
        row.type = "button";
        row.setAttribute("aria-current", o === current);
        const [name, date] = parts(o.textContent);
        row.append(make("span", "dd-name", name));
        if (date) row.append(make("span", "dd-sub", date));
        row.onclick = () => {
          open(false);
          head.focus();
          if (o === current) return;
          select.value = o.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        return row;
      });
      const title = TITLES[select.id];
      panel.replaceChildren(...(title ? [make("div", "dd-title", title)] : []), ...rows);
    };

    Object.defineProperty(select, "value", {
      get() { return value.get.call(select); },
      set(v) { value.set.call(select, v); draw(); },
    });
    new MutationObserver(draw).observe(select, { childList: true, subtree: true, characterData: true, attributes: true });

    head.onclick = () => open(!box.classList.contains("open"));
    box.onkeydown = (e) => {
      const rows = [...panel.querySelectorAll(".dd-row")];
      if (e.key === "Escape" && box.classList.contains("open")) {
        e.preventDefault();
        open(false);
        head.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        open(true);
        const i = rows.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
        rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
      }
    };
    document.addEventListener("click", (e) => { if (!box.contains(e.target)) open(false); });
    box.addEventListener("focusout", (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) open(false); });
    draw();
  });
})();