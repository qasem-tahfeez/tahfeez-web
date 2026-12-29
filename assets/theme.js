(() => {
  const storageKey = "tahfeez-theme";
  const root = document.documentElement;

  function apply(theme) {
    // "dark" is the original green theme saved by earlier versions.
    if (theme === "dark" || theme === "night") root.dataset.theme = theme;
    else delete root.dataset.theme;
  }

  try {
    apply(localStorage.getItem(storageKey));
    for (const key of ["density", "font"]) {
      root.dataset[key] = localStorage.getItem("tahfeez-" + key) || "";
    }
  } catch {
    // The light theme remains available when browser storage is blocked.
  }

  document.addEventListener("DOMContentLoaded", () => {
    const picker = document.getElementById("appearance-settings");
    picker.querySelector(`input[value="${root.dataset.theme || "light"}"]`).checked = true;
    for (const key of ["density", "font"]) {
      const saved = [...picker.querySelectorAll(`input[name="${key}"]`)]
        .find(input => input.value === root.dataset[key]);
      if (saved) saved.checked = true;
    }
    picker.addEventListener("change", ({ target }) => {
      if (["density", "font"].includes(target.name)) {
        root.dataset[target.name] = target.value;
        try {
          localStorage.setItem("tahfeez-" + target.name, target.value);
        } catch { /* Keep this choice for the open tab. */ }
        return;
      }
      const theme = target.value;
      if (!["light", "dark", "night"].includes(theme)) return;
      apply(theme);
      try {
        localStorage.setItem(storageKey, theme);
      } catch {
        // The theme still applies for the current page.
      }
    });
  });
})();
