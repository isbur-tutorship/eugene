(function () {
  "use strict";

  const ARCHIVE = window.ARCHIVE;
  const SITE = window.SITE;
  const lessons = ARCHIVE.lessons;
  const photos = ARCHIVE.photos;
  const lessonById = Object.fromEntries(lessons.map((lesson) => [lesson.id, lesson]));

  const TOPIC_ORDER = SITE.topics;
  const KIND_ORDER = SITE.kinds.map((kind) => kind.id);
  const KIND_LABEL = Object.fromEntries(SITE.kinds.map((kind) => [kind.id, kind.label]));
  // Родительный падеж месяцев — оформление любой даты, не данные архива.
  const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
  const MONTHS_SHORT = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

  const state = { q: "", lesson: "all", topic: "all", kind: "all", view: "cards" };
  let visible = photos.slice();
  let viewerList = photos.slice();
  let currentId = null;
  let lastFocus = null;

  const els = {
    q: document.querySelector("#q"),
    lessons: document.querySelector("#lesson-list"),
    topics: document.querySelector("#topic-list"),
    kinds: document.querySelector("#kind-list"),
    notes: document.querySelector("#note-hits"),
    count: document.querySelector("#count"),
    results: document.querySelector("#results"),
    view: document.querySelector("#view-toggle"),
    reset: document.querySelector("#reset"),
    dialog: document.querySelector("#viewer"),
    close: document.querySelector("#close-viewer"),
    prev: document.querySelector("#prev-photo"),
    next: document.querySelector("#next-photo"),
    pos: document.querySelector("#viewer-pos"),
    img: document.querySelector("#viewer-img"),
    text: document.querySelector("#viewer-text")
  };

  function formatDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
  }

  function formatShort(iso) {
    const [, m, d] = iso.split("-").map(Number);
    return `${d} ${MONTHS_SHORT[m - 1]}`;
  }

  function photosWord(count) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return "фотография";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "фотографии";
    return "фотографий";
  }

  function fillCount(template) {
    const count = photos.length;
    return String(template)
      .split("{count}").join(String(count))
      .split("{word}").join(photosWord(count));
  }

  function applySite() {
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute("content", SITE.description);
    document.querySelector("#eyebrow").textContent = [SITE.subject, SITE.period].filter(Boolean).join(" · ");
    document.querySelector("#heading").textContent = SITE.heading;
    document.querySelector("#lede").textContent = fillCount(SITE.lede);
    els.q.placeholder = SITE.searchPlaceholder;
    const examples = document.querySelector("#examples");
    for (const example of SITE.examples) {
      const buttonEl = document.createElement("button");
      buttonEl.type = "button";
      buttonEl.dataset.example = example;
      buttonEl.textContent = example;
      examples.append(buttonEl);
    }
    examples.hidden = SITE.examples.length === 0;
    document.querySelector("#footer-note").textContent = SITE.footer;
  }

  function fold(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/(\d),(\d)/g, "$1.$2");
  }

  function enrich(value) {
    const raw = String(value || "");
    const extra = raw
      .replace(/²/g, "^2")
      .replace(/√/g, " корень ")
      .replace(/·/g, " * ")
      .replace(/∠/g, " угол ")
      .replace(/−/g, "-");
    return `${raw}\n${extra}`;
  }

  function escapeReg(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function tokensOf(query) {
    return fold(query)
      .split(/\s+/)
      .map((token) => token.replace(/^[^\da-zа-я.^]+|[^\da-zа-я.^]+$/gi, ""))
      .filter(Boolean);
  }

  function tokenPattern(token) {
    if (/^\d+(?:\.\d+)?$/.test(token)) {
      const body = escapeReg(token).replace(/\\\./g, "[.,]");
      return new RegExp(`(?<!\\d)${body}(?!\\d)`, "gi");
    }
    if (/[\d.^]/.test(token)) {
      return new RegExp(escapeReg(token).replace(/\\\./g, "[.,]"), "gi");
    }
    const stemLen = token.length < 4 ? token.length : Math.max(3, token.length - 2);
    const stem = escapeReg(token.slice(0, stemLen));
    const tail = token.length < 4 ? "" : "[a-zа-я]{0,6}";
    return new RegExp(`(?<![a-zа-я])${stem}${tail}`, "gi");
  }

  function matches(haystack, tokens) {
    return tokens.every((token) => tokenPattern(token).test(haystack));
  }

  function scoreOf(haystack, tokens, titleHay) {
    return tokens.reduce((sum, token) => {
      const inTitle = tokenPattern(token).test(titleHay);
      const inAll = tokenPattern(token).test(haystack);
      return sum + (inTitle ? 5 : 0) + (inAll ? 1 : 0);
    }, 0);
  }

  function highlight(text, tokens) {
    const frag = document.createDocumentFragment();
    const source = String(text || "");
    if (!tokens.length || !source) {
      frag.append(document.createTextNode(source));
      return frag;
    }
    const folded = fold(source);
    const re = new RegExp(tokens.map((token) => tokenPattern(token).source).join("|"), "gi");
    let last = 0;
    for (const found of folded.matchAll(re)) {
      const start = found.index;
      const end = start + found[0].length;
      if (start < last) continue;
      frag.append(document.createTextNode(source.slice(last, start)));
      const mark = document.createElement("mark");
      mark.textContent = source.slice(start, end);
      frag.append(mark);
      last = end;
    }
    frag.append(document.createTextNode(source.slice(last)));
    return frag;
  }

  function photoParts(photo) {
    return [
      photo.title,
      photo.caption,
      photo.series,
      photo.summary,
      ...(photo.board || []),
      ...(photo.formulas || []),
      photo.remark,
      photo.keywords,
      ...(photo.topics || []),
      KIND_LABEL[photo.kind] || photo.kind
    ];
  }

  function lessonParts(lesson) {
    return [lesson.title, formatDate(lesson.id), ...lesson.notes.map((note) => `${note.tag} ${note.text}`)];
  }

  const photoHay = new Map(photos.map((photo) => [photo.id, fold(enrich(photoParts(photo).join("\n")))]));
  const titleHay = new Map(photos.map((photo) => [photo.id, fold(photo.title)]));
  const lessonHay = new Map(lessons.map((lesson) => [lesson.id, fold(enrich(lessonParts(lesson).join("\n")))]));

  function readUrl() {
    const url = new URL(location.href);
    state.q = url.searchParams.get("q") || "";
    state.lesson = url.searchParams.get("lesson") || "all";
    state.topic = url.searchParams.get("topic") || "all";
    state.kind = url.searchParams.get("kind") || "all";
    state.view = url.searchParams.get("view") === "text" ? "text" : "cards";
    if (!lessonById[state.lesson]) state.lesson = "all";
    if (!TOPIC_ORDER.includes(state.topic)) state.topic = "all";
    if (!KIND_ORDER.includes(state.kind)) state.kind = "all";
  }

  function writeUrl(hash) {
    try {
      const url = new URL(location.href);
      const put = (key, value, empty) => {
        if (value && value !== empty) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      };
      put("q", state.q.trim(), "");
      put("lesson", state.lesson, "all");
      put("topic", state.topic, "all");
      put("kind", state.kind, "all");
      put("view", state.view, "cards");
      const nextHash = hash === undefined ? url.hash : hash;
      history.replaceState(null, "", `${url.pathname}${url.search}${nextHash}`);
    } catch (error) {
      /* file:// может не разрешать замену адреса */
    }
  }

  function thumb(file) {
    return file.replace(/\.jpg$/i, "_thumb.jpg");
  }

  function filtersOn() {
    return Boolean(state.q.trim() || state.lesson !== "all" || state.topic !== "all" || state.kind !== "all");
  }

  function collect() {
    const tokens = tokensOf(state.q);
    const rows = photos.map((photo, index) => {
      const lesson = lessonById[photo.lesson];
      const topicOk = state.topic === "all" || photo.topics.includes(state.topic);
      const kindOk = state.kind === "all" || photo.kind === state.kind;
      const lessonOk = state.lesson === "all" || photo.lesson === state.lesson;
      const photoHit = tokens.length > 0 && matches(photoHay.get(photo.id), tokens);
      const noteHit = tokens.length > 0 && matches(lessonHay.get(photo.lesson), tokens);
      const hit = tokens.length === 0 || photoHit;
      return {
        photo,
        lesson,
        index,
        topicOk,
        kindOk,
        lessonOk,
        photoHit,
        noteHit,
        hit,
        score: photoHit ? scoreOf(photoHay.get(photo.id), tokens, titleHay.get(photo.id)) : 0
      };
    });
    const filtered = rows.filter((row) => row.topicOk && row.kindOk && row.lessonOk && row.hit);
    if (tokens.length && state.view === "cards") {
      filtered.sort((a, b) => b.score - a.score || a.index - b.index);
    }
    return { tokens, rows, filtered };
  }

  function button(label, pressed, onClick) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.setAttribute("aria-pressed", pressed ? "true" : "false");
    el.addEventListener("click", onClick);
    return el;
  }

  function renderFilters() {
    els.lessons.replaceChildren();
    const counts = new Map(lessons.map((lesson) => [lesson.id, photos.filter((photo) => photo.lesson === lesson.id).length]));
    els.lessons.append(button(`Все занятия · ${photos.length}`, state.lesson === "all", () => {
      state.lesson = "all";
      render();
    }));
    for (const lesson of lessons) {
      const el = document.createElement("button");
      el.type = "button";
      el.setAttribute("aria-pressed", state.lesson === lesson.id ? "true" : "false");
      const date = document.createElement("span");
      date.className = "side-date";
      date.textContent = formatShort(lesson.id);
      const name = document.createElement("span");
      name.className = "side-name";
      name.textContent = lesson.title;
      const count = document.createElement("span");
      count.className = "side-count";
      count.textContent = `${counts.get(lesson.id)} фото`;
      el.append(date, name, count);
      el.addEventListener("click", () => {
        state.lesson = state.lesson === lesson.id ? "all" : lesson.id;
        render();
      });
      els.lessons.append(el);
    }

    els.topics.replaceChildren();
    for (const topic of TOPIC_ORDER) {
      els.topics.append(button(topic, state.topic === topic, () => {
        state.topic = state.topic === topic ? "all" : topic;
        render();
      }));
    }

    els.kinds.replaceChildren();
    for (const kind of KIND_ORDER) {
      els.kinds.append(button(KIND_LABEL[kind], state.kind === kind, () => {
        state.kind = state.kind === kind ? "all" : kind;
        render();
      }));
    }

    for (const buttonEl of els.view.querySelectorAll("button")) {
      buttonEl.setAttribute("aria-pressed", buttonEl.dataset.view === state.view ? "true" : "false");
    }
    els.reset.hidden = !filtersOn();
  }

  function metaLine(photo) {
    const bits = [formatDate(photo.lesson), photo.time, KIND_LABEL[photo.kind] || photo.kind];
    if (photo.series) bits.push(photo.series);
    return bits.join(" · ");
  }

  function noteNode(note, tokens) {
    const p = document.createElement("p");
    p.className = "note";
    const tag = document.createElement("span");
    tag.className = `tag tag-${note.tag}`;
    tag.textContent = note.tag;
    p.append(tag);
    if (note.href) {
      const link = document.createElement("a");
      link.href = note.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append(highlight(note.text, tokens));
      p.append(link);
    } else {
      const span = document.createElement("span");
      span.append(highlight(note.text, tokens));
      p.append(span);
    }
    return p;
  }

  function lessonMatchesNotes(lesson, tokens) {
    if (state.lesson !== "all" && lesson.id !== state.lesson) return false;
    if (state.lesson === lesson.id) return true;
    return tokens.length > 0 && matches(lessonHay.get(lesson.id), tokens);
  }

  function renderNotes(tokens) {
    els.notes.replaceChildren();
    if (state.view === "text") {
      els.notes.hidden = true;
      return;
    }
    const lessonIds = lessons.filter((lesson) => lessonMatchesNotes(lesson, tokens)).map((lesson) => lesson.id);
    if (!lessonIds.length) {
      els.notes.hidden = true;
      return;
    }
    els.notes.hidden = false;
    for (const id of lessonIds) {
      const lesson = lessonById[id];
      const block = document.createElement("section");
      block.className = "notes";
      const h = document.createElement("h2");
      h.textContent = `${formatDate(lesson.id)}. ${lesson.title}`;
      block.append(h);
      for (const note of lesson.notes) block.append(noteNode(note, tokens));
      els.notes.append(block);
    }
  }

  function formulaRow(photo) {
    const row = document.createElement("div");
    row.className = "formulas";
    for (const formula of (photo.formulas || []).slice(0, 3)) {
      const span = document.createElement("span");
      span.textContent = formula;
      row.append(span);
    }
    return row;
  }

  function renderCards(tokens, filtered) {
    const grid = document.createElement("div");
    grid.className = "grid";
    for (const row of filtered) {
      const photo = row.photo;
      const card = document.createElement("article");
      card.className = "card";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "card-open";
      open.dataset.id = photo.id;
      open.setAttribute("aria-label", `Открыть фото: ${photo.title}`);

      const frame = document.createElement("div");
      frame.className = "card-frame";
      const img = document.createElement("img");
      img.src = thumb(photo.file);
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      frame.append(img);

      const body = document.createElement("div");
      body.className = "card-body";
      const h = document.createElement("h3");
      h.append(highlight(photo.title, tokens));
      const meta = document.createElement("p");
      meta.className = "meta";
      meta.textContent = metaLine(photo);
      body.append(h, meta);
      if (tokens.length && !row.photoHit && row.noteHit) {
        const badge = document.createElement("p");
        badge.className = "badge";
        badge.textContent = "Совпало в заметке занятия";
        body.append(badge);
      }
      const summary = document.createElement("p");
      summary.className = "summary";
      summary.append(highlight(photo.summary, tokens));
      body.append(summary, formulaRow(photo));
      open.append(frame, body);
      card.append(open);
      grid.append(card);
    }
    els.results.append(grid);
  }

  function renderText(tokens, filtered) {
    const wrap = document.createElement("div");
    wrap.className = "reading";
    const byLesson = new Map();
    for (const row of filtered) {
      if (!byLesson.has(row.photo.lesson)) byLesson.set(row.photo.lesson, []);
      byLesson.get(row.photo.lesson).push(row);
    }
    for (const lesson of lessons) {
      const rows = byLesson.get(lesson.id) || [];
      const show = rows.length > 0 || (tokens.length > 0 && lessonMatchesNotes(lesson, tokens));
      if (!show) continue;
      const section = document.createElement("section");
      section.className = "lesson-block";
      const h = document.createElement("h2");
      h.textContent = `${formatDate(lesson.id)}. ${lesson.title}`;
      section.append(h);
      const notes = document.createElement("div");
      notes.className = "notes notes-inline";
      for (const note of lesson.notes) notes.append(noteNode(note, tokens));
      section.append(notes);
      for (const row of rows) {
        const photo = row.photo;
        const article = document.createElement("article");
        article.className = "shot";
        const h3 = document.createElement("h3");
        h3.append(highlight(photo.title, tokens));
        const meta = document.createElement("p");
        meta.className = "meta";
        meta.textContent = metaLine(photo);
        const layout = document.createElement("div");
        layout.className = "shot-layout";
        const open = document.createElement("button");
        open.type = "button";
        open.className = "shot-open";
        open.dataset.id = photo.id;
        open.setAttribute("aria-label", `Открыть фото: ${photo.title}`);
        const img = document.createElement("img");
        img.src = thumb(photo.file);
        img.alt = "";
        img.loading = "lazy";
        open.append(img);
        const text = document.createElement("div");
        const summary = document.createElement("p");
        summary.append(highlight(photo.summary, tokens));
        const list = document.createElement("ul");
        list.className = "board";
        for (const line of photo.board) {
          const li = document.createElement("li");
          li.append(highlight(line, tokens));
          list.append(li);
        }
        text.append(summary, list);
        if (photo.remark) text.append(remarkNode(photo.remark, tokens));
        layout.append(open, text);
        article.append(h3, meta, layout);
        section.append(article);
      }
      wrap.append(section);
    }
    els.results.append(wrap);
  }

  function remarkNode(text, tokens) {
    const aside = document.createElement("aside");
    aside.className = "remark";
    const label = document.createElement("span");
    label.textContent = "Замечание к расшифровке";
    const p = document.createElement("p");
    p.append(highlight(text, tokens));
    aside.append(label, p);
    return aside;
  }

  function render() {
    const { tokens, filtered } = collect();
    visible = filtered.map((row) => row.photo);
    renderFilters();
    renderNotes(tokens);
    els.results.replaceChildren();
    const shown = filtered.length;
    const query = state.q.trim();
    els.count.textContent = query
      ? `Нашлось ${shown} из ${photos.length} по запросу «${query}».`
      : `${shown} ${photosWord(shown)}${shown === photos.length ? "" : " в этой подборке"}.`;
    if (!shown) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = els.notes.hidden ? SITE.emptyNone : SITE.emptyNotes;
      els.results.append(empty);
    } else if (state.view === "text") {
      renderText(tokens, filtered);
    } else {
      renderCards(tokens, filtered);
    }
    writeUrl(els.dialog.open && currentId ? `#p${currentId}` : "");
    document.title = query
      ? `Поиск: ${query} — ${SITE.heading.toLowerCase()}`
      : `${SITE.heading} — поиск по фотографиям`;
    if (els.dialog.open && currentId) renderViewer();
  }

  function transcript(photo) {
    const lines = [photo.title, metaLine(photo), "", photo.summary, "", "На изображении:"];
    for (const line of photo.board) lines.push(`– ${line}`);
    if (photo.formulas && photo.formulas.length) {
      lines.push("", "Коротко:", ...photo.formulas);
    }
    if (photo.remark) lines.push("", "Замечание к расшифровке:", photo.remark);
    return lines.join("\n");
  }

  function renderViewer() {
    const photo = photos.find((item) => item.id === currentId);
    if (!photo) return;
    const index = viewerList.findIndex((item) => item.id === photo.id);
    els.pos.textContent = index >= 0 ? `${index + 1} из ${viewerList.length}` : "";
    els.prev.disabled = index <= 0;
    els.next.disabled = index < 0 || index >= viewerList.length - 1;
    els.img.src = photo.file;
    els.img.alt = photo.title;
    const tokens = tokensOf(state.q);
    els.text.replaceChildren();

    const h = document.createElement("h2");
    h.id = "viewer-title";
    h.textContent = photo.title;
    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = metaLine(photo);
    const file = document.createElement("p");
    file.className = "file";
    file.textContent = photo.file.replace("photos/", "");
    const summary = document.createElement("p");
    summary.append(highlight(photo.summary, tokens));
    const h3 = document.createElement("h3");
    h3.textContent = "На изображении";
    const list = document.createElement("ul");
    list.className = "board";
    for (const line of photo.board) {
      const li = document.createElement("li");
      li.append(highlight(line, tokens));
      list.append(li);
    }
    els.text.append(h, meta, file, summary, h3, list);
    if (photo.remark) els.text.append(remarkNode(photo.remark, tokens));

    const lesson = lessonById[photo.lesson];
    const notesTitle = document.createElement("h3");
    notesTitle.textContent = "Заметки занятия";
    const notes = document.createElement("div");
    notes.className = "notes notes-inline";
    for (const note of lesson.notes) notes.append(noteNode(note, tokens));
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy";
    copy.textContent = "Скопировать текст";
    copy.addEventListener("click", () => copyText(transcript(photo), copy));
    const original = document.createElement("a");
    original.href = photo.file;
    original.target = "_blank";
    original.rel = "noopener";
    original.textContent = "Открыть снимок";
    const actions = document.createElement("p");
    actions.className = "viewer-actions";
    actions.append(copy, original);
    els.text.append(notesTitle, notes, actions);
  }

  async function copyText(text, buttonEl) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    buttonEl.textContent = "Скопировано";
    setTimeout(() => {
      buttonEl.textContent = "Скопировать текст";
    }, 1400);
  }

  function openPhoto(id, list) {
    const photo = photos.find((item) => item.id === id);
    if (!photo) return;
    currentId = id;
    viewerList = list && list.some((item) => item.id === id) ? list : photos.slice();
    lastFocus = document.activeElement;
    renderViewer();
    if (!els.dialog.open) els.dialog.showModal();
    writeUrl(`#p${id}`);
  }

  function step(delta) {
    const index = viewerList.findIndex((item) => item.id === currentId);
    const next = viewerList[index + delta];
    if (!next) return;
    currentId = next.id;
    renderViewer();
    writeUrl(`#p${currentId}`);
  }

  function closeViewer() {
    if (els.dialog.open) els.dialog.close();
  }

  els.results.addEventListener("click", (event) => {
    const opener = event.target.closest("[data-id]");
    if (!opener) return;
    openPhoto(opener.dataset.id, visible);
  });

  els.close.addEventListener("click", closeViewer);
  els.prev.addEventListener("click", () => step(-1));
  els.next.addEventListener("click", () => step(1));
  els.dialog.addEventListener("close", () => {
    currentId = null;
    writeUrl("");
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  });
  els.dialog.addEventListener("click", (event) => {
    if (event.target === els.dialog) closeViewer();
  });

  els.q.addEventListener("input", () => {
    state.q = els.q.value;
    render();
  });

  els.view.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-view]");
    if (!choice) return;
    state.view = choice.dataset.view;
    render();
  });

  els.reset.addEventListener("click", () => {
    state.q = "";
    state.lesson = "all";
    state.topic = "all";
    state.kind = "all";
    els.q.value = "";
    render();
    els.q.focus();
  });

  document.querySelector(".examples").addEventListener("click", (event) => {
    const example = event.target.closest("[data-example]");
    if (!example) return;
    state.q = example.dataset.example;
    state.lesson = "all";
    state.topic = "all";
    state.kind = "all";
    els.q.value = state.q;
    render();
    els.q.focus();
  });

  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (event.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
      event.preventDefault();
      els.q.focus();
      els.q.select();
    }
    if (!els.dialog.open) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    }
  });

  applySite();
  readUrl();
  const initialHash = location.hash;
  els.q.value = state.q;
  render();
  const hash = initialHash.match(/^#p(\d+)$/);
  if (hash) {
    const id = String(parseInt(hash[1], 10)).padStart(2, "0");
    openPhoto(id, visible.some((photo) => photo.id === id) ? visible : photos);
  }
})();
