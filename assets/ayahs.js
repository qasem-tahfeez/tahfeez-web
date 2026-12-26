// The selected range uses the same format in homework, recitation, and reports.
export function chooseAyahRange(surahs) {
  const dialog = document.getElementById("ayah-picker");
  if (!surahs.length || dialog.open) return Promise.resolve(null);
  const form = dialog.querySelector("form");
  const { kind, surah, start, end } = form.elements;
  surah.replaceChildren(...surahs.map(([id, name]) => new Option(name, id)));
  form.reset();
  const selectSurah = () => {
    const [, , max] = surahs[surah.selectedIndex];
    start.max = end.max = max;
    start.value = 1;
    end.value = max;
    end.setCustomValidity("");
  };
  const validate = () => {
    end.setCustomValidity(end.valueAsNumber < start.valueAsNumber ? "آية النهاية تسبق البداية." : "");
  };
  surah.onchange = selectSurah;
  start.oninput = end.oninput = validate;
  selectSurah();
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      const label = kind.selectedOptions[0].textContent;
      const name = surah.selectedOptions[0].textContent;
      resolve(dialog.returnValue === "add" ? `${label}: سورة ${name} (${start.valueAsNumber}–${end.valueAsNumber})` : null);
    }, { once: true });
    dialog.showModal();
  });
}

export function monthlyAyahCounts(ranges, month) {
  const students = new Map();
  for (const [date, entries] of Object.entries(ranges ?? {})) {
    if (!date.startsWith(month + "-")) continue;
    for (const [id, selections] of Object.entries(entries)) {
      const counts = students.get(id) ?? { new: new Set(), review: new Set() };
      for (const [kind, surah, start, end] of selections) {
        for (let ayah = start; ayah <= end; ayah++) counts[kind].add(`${surah}:${ayah}`);
      }
      students.set(id, counts);
    }
  }
  return students;
}
