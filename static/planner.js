"use strict";

const $ = (selector) => document.querySelector(selector);
const today = new Date();
const state = { exams: [], tasks: [], week: 0, day: null, filter: "all", ready: false };
const displays = { overview: "Overview", exams: "Exams", tasks: "Study tasks" };
const dialog = $("#editor");
const form = $("#editor-form");
let editor;
let saving = false;

function dateKey(day) {
  const pad = (number) => String(number).padStart(2, "0");
  return [String(day.getFullYear()).padStart(4, "0"), pad(day.getMonth() + 1), pad(day.getDate())].join("-");
}

function offsetDay(day, offset) {
  const result = new Date(day);
  result.setDate(result.getDate() + offset);
  return result;
}

function dateFromKey(key) {
  return new Date(key + "T12:00:00");
}

function formatDate(value, options = { month: "short", day: "numeric" }) {
  return new Intl.DateTimeFormat("en-CA", options).format(
    typeof value === "string" ? dateFromKey(value) : value
  );
}

function countdown(key) {
  const days = Math.round((Date.parse(key) - Date.parse(dateKey(today))) / 86400000);
  if (days === 0) return "Today";
  if (days < 0) return "Past exam";
  return days === 1 ? "1 day left" : days + " days left";
}

function duration(minutes) {
  if (minutes < 60) return minutes + "m";
  const leftover = minutes % 60;
  return Math.floor(minutes / 60) + "h" + (leftover ? " " + leftover + "m" : "");
}

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function button(label, callback, ariaLabel) {
  const element = node("button", "text-button", label);
  element.type = "button";
  if (ariaLabel) element.setAttribute("aria-label", ariaLabel);
  element.addEventListener("click", callback);
  return element;
}

async function api(path, method = "GET", data) {
  const options = { method };
  if (data !== undefined) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch("/api/" + path, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Something went wrong.");
  return result;
}

function notice(message, error = false) {
  const element = $("#notice");
  element.textContent = message;
  element.classList.toggle("error", error);
  element.hidden = !message;
}

async function refresh() {
  Object.assign(state, await api("planner"), { ready: true });
  render();
}

async function refreshAfterChange(message) {
  try {
    await refresh();
    notice(message);
  } catch {
    notice("Change saved. Reload the page to refresh the planner.", true);
  }
}

function renderSummary() {
  const upcoming = state.exams.filter((exam) => exam.exam_date >= dateKey(today));
  const next = upcoming[0];
  const action = $("#hero-action");
  $("#exam-count").textContent = upcoming.length;
  $("#time-left").textContent = duration(state.tasks.reduce(
    (minutes, task) => minutes + (task.done ? 0 : task.minutes), 0
  ));
  $("#task-count").textContent = state.tasks.filter((task) => task.done).length + " / " + state.tasks.length;
  $("#hero-title").textContent = next ? next.title : "Your exam prep starts here";
  $("#hero-detail").textContent = next
    ? [next.course, formatDate(next.exam_date), countdown(next.exam_date)].join(" · ")
    : "Add an exam to see your countdown and plan what to study.";
  action.dataset.add = next ? "task" : "exam";
  action.dataset.exam = next ? next.id : "";
  action.replaceChildren(document.createTextNode(next ? "Plan a study task " : "Add an exam "));
  const arrow = node("span", "", "↗");
  arrow.setAttribute("aria-hidden", "true");
  action.append(arrow);
}

function renderWeek() {
  const weekday = (today.getDay() + 6) % 7;
  const first = offsetDay(today, state.week * 7 - weekday);
  $("#week-range").textContent = formatDate(first) + " – " + formatDate(offsetDay(first, 6));
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = offsetDay(first, index);
    const key = dateKey(day);
    const hasTasks = state.tasks.some((task) => task.study_date === key);
    const hasExam = state.exams.some((exam) => exam.exam_date === key);
    const control = node("button", "day");
    control.type = "button";
    control.classList.toggle("today", key === dateKey(today));
    control.classList.toggle("has-items", hasTasks || hasExam);
    control.setAttribute("aria-pressed", state.day === key);
    control.setAttribute("aria-label", formatDate(day, { dateStyle: "full" }) +
      (hasTasks ? ", study tasks scheduled" : "") + (hasExam ? ", exam scheduled" : ""));
    if (key === dateKey(today)) control.setAttribute("aria-current", "date");
    control.append(
      node("small", "", formatDate(day, { weekday: "short" })),
      node("strong", "", day.getDate()),
      node("span", "dot")
    );
    control.addEventListener("click", () => {
      state.day = state.day === key ? null : key;
      renderWeek();
      renderTasks();
      $("#days").children[index].focus();
    });
    return control;
  });
  $("#days").replaceChildren(...days);
}

function renderExams() {
  const list = $("#exam-list");
  if (!state.exams.length) {
    list.replaceChildren(node("p", "empty", "Add an exam and track your study progress here."));
    if (state.ready) list.append(button("Try sample plan", loadExamples));
    return;
  }
  list.replaceChildren(...state.exams.map((exam) => {
    const article = node("article", "exam");
    const top = node("div", "exam-top");
    const meta = node("p", "meta");
    const tasks = state.tasks.filter((task) => task.exam_id === exam.id);
    const completed = tasks.filter((task) => task.done).length;
    const progress = node("progress");
    progress.max = tasks.length || 1;
    progress.value = completed;
    progress.setAttribute("aria-label", "Study progress for " + exam.title);
    top.append(node("span", "tag", exam.course),
      button("Edit", () => openEditor("exam", exam), "Edit " + exam.title));
    meta.append(node("span", "", formatDate(exam.exam_date, { dateStyle: "medium" })),
      node("span", "exam-countdown", countdown(exam.exam_date)));
    article.append(top, node("h3", "", exam.title), meta, progress,
      node("p", "meta", completed + " of " + tasks.length + " tasks complete"));
    return article;
  }));
}

function renderTasks() {
  const list = $("#task-list");
  $("#task-label").textContent = state.day
    ? "Tasks for " + formatDate(state.day, { weekday: "short", month: "short", day: "numeric" })
    : "Study tasks";
  $("#all-dates").hidden = !state.day;
  document.querySelectorAll("[data-filter]").forEach((control) => {
    control.setAttribute("aria-pressed", state.filter === control.dataset.filter);
  });
  const tasks = state.tasks.filter((task) =>
    (!state.day || task.study_date === state.day) &&
    (state.filter === "all" || Boolean(task.done) === (state.filter === "done"))
  );
  if (!tasks.length) {
    list.replaceChildren(node("p", "empty", state.day || state.filter !== "all"
      ? "No tasks match this view."
      : "Add a study task to plan what you’ll work on and when."));
    return;
  }
  const courses = new Map(state.exams.map((exam) => [exam.id, exam.course]));
  list.replaceChildren(...tasks.map((task) => {
    const row = node("article", "task");
    const checkbox = node("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(task.done);
    checkbox.dataset.task = task.id;
    checkbox.setAttribute("aria-label", "Complete " + task.title);
    checkbox.addEventListener("change", () => setDone(task, checkbox));
    const main = node("div");
    const meta = node("p", "meta");
    meta.append(node("span", "tag", courses.get(task.exam_id)),
      node("span", "", formatDate(task.study_date)),
      node("span", "", duration(task.minutes)),
      node("span", "tag " + task.priority, task.priority[0].toUpperCase() + task.priority.slice(1)));
    main.append(node("h3", "task-name", task.title), meta);
    row.append(checkbox, main, button("Edit", () => openEditor("task", task), "Edit " + task.title));
    return row;
  }));
}

function render() {
  const requested = location.hash.slice(1);
  const view = Object.hasOwn(displays, requested) ? requested : "overview";
  $("#page-title").textContent = displays[view];
  document.querySelectorAll("[data-view]").forEach((link) => {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  $("#hero").hidden = view !== "overview";
  $("#stats").hidden = view !== "overview";
  $("#calendar").hidden = view !== "overview";
  $("#study-column").hidden = view === "exams";
  $("#exam-panel").hidden = view === "tasks";
  $("#boards").classList.toggle("single", view !== "overview");
  renderSummary();
  renderWeek();
  renderTasks();
  renderExams();
}

async function setDone(task, checkbox) {
  checkbox.disabled = true;
  try {
    await api("tasks/" + task.id, "PATCH", { done: checkbox.checked });
    await refreshAfterChange(checkbox.checked ? "Task completed." : "Task reopened.");
    document.querySelector('[data-task="' + task.id + '"]')?.focus();
  } catch (error) {
    checkbox.checked = Boolean(task.done);
    notice(error.message, true);
  } finally {
    checkbox.disabled = false;
  }
}

async function loadExamples(event) {
  event.currentTarget.disabled = true;
  try {
    await api("examples", "POST", { today: dateKey(today) });
    await refreshAfterChange("Sample plan added.");
  } catch (error) {
    notice(error.message, true);
  } finally {
    event.target.disabled = false;
  }
}

function openEditor(kind, item = null, examId = null) {
  if (!state.ready) {
    notice("Reload the page to connect to the planner.", true);
    return;
  }
  if (kind === "task" && !state.exams.length) {
    notice("Add an exam before planning a study task.");
    openEditor("exam");
    return;
  }
  editor = { kind, item };
  $("#editor-title").textContent = (item ? "Edit " : "Add ") + (kind === "task" ? "study task" : "exam");
  $("#form-error").hidden = true;
  $("#delete-item").hidden = !item;
  $("#form-fields").replaceChildren($("#" + kind + "-fields").content.cloneNode(true));
  if (kind === "task") {
    const select = form.elements.exam_id;
    select.replaceChildren(...state.exams.map((exam) =>
      new Option(exam.course + " · " + exam.title, exam.id)));
    if (examId) select.value = examId;
    form.elements.study_date.value = state.day || dateKey(today);
    form.elements.minutes.value = 30;
    form.elements.priority.value = "medium";
  } else {
    form.elements.exam_date.value = dateKey(today);
  }
  if (item) {
    for (const [key, value] of Object.entries(item)) {
      const field = form.elements.namedItem(key);
      if (field) field.value = value;
    }
  }
  dialog.showModal();
  form.elements[kind === "task" ? "title" : "course"].focus();
}

async function saveEditor(deleting = false) {
  if (saving) return;
  const { item, kind } = editor;
  const path = kind + "s" + (item ? "/" + item.id : "");
  const data = deleting ? {} : Object.fromEntries(new FormData(form));
  if (!deleting && kind === "task") {
    data.exam_id = Number(data.exam_id);
    data.minutes = Number(data.minutes);
  }
  saving = true;
  const controls = dialog.querySelectorAll("button");
  controls.forEach((control) => { control.disabled = true; });
  $("#form-error").hidden = true;
  try {
    await api(path, deleting ? "DELETE" : item ? "PATCH" : "POST", data);
    dialog.close();
    const label = kind === "exam" ? "Exam" : "Task";
    await refreshAfterChange(label + (deleting ? " deleted." : item ? " updated." : " added."));
  } catch (error) {
    $("#form-error").textContent = error.message;
    $("#form-error").hidden = false;
  } finally {
    saving = false;
    controls.forEach((control) => { control.disabled = false; });
  }
}

document.querySelectorAll("[data-add]").forEach((control) => {
  control.addEventListener("click", () => openEditor(control.dataset.add, null, control.dataset.exam));
});
document.querySelectorAll("[data-filter]").forEach((control) => {
  control.addEventListener("click", () => {
    state.filter = control.dataset.filter;
    renderTasks();
  });
});
$("#all-dates").addEventListener("click", () => {
  state.day = null;
  renderWeek();
  renderTasks();
  $("#task-filters button[aria-pressed='true']").focus();
});
$("#previous-week").addEventListener("click", () => { state.week--; renderWeek(); });
$("#next-week").addEventListener("click", () => { state.week++; renderWeek(); });
$("#editor").addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
$("#close-editor").addEventListener("click", () => dialog.close());
$("#cancel-editor").addEventListener("click", () => dialog.close());
$("#delete-item").addEventListener("click", () => {
  const message = editor.kind === "exam"
    ? "Delete this exam and all of its study tasks?"
    : "Delete this study task?";
  if (window.confirm(message)) saveEditor(true);
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  saveEditor();
});
window.addEventListener("hashchange", () => {
  if (location.hash === "#tasks") state.day = null;
  render();
});
$("#current-date").textContent = formatDate(today, { dateStyle: "full" });
render();
refresh().catch(() => notice("Couldn’t load the planner. Check that the Python server is running, then reload.", true));
