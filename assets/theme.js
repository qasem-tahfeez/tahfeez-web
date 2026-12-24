(() => {
  const storageKey = "tahfeez-theme";
  const root = document.documentElement;

  function apply(theme) {
    if (theme === "dark") root.dataset.theme = "dark";
    else delete root.dataset.theme;
  }

  try {
    apply(localStorage.getItem(storageKey));
  } catch {
    // The light theme remains available when browser storage is blocked.
  }

  document.addEventListener("DOMContentLoaded", () => {
    const picker = document.getElementById("appearance-settings");
    picker.querySelector(`input[value="${root.dataset.theme || "light"}"]`).checked = true;
    picker.addEventListener("change", ({ target }) => {
      const theme = target.value;
      if (theme !== "light" && theme !== "dark") return;
      apply(theme);
      try {
        localStorage.setItem(storageKey, theme);
      } catch {
        // The theme still applies for the current page.
      }
    });
  });
})();
