const FRACTIONS = [
  ["1/6", "سدس"], ["1/4", "ربع"], ["1/3", "ثلث"], ["1/2", "نصف"],
  ["2/3", "ثلثان"], ["3/4", "ثلاثة أرباع"],
];

export function coveredPages(surahs, pages, first, start, last, end) {
  if (start < 1 || end < 1 || start > surahs[first][2] || end > surahs[last][2] ||
      (first === last && start > end)) return [];
  let offset = 0;
  const offsets = surahs.map(([, , limit]) => {
    const previous = offset;
    offset += limit;
    return previous;
  });
  const counted = new Map();
  const step = first <= last ? 1 : -1;
  for (let index = first; ; index += step) {
    const low = offsets[index] + (index === first ? start : 1);
    const high = offsets[index] + (index === last ? end : surahs[index][2]);
    for (let p = 1; p < pages.length && pages[p - 1] <= high; p++) {
      const overlap = Math.min(high + 1, pages[p]) - Math.max(low, pages[p - 1]);
      if (overlap > 0) counted.set(p, (counted.get(p) ?? 0) + overlap);
    }
    if (index === last) break;
  }
  return [...counted].sort((a, b) => a[0] - b[0])
    .map(([page, count]) => [page, count === pages[page] - pages[page - 1]]);
}

export function chooseAyahRange(surahs, pages) {
  const dialog = document.getElementById("ayah-picker");
  if (!surahs.length || !pages.length || dialog.open) return Promise.resolve(null);
  const form = dialog.querySelector("form");
  const summary = document.getElementById("ayah-page-summary");
  const partial = document.getElementById("ayah-page-fractions");
  const { kind, surah, last_surah: lastSurah, start, end } = form.elements;
  const options = () => surahs.map(([id, name]) => new Option(name, id));
  surah.replaceChildren(...options());
  lastSurah.replaceChildren(new Option("نفس السورة", ""), ...options());
  form.reset();
  partial.replaceChildren();

  const positions = () => [surah.selectedIndex, lastSurah.selectedIndex ? lastSurah.selectedIndex - 1 : surah.selectedIndex];
  const update = () => {
    const [first, last] = positions();
    const invalidOrder = first === last && end.valueAsNumber < start.valueAsNumber;
    end.setCustomValidity(invalidOrder ? "آية النهاية تسبق البداية." : "");
    const previous = new Map(Array.from(partial.querySelectorAll("select"), (select) => [Number(select.dataset.page), select.value]));
    partial.replaceChildren();
    const valid = start.validity.valid && end.validity.valid;
    const coverage = valid ? coveredPages(surahs, pages, first, start.valueAsNumber, last, end.valueAsNumber) : [];
    const whole = coverage.filter(([, complete]) => complete).length;
    const pieces = coverage.filter(([, complete]) => !complete);
    summary.textContent = coverage.length ? `صفحات كاملة: ${whole}` : "";
    partial.hidden = !pieces.length;
    for (const [page] of pieces) {
      const label = document.createElement("label");
      label.textContent = `كسر الصفحة ${page}`;
      const select = document.createElement("select");
      select.dataset.page = page;
      select.setAttribute("aria-label", label.textContent);
      select.add(new Option("تلقائي حسب الأسطر", ""));
      for (const [fraction, name] of FRACTIONS) select.add(new Option(name, fraction));
      select.value = previous.get(page) ?? "";
      label.append(select);
      partial.append(label);
    }
  };
  const resetLimits = (resetStart) => {
    const [first, last] = positions();
    start.max = surahs[first][2];
    end.max = surahs[last][2];
    if (resetStart) start.value = 1;
    end.value = end.max;
    update();
  };
  surah.onchange = () => resetLimits(true);
  lastSurah.onchange = () => resetLimits(false);
  start.oninput = end.oninput = update;
  resetLimits(true);
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      if (dialog.returnValue !== "add") return resolve(null);
      const [first, last] = positions();
      const prefix = kind.value === "review" ? "مراجعة: " : "";
      const a = start.valueAsNumber, b = end.valueAsNumber;
      const range = first === last
        ? `سورة ${surahs[first][1]} (${a}–${b})`
        : `من سورة ${surahs[first][1]} (${a}) إلى سورة ${surahs[last][1]} (${b})`;
      const fractions = [...partial.querySelectorAll("select")].filter(select => select.value).map((select) => `ص ${select.dataset.page}=${select.value}`);
      resolve(`${prefix}${range}${fractions.length ? " [" + fractions.join(" + ") + "]" : ""}`);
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
