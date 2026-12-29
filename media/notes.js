// The Notes section. Shows the notes the extension sends and reports what the user does.
(function () {
  const vscode = acquireVsCodeApi();
  const COLORS = ["yellow", "green", "cyan", "pink", "purple"];
  const ICONS = {
    color: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/></svg>',
    remove: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.7 7v4M9.3 7v4"/></svg>'
  };
  const list = document.getElementById("notes");
  const search = document.getElementById("search");
  const empty = document.getElementById("empty");
  const tabs = { here: document.getElementById("tab-here"), all: document.getElementById("tab-all") };
  const cards = new Map();
  const headings = new Map();
  const saved = vscode.getState() ?? {};
  let tab = saved.tab === "all" ? "all" : "here";
  let content = { here: [], all: [], count: 0 };

  function element(tag, className, label) {
    const created = document.createElement(tag);
    created.className = className;
    if (label) {
      created.title = label;
      created.setAttribute("aria-label", label);
    }
    return created;
  }

  function fit(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = textarea.scrollHeight + "px";
  }

  function createCard(id) {
    const card = element("section", "card");
    card.setAttribute("role", "group");
    const head = element("div", "head");
    const title = element("button", "title");
    const color = element("button", "tool", "Change color");
    const remove = element("button", "tool", "Delete note");
    const text = element("textarea", "text");
    const colors = element("div", "colors");
    const attach = element("button", "attach", "Attach to the member or line at the cursor");
    color.innerHTML = ICONS.color;
    remove.innerHTML = ICONS.remove;
    color.setAttribute("aria-expanded", "false");
    text.rows = 1;
    text.placeholder = "Write a note";
    colors.hidden = true;
    attach.textContent = "Attach Here";
    for (const name of COLORS) {
      const swatch = element("button", "swatch " + name, name[0].toUpperCase() + name.slice(1));
      swatch.addEventListener("click", function choose() {
        vscode.postMessage({ type: "color", id: id, color: name });
        toggleColors();
        color.focus();
      });
      colors.append(swatch);
    }
    function toggleColors() {
      colors.hidden = !colors.hidden;
      color.setAttribute("aria-expanded", String(!colors.hidden));
    }
    color.addEventListener("click", function open() {
      toggleColors();
      colors.querySelector('[aria-pressed="true"]')?.focus();
    });
    colors.addEventListener("keydown", function close(event) {
      if (event.key === "Escape") {
        toggleColors();
        color.focus();
      }
    });
    title.addEventListener("click", function open() { vscode.postMessage({ type: "goTo", id: id }); });
    remove.addEventListener("click", function removeNote() { vscode.postMessage({ type: "remove", id: id }); });
    attach.addEventListener("click", function attachNote() { vscode.postMessage({ type: "attach", id: id }); });
    text.addEventListener("input", function changed() {
      fit(text);
      vscode.postMessage({ type: "text", id: id, text: text.value });
    });
    text.addEventListener("blur", function left() {
      // Losing focus to another window isn't leaving the note.
      if (document.hasFocus()) {
        vscode.postMessage({ type: "leave", id: id });
      }
    });
    head.append(title, color, remove);
    card.append(head, colors, text, attach);
    return { card: card, title: title, text: text, colors: colors, attach: attach };
  }

  function updateCard(note) {
    let parts = cards.get(note.id);
    if (!parts) {
      parts = createCard(note.id);
      cards.set(note.id, parts);
    }
    parts.card.classList.remove(...COLORS);
    parts.card.classList.add(note.color);
    parts.card.setAttribute("aria-label", note.title);
    parts.title.textContent = note.title;
    parts.title.title = note.canOpen ? "Go to " + note.title : "";
    parts.title.disabled = !note.canOpen;
    parts.text.setAttribute("aria-label", "Note on " + note.title);
    parts.attach.hidden = !note.unattached;
    for (const swatch of parts.colors.children) {
      swatch.setAttribute("aria-pressed", String(swatch.classList.contains(note.color)));
    }
    // The text being typed is newer than what the extension sent.
    if (!(document.hasFocus() && document.activeElement === parts.text) && parts.text.value !== note.text) {
      parts.text.value = note.text;
    }
    return parts.card;
  }

  function headingFor(title) {
    let heading = headings.get(title);
    if (!heading) {
      heading = document.createElement("h2");
      heading.textContent = title;
      headings.set(title, heading);
    }
    return heading;
  }

  function matches(group, note) {
    const words = search.value.toLowerCase().split(/\s+/);
    const text = (group.title + " " + note.title + " " + note.text).toLowerCase();
    return words.every(function found(word) { return text.includes(word); });
  }

  function show() {
    const shown = [];
    for (const group of content[tab]) {
      const notes = tab === "all"
        ? group.cards.filter(function keep(note) { return matches(group, note); })
        : group.cards;
      if (notes.length > 0) {
        if (group.title) {
          shown.push(headingFor(group.title));
        }
        shown.push(...notes.map(updateCard));
      }
    }
    place(shown);
    for (const { text } of cards.values()) {
      if (text.isConnected) {
        fit(text);
      }
    }
    for (const name of ["here", "all"]) {
      tabs[name].setAttribute("aria-selected", String(tab === name));
      tabs[name].tabIndex = tab === name ? 0 : -1;
    }
    list.setAttribute("aria-labelledby", tabs[tab].id);
    tabs.all.textContent = content.count > 0 ? "All (" + content.count + ")" : "All";
    search.hidden = tab !== "all" || content.count === 0;
    empty.hidden = shown.length > 0;
    empty.querySelector("p").textContent = tab === "all" && content.count > 0
      ? "No notes match your search."
      : content.count > 0 ? "No notes for this file or the project." : "No notes yet. Add one here, or right-click in the editor or on the map.";
    tabs.here.addEventListener("keydown", onTabKey);
  tabs.all.addEventListener("keydown", onTabKey);
  document.getElementById("add").hidden = tab === "all" && content.count > 0;
  }

  // Leaves cards that are already in the right order alone, because moving one takes away its focus.
  function place(shown) {
    if (shown.length === list.children.length && shown.every(function same(item, i) { return item === list.children[i]; })) {
      return;
    }
    const keep = new Set(shown);
    const focused = document.activeElement?.closest(".card");
    const position = [...list.children].indexOf(focused);
    for (const child of [...list.children]) {
      if (!keep.has(child)) {
        child.remove();
      }
    }
    const active = shown.indexOf(focused);
    for (let i = 0; i < active; i++) {
      list.insertBefore(shown[i], shown[active]);
    }
    for (let i = active + 1; i < shown.length; i++) {
      list.append(shown[i]);
    }
    if (focused && active < 0 && document.hasFocus()) {
      focusNear(position);
    }
  }

  /** Keeps the keyboard in the list after the focused note is deleted. */
  function focusNear(position) {
    const left = [...list.querySelectorAll(".card")];
    const after = left.find(function isAfter(card) { return [...list.children].indexOf(card) >= position; });
    const next = after ?? left.at(-1);
    (next ? next.querySelector("textarea") : tabs[tab]).focus();
  }

  function onTabKey(event) {
    const next = { ArrowLeft: "here", Home: "here", ArrowRight: "all", End: "all" }[event.key];
    if (next) {
      event.preventDefault();
      choose(next);
      tabs[next].focus();
    }
  }

  function choose(name) {
    tab = name;
    vscode.setState({ tab: tab, search: search.value });
    show();
  }

  function focusNote(id) {
    const isShown = content[tab].some(function has(group) { return group.cards.some(function same(note) { return note.id === id; }); });
    if (!isShown || (tab === "all" && search.value)) {
      search.value = "";
      choose(isShown ? tab : "all");
    }
    const parts = cards.get(id);
    parts?.card.scrollIntoView({ block: "nearest" });
    parts?.text.focus();
  }

  search.value = saved.search ?? "";
  search.addEventListener("input", function searchChanged() { choose(tab); });
  tabs.here.addEventListener("click", function showHere() { choose("here"); });
  tabs.all.addEventListener("click", function showAll() { choose("all"); });
  document.getElementById("add").addEventListener("click", function add() { vscode.postMessage({ type: "add" }); });
  window.addEventListener("resize", show);
  window.addEventListener("message", function received(event) {
    const first = content.here[0]?.cards[0]?.id;
    content = event.data;
    show();
    if (tab === "here" && first !== content.here[0]?.cards[0]?.id && !document.hasFocus()) {
      window.scrollTo(0, 0);
    }
    if (content.focus) {
      focusNote(content.focus);
    }
  });
  show();
  vscode.postMessage({ type: "ready" });
})();
