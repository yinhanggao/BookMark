"use strict";

const folderPanel = document.querySelector("#folder-panel");
let panelFolderId = null;
const expandedFolders = new Set();
const bookmarkGrid = document.querySelector("#bookmark-grid");
const statusMessage = document.querySelector("#status-message");
const viewSettingsButton = document.querySelector("#view-settings-button");
const viewSettingsPanel = document.querySelector("#view-settings");
const bookmarkEditor = document.querySelector("#bookmark-editor");
const bookmarkEditorForm = document.querySelector("#bookmark-editor-form");
const bookmarkTitleInput = document.querySelector("#bookmark-title-input");
const bookmarkUrlField = document.querySelector("#bookmark-url-field");
const bookmarkUrlInput = document.querySelector("#bookmark-url-input");
const bookmarkEditorError = document.querySelector("#bookmark-editor-error");
const bookmarkEditorSaveButton = document.querySelector("#bookmark-editor-save");
const bookmarkEditorCancelButton = document.querySelector("#bookmark-editor-cancel");
const bookmarkActionMenu = document.querySelector("#bookmark-action-menu");
const bookmarkActionEditButton = document.querySelector("#bookmark-action-edit");
const bookmarkActionMoveButton = document.querySelector("#bookmark-action-move");
const bookmarkActionDeleteButton = document.querySelector("#bookmark-action-delete");
const bookmarkMoveDialog = document.querySelector("#bookmark-move-dialog");
const bookmarkMoveForm = document.querySelector("#bookmark-move-form");
const bookmarkMoveFolderSelect = document.querySelector("#bookmark-move-folder");
const bookmarkMoveError = document.querySelector("#bookmark-move-error");
const bookmarkMoveConfirmButton = document.querySelector("#bookmark-move-confirm");
const bookmarkMoveCancelButton = document.querySelector("#bookmark-move-cancel");

let selectedFolder = null;
let bookmarkHomeFolder = null;
let folderParents = new Map();
let foldersById = new Map();
const DEFAULT_VIEW_SETTINGS = {
  sortBy: "original",
  displayMode: "list",
  showIcon: true,
  showTitle: true
};
let viewSettings = { ...DEFAULT_VIEW_SETTINGS };
let viewSettingsByFolder = {};
let legacyViewSettings = { ...DEFAULT_VIEW_SETTINGS };
let activeSettingsKey = "root";
let folderOpenFeedbackTimer = 0;
let isBookmarkMutationPending = false;
const addBookmarkButton = document.querySelector("#bookmark-action-add");
const addFolderButton = document.querySelector("#bookmark-action-folder");
const copyUrlButton = document.querySelector("#bookmark-action-copy");
const createLocation = document.querySelector("#create-location");
let menuParent = null;
let createParentId = null;
let activeEditNodeId = null;
let activeContextNode = null;
let activeMoveNodeId = null;

const SORT_OPTIONS = ["original", "title-asc", "date-desc"];
const DISPLAY_MODES = ["list", "cards"];
const MORANDI_COLORS = [
  "#B3C5CC", "#A9C2BE", "#B8C6B5", "#C7C9B4",
  "#D9CDBA", "#D6C1B4", "#D6BDBD", "#CAB9C4",
  "#C3BFD2", "#B6BFD1", "#BFC7C8", "#CCC5BE"
];
const EMOJI_ONLY_PATTERN = /^(?=.*[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3])[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3#*0-9\u{E0020}-\u{E007F}]+$/u;

function setRandomBackground() {
  const color = MORANDI_COLORS[Math.floor(Math.random() * MORANDI_COLORS.length)];
  document.documentElement.style.backgroundColor = color;
  document.querySelector('meta[name="theme-color"]').content = color;
}

function getNodeTitle(node) {
  if (node.folderType === "bookmarks-bar") {
    return "書籤列";
  }
  if (node.folderType === "other") {
    return "其他書籤";
  }
  if (node.folderType === "mobile") {
    return "行動書籤";
  }
  return node.title || (node.url ? "" : "未命名資料夾");
}

function getFolderEmoji(title) {
  const trimmedTitle = title.trim();
  return EMOJI_ONLY_PATTERN.test(trimmedTitle) ? trimmedTitle : null;
}

function collectFolders(folder, parents, folders, parentFolder = null) {
  parents.set(folder.id, parentFolder);
  folders.set(folder.id, folder);

  for (const child of folder.children || []) {
    if (!child.url) {
      collectFolders(child, parents, folders, folder);
    }
  }
}

function isEditableBookmarkNode(node) {
  return Boolean(node && node.parentId && !node.unmodifiable) &&
    !["bookmarks-bar", "other", "mobile"].includes(node.folderType);
}

function closeBookmarkActionMenu() {
  menuParent = null;
  bookmarkActionMenu.hidden = true;
  activeContextNode = null;
}

function showBookmarkActionMenu(node, x, y, parent = null) {
  if (node && !isEditableBookmarkNode(node)) {
    return;
  }

  activeContextNode = node;
  menuParent = parent || (node.url ? foldersById.get(node.parentId) : node);
  addBookmarkButton.hidden = addFolderButton.hidden = Boolean(node?.url);
  copyUrlButton.hidden = !node?.url;
  bookmarkActionEditButton.hidden = bookmarkActionMoveButton.hidden = bookmarkActionDeleteButton.hidden = !node;
  setViewSettingsOpen(false);
  bookmarkActionMenu.hidden = false;
  const bounds = bookmarkActionMenu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x + 10, window.innerWidth - bounds.width - 8));
  const top = y + bounds.height + 18 <= window.innerHeight
    ? y + 10
    : Math.max(8, y - bounds.height - 10);
  bookmarkActionMenu.style.left = `${left}px`;
  bookmarkActionMenu.style.top = `${top}px`;
  (node?.url ? copyUrlButton : addBookmarkButton).focus();
}

function collectFolderBookmarks(folder, bookmarks = []) {
  for (const child of folder.children || []) {
    if (child.url) {
      bookmarks.push(child);
    } else {
      collectFolderBookmarks(child, bookmarks);
    }
  }
  return bookmarks;
}

function createBackgroundTab(url) {
  return new Promise((resolve, reject) => {
    chrome.tabs.create({ url, active: false }, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
      } else {
        resolve();
      }
    });
  });
}

async function openFolderBookmarks(folder) {
  const bookmarks = collectFolderBookmarks(folder);
  if (!bookmarks.length) {
    showFolderOpenFeedback("此資料夾沒有書籤");
    return;
  }

  let failedCount = 0;
  for (const bookmark of bookmarks) {
    try {
      await createBackgroundTab(bookmark.url);
    } catch (error) {
      failedCount += 1;
      console.error(`無法開啟書籤：${bookmark.url}`, error);
    }
  }

  if (failedCount) {
    showFolderOpenFeedback("部分書籤無法開啟");
  } else {
    showFolderOpenFeedback("資料夾內的書籤已在背景開啟");
  }
}

function sortItems(items, settings) {
  const sortedItems = [...items];
  if (settings.sortBy === "title-asc") {
    sortedItems.sort((left, right) => getNodeTitle(left).localeCompare(getNodeTitle(right), "zh-Hant", {
      sensitivity: "base",
      numeric: true
    }));
  } else if (settings.sortBy === "date-desc") {
    sortedItems.sort((left, right) => {
      return (right.dateAdded || 0) - (left.dateAdded || 0) ||
        getNodeTitle(left).localeCompare(getNodeTitle(right), "zh-Hant", { sensitivity: "base" });
    });
  }
  return sortedItems;
}

function syncViewSettingsControls() {
  document.querySelectorAll('input[name="sort-by"]').forEach((input) => {
    input.checked = input.value === viewSettings.sortBy;
  });
  document.querySelectorAll('input[name="display-mode"]').forEach((input) => {
    input.checked = input.value === viewSettings.displayMode;
  });
  document.querySelector("#show-icon").checked = viewSettings.showIcon;
  document.querySelector("#show-title").checked = viewSettings.showTitle;
}

function normalizeViewSettings(value) {
  const stored = value && typeof value === "object" ? value : {};
  return {
    sortBy: SORT_OPTIONS.includes(stored.sortBy) ? stored.sortBy : "original",
    displayMode: DISPLAY_MODES.includes(stored.displayMode) ? stored.displayMode : "list",
    showIcon: typeof stored.showIcon === "boolean" ? stored.showIcon : true,
    showTitle: typeof stored.showTitle === "boolean" ? stored.showTitle : true
  };
}

function normalizeFolderSettings(value) {
  const settings = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return settings;
  }
  for (const [folderId, folderSettings] of Object.entries(value)) {
    settings[folderId] = normalizeViewSettings(folderSettings);
  }
  return settings;
}

function getSettingsKey() {
  return selectedFolder ? String(selectedFolder.id) : "root";
}

function folderSettings(folder) {
  if (!folder) return DEFAULT_VIEW_SETTINGS;
  return viewSettingsByFolder[folder.id] || {
    ...legacyViewSettings,
    displayMode: folder === bookmarkHomeFolder ? "cards" : "list"
  };
}

function loadCurrentFolderSettings() {
  activeSettingsKey = getSettingsKey();
  viewSettings = { ...folderSettings(selectedFolder) };
  syncViewSettingsControls();
}

function saveViewSettings() {
  const selectedSort = document.querySelector('input[name="sort-by"]:checked');
  const selectedMode = document.querySelector('input[name="display-mode"]:checked');
  viewSettings = {
    sortBy: selectedSort.value,
    displayMode: selectedMode.value,
    showIcon: document.querySelector("#show-icon").checked,
    showTitle: document.querySelector("#show-title").checked
  };
  viewSettingsByFolder[activeSettingsKey] = { ...viewSettings };
  renderContents();

  chrome.storage.local.set({ bookmarkViewSettingsByFolder: viewSettingsByFolder }, () => {
    const error = chrome.runtime.lastError;
    if (error) {
      showFolderOpenFeedback(`無法儲存檢視設定：${error.message}`);
    }
  });
}

function setViewSettingsOpen(isOpen) {
  viewSettingsPanel.hidden = !isOpen;
  viewSettingsButton.setAttribute("aria-expanded", String(isOpen));
}

function createCardCopy(title, settings) {
  const copy = document.createElement("span");
  copy.className = "card-copy";

  if ((settings.showTitle || !settings.showIcon) && title) {
    const titleElement = document.createElement("span");
    titleElement.className = "card-title";
    titleElement.title = title;

    const titleText = document.createElement("span");
    titleText.className = "card-title-text";
    titleText.textContent = title;
    titleElement.append(titleText);

    titleElement.addEventListener("mouseenter", () => {
      const overflow = titleText.scrollWidth - titleElement.clientWidth;
      if (overflow > 0) {
        titleElement.style.setProperty("--title-overflow", `${-overflow}px`);
        titleElement.classList.add("is-marquee");
      }
    });
    titleElement.addEventListener("mouseleave", () => {
      titleElement.classList.remove("is-marquee");
      titleElement.style.removeProperty("--title-overflow");
    });
    copy.append(titleElement);
  }

  return copy.childElementCount ? copy : null;
}

function createFolderCard(folder, settings, expanded) {
  const title = getNodeTitle(folder);
  const folderEmoji = getFolderEmoji(title);
  const card = document.createElement("button");
  card.type = "button";
  card.className = "bookmark-card folder-card";
  card.setAttribute("aria-label", `資料夾：${title}`);
  card.setAttribute("aria-expanded", String(expanded));
  card.title = title;

  const icon = document.createElement("span");
  icon.className = "card-icon folder-icon";
  icon.setAttribute("aria-hidden", "true");
  const folderSymbol = document.createElement("span");
  folderSymbol.className = "folder-symbol";
  folderSymbol.textContent = "📁";
  icon.append(folderSymbol);
  if (folderEmoji) {
    const emojiBadge = document.createElement("span");
    emojiBadge.className = "folder-emoji";
    emojiBadge.textContent = folderEmoji;
    icon.append(emojiBadge);
  }

  card.append(icon);
  const copy = createCardCopy(folderEmoji && settings.showIcon ? "" : title, settings);
  if (copy) {
    card.append(copy);
  } else {
    card.classList.add("icon-only");
  }
  card.addEventListener("click", (event) => {
    if (event.button === 0 && !isBookmarkMutationPending) toggleFolder(folder, card);
  });
  card.addEventListener("auxclick", (event) => {
    if (event.button !== 1) {
      return;
    }
    event.preventDefault();
    void openFolderBookmarks(folder);
  });
  return card;
}

const itemNodes = new WeakMap();
let dragSource = null;
let dropMarker = null;

function clearDropMarker() {
  if (dropMarker) delete dropMarker.dataset.drop;
  dropMarker = null;
}

function endDrag() {
  clearDropMarker();
  dragSource = null;
  resumeBookmarkSync();
}

document.addEventListener("dragstart", event => {
  const row = event.target.closest(".bookmark-item");
  const node = itemNodes.get(row);
  if (!node) return;
  if (isBookmarkMutationPending || !isEditableBookmarkNode(node)) {
    event.preventDefault();
    return;
  }
  closeBookmarkActionMenu();
  setViewSettingsOpen(false);
  dragSource = node;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-bookmark-item", node.id);
});

function getDropPlan(event) {
  const row = event.target.closest(".bookmark-item");
  const target = itemNodes.get(row);
  const source = dragSource;
  if (!source || isBookmarkMutationPending || target === source || target?.unmodifiable) return null;
  const grid = event.target.closest(".bookmark-grid");
  let parent = grid ? foldersById.get(grid.dataset.folderId)
    : event.target.closest("#folder-panel") ? foldersById.get(panelFolderId)
    : event.target.closest(".bookmark-scroll") ? bookmarkHomeFolder : null;
  if (!parent) return null;

  let marker = grid || event.target.closest("#folder-panel, .bookmark-scroll");
  let side = "inside";
  let index;
  if (target) {
    marker = row.querySelector(".bookmark-card");
    const bounds = marker.getBoundingClientRect();
    const list = grid.dataset.displayMode === "list";
    const fraction = list ? (event.clientY - bounds.top) / bounds.height
      : (event.clientX - bounds.left) / bounds.width;
    if (!target.url && fraction >= 0.25 && fraction <= 0.75) {
      parent = target;
    } else {
      if (folderSettings(parent).sortBy !== "original") return null;
      const items = parent.children;
      const after = fraction >= 0.5;
      index = items.indexOf(target) + Number(after);
      side = list ? (after ? "bottom" : "top") : (after ? "right" : "left");
    }
  }
  if (parent.unmodifiable) return null;
  for (let ancestor = parent; ancestor; ancestor = folderParents.get(ancestor.id)) {
    if (ancestor.id === source.id) return null;
  }
  if (source.parentId === parent.id) {
    if (index === undefined) return null;
    const from = parent.children.indexOf(source);
    if (index === from || index === from + 1) return null;
  }
  return { parent, index, marker, side };
}

document.addEventListener("dragover", event => {
  if (!dragSource) return;
  event.preventDefault();
  const plan = getDropPlan(event);
  event.dataTransfer.dropEffect = plan ? "move" : "none";
  if (dropMarker !== plan?.marker) clearDropMarker();
  if (plan) {
    dropMarker = plan.marker;
    dropMarker.dataset.drop = plan.side;
  }
});

document.addEventListener("dragleave", event => {
  if (dropMarker && !dropMarker.contains(event.relatedTarget)) clearDropMarker();
});
document.addEventListener("dragend", endDrag);

document.addEventListener("drop", async event => {
  if (!dragSource) return;
  event.preventDefault();
  const source = dragSource;
  const plan = getDropPlan(event);
  endDrag();
  if (!plan) return;
  const { parent, index } = plan;

  isBookmarkMutationPending = true;
  updateViewSettingsButton();
  let warning = "";
  try {
    const destination = { parentId: parent.id };
    if (index !== undefined) destination.index = index;
    const [current] = await chrome.bookmarks.get(source.id);
    if (current.parentId !== source.parentId || syncPending) {
      warning = "書籤已變動，請確認位置後重新拖曳。";
    } else {
      await chrome.bookmarks.move(source.id, destination);
    }
  } catch (error) {
    warning = `移動失敗：${error.message}`;
  } finally {
    isBookmarkMutationPending = false;
    refreshBookmarkTree(() => {
      if (warning) showFolderOpenFeedback(warning);
    });
  }
});

function createBookmarkItem(node, settings, expanded) {
  const item = document.createElement("div");
  item.className = "bookmark-item";
  item.dataset.bookmarkId = String(node.id);
  const card = node.url ? createBookmarkCard(node, settings) : createFolderCard(node, settings, expanded);
  card.draggable = isEditableBookmarkNode(node);
  itemNodes.set(item, node);
  item.append(card);
  return item;
}

function isWebUrl(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function createBookmarkCard(bookmark, settings) {
  const card = document.createElement(isWebUrl(bookmark.url) ? "a" : "div");
  card.className = "bookmark-card";
  card.title = bookmark.title || "未命名書籤";
  if (card instanceof HTMLAnchorElement) {
    card.href = bookmark.url;
    card.setAttribute("aria-label", `開啟書籤：${bookmark.title || "未命名書籤"}`);
  } else {
    card.setAttribute("aria-label", `${bookmark.title}（不支援此網址類型）`);
    card.title = "為了安全起見，僅支援開啟 http 和 https 網址";
  }

  const icon = document.createElement("span");
  icon.className = "card-icon";
  icon.setAttribute("aria-hidden", "true");
  const fallbackIcon = document.createElement("span");
  fallbackIcon.className = "icon-fallback";
  const titleInitial = Array.from(bookmark.title.trim())[0];
  fallbackIcon.textContent = titleInitial ? titleInitial.toLocaleUpperCase() : "🔖";
  icon.append(fallbackIcon);

  if (settings.showIcon && isWebUrl(bookmark.url)) {
    const favicon = document.createElement("img");
    favicon.className = "favicon";
    favicon.alt = "";
    favicon.loading = "lazy";
    favicon.decoding = "async";
    favicon.referrerPolicy = "no-referrer";
    const url = new URL(chrome.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", bookmark.url);
    url.searchParams.set("size", "32");
    favicon.addEventListener("load", () => icon.classList.add("has-favicon"));
    favicon.addEventListener("error", () => favicon.remove());
    favicon.src = url.href;
    icon.append(favicon);
  }

  card.append(icon);
  if (bookmark.title.trim() || !settings.showIcon) {
    const copy = createCardCopy(bookmark.title.trim() || "未命名書籤", settings);
    if (copy) {
      card.append(copy);
    } else {
      card.classList.add("icon-only");
    }
  } else {
    card.classList.add("icon-only");
  }
  return card;
}

function showEmptyMessage(message) {
  window.clearTimeout(folderOpenFeedbackTimer);
  statusMessage.classList.remove("folder-open-feedback");
  statusMessage.textContent = message;
  statusMessage.hidden = false;
  bookmarkGrid.hidden = true;
}

function showFolderOpenFeedback(message) {
  window.clearTimeout(folderOpenFeedbackTimer);
  statusMessage.textContent = message;
  statusMessage.classList.add("folder-open-feedback");
  statusMessage.hidden = false;
  folderOpenFeedbackTimer = window.setTimeout(() => {
    statusMessage.hidden = true;
    statusMessage.classList.remove("folder-open-feedback");
  }, 3500);
}

function updateViewSettingsButton() {
  viewSettingsButton.disabled = !selectedFolder || isBookmarkMutationPending;
  viewSettingsButton.title = selectedFolder ? `檢視設定（${getNodeTitle(selectedFolder)}）` : "檢視設定";
}

function openBookmarkEditor(node, parent = null, isFolder = !node.url) {
  createParentId = parent?.id || null;
  activeEditNodeId = node.id || null;
  document.querySelector("#bookmark-editor-title").textContent =
    (parent ? "新增" : "編輯") + (isFolder ? "資料夾" : "書籤");
  createLocation.hidden = !parent;
  createLocation.textContent = parent ? `新增至「${getNodeTitle(parent)}」` : "";
  bookmarkEditorSaveButton.textContent = parent ? "新增" : "儲存";
  bookmarkTitleInput.value = node.title || "";
  bookmarkUrlInput.value = node.url || "";
  bookmarkUrlField.hidden = isFolder;
  bookmarkUrlInput.required = !isFolder;
  bookmarkEditorError.textContent = "";
  bookmarkEditorError.hidden = true;
  bookmarkEditorSaveButton.disabled = false;
  bookmarkEditor.showModal();
  bookmarkTitleInput.focus();
}

function openBookmarkMoveDialog(node) {
  activeMoveNodeId = String(node.id);
  bookmarkMoveFolderSelect.replaceChildren();
  bookmarkMoveError.textContent = "";
  bookmarkMoveError.hidden = true;
  bookmarkMoveConfirmButton.disabled = false;

  const movingFolder = !node.url;
  const excludedFolderIds = new Set();
  if (movingFolder) {
    const collectDescendants = (folder) => {
      excludedFolderIds.add(String(folder.id));
      for (const child of folder.children || []) {
        if (!child.url) {
          collectDescendants(child);
        }
      }
    };
    collectDescendants(node);
  }

  const getFolderDepth = (folder) => {
    let depth = 0;
    let parent = folderParents.get(String(folder.id)) || null;
    while (parent) {
      depth += 1;
      parent = folderParents.get(String(parent.id)) || null;
    }
    return depth;
  };

  for (const folder of foldersById.values()) {
    if (excludedFolderIds.has(String(folder.id))) {
      continue;
    }
    const option = document.createElement("option");
    option.value = String(folder.id);
    const depth = getFolderDepth(folder);
    option.textContent = `${"— ".repeat(depth)}${getNodeTitle(folder)}`;
    if (String(folder.id) === String(node.parentId)) {
      option.selected = true;
    }
    bookmarkMoveFolderSelect.append(option);
  }

  if (!bookmarkMoveFolderSelect.options.length) {
    bookmarkMoveError.textContent = "沒有可移入的資料夾。";
    bookmarkMoveError.hidden = false;
    bookmarkMoveConfirmButton.disabled = true;
  }
  bookmarkMoveDialog.showModal();
  bookmarkMoveFolderSelect.focus();
}

function moveBookmarkNode() {
  if (!activeMoveNodeId || isBookmarkMutationPending) {
    return;
  }
  const destinationId = bookmarkMoveFolderSelect.value;
  if (!destinationId) {
    bookmarkMoveError.textContent = "請選擇目的地資料夾。";
    bookmarkMoveError.hidden = false;
    return;
  }

  isBookmarkMutationPending = true;
  bookmarkMoveConfirmButton.disabled = true;
  chrome.bookmarks.move(activeMoveNodeId, { parentId: destinationId }, () => {
    const error = chrome.runtime.lastError;
    isBookmarkMutationPending = false;
    resumeBookmarkSync();
    bookmarkMoveConfirmButton.disabled = false;
    if (error) {
      bookmarkMoveError.textContent = `無法移動項目：${error.message}`;
      bookmarkMoveError.hidden = false;
      return;
    }
    bookmarkMoveDialog.close();
    refreshBookmarkTree();
  });
}

let syncTimer = 0;
let syncPending = false;
let refreshVersion = 0;

function queueBookmarkSync() {
  syncPending = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    if (isBookmarkMutationPending || dragSource || bookmarkEditor.open || bookmarkMoveDialog.open) return;
    refreshBookmarkTree();
  }, 120);
}

function resumeBookmarkSync() {
  if (syncPending) queueBookmarkSync();
}

function refreshBookmarkTree(onComplete = null) {
  clearTimeout(syncTimer);
  syncPending = false;
  const version = ++refreshVersion;
  chrome.bookmarks.getTree((tree) => {
    const error = chrome.runtime.lastError;
    if (version !== refreshVersion) return;
    if (isBookmarkMutationPending || dragSource || bookmarkEditor.open || bookmarkMoveDialog.open) {
      syncPending = true;
      return;
    }
    const previousFolderId = selectedFolder?.id;
    if (error) {
      updateViewSettingsButton();
      showFolderOpenFeedback(`無法重新載入 Chrome 書籤：${error.message}`);
      if (onComplete) {
        onComplete(error);
      }
      return;
    }

    if (!setBookmarkData(tree, previousFolderId)) {
      updateViewSettingsButton();
      showFolderOpenFeedback("Chrome 沒有傳回書籤資料。");
      if (onComplete) {
        onComplete(new Error("Chrome 沒有傳回書籤資料。"));
      }
      return;
    }
    closeBookmarkActionMenu();
    render();
    if (onComplete) {
      onComplete(null);
    }
  });
}

function setBookmarkData(tree, selectedFolderId = null) {
  const root = tree && tree[0];
  if (!root) {
    return false;
  }

  const rootChildren = root.children || [];
  const rootFolders = rootChildren.filter((child) => !child.url);
  folderParents = new Map();
  foldersById = new Map();
  for (const folder of rootFolders) {
    collectFolders(folder, folderParents, foldersById);
  }

  bookmarkHomeFolder = rootFolders.find((folder) => folder.folderType === "bookmarks-bar") ||
    rootFolders.find((folder) => !folder.folderType && folder.id === "1") ||
    null;
  for (const id of expandedFolders) {
    if (!foldersById.has(id)) expandedFolders.delete(id);
  }
  if (folderParents.get(panelFolderId) !== bookmarkHomeFolder) panelFolderId = null;
  selectedFolder = foldersById.get(selectedFolderId) || bookmarkHomeFolder;
  return Boolean(bookmarkHomeFolder);
}

function deleteBookmarkNode(node) {
  const isFolder = !node.url;
  const message = isFolder
    ? `確定要刪除資料夾「${getNodeTitle(node)}」及其中所有書籤嗎？此操作無法復原。`
    : `確定要刪除書籤「${getNodeTitle(node) || "未命名書籤"}」嗎？此操作無法復原。`;
  if (!window.confirm(message)) {
    return;
  }

  isBookmarkMutationPending = true;
  updateViewSettingsButton();
  const onRemoved = () => {
    const error = chrome.runtime.lastError;
    isBookmarkMutationPending = false;
    resumeBookmarkSync();
    if (error) {
      updateViewSettingsButton();
      showFolderOpenFeedback(`無法刪除書籤項目：${error.message}`);
      return;
    }
    refreshBookmarkTree();
  };
  if (isFolder) {
    chrome.bookmarks.removeTree(String(node.id), onRemoved);
  } else {
    chrome.bookmarks.remove(String(node.id), onRemoved);
  }
}

function getFolderGrid(folder) {
  if (folder === bookmarkHomeFolder) return bookmarkGrid;
  return document.getElementById(`children-${folder.id}`);
}

function syncFolderTarget(preferred) {
  selectedFolder = preferred && getFolderGrid(preferred) ? preferred : bookmarkHomeFolder;
  loadCurrentFolderSettings();
  updateViewSettingsButton();
}

function createFolderGrid(folder) {
  const grid = document.createElement("div");
  grid.className = folder.id === panelFolderId ? "bookmark-grid" : "bookmark-grid folder-children";
  grid.id = `children-${folder.id}`;
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", getNodeTitle(folder));
  fillGrid(grid, folder);
  return grid;
}

function renderFolderPanel() {
  const folder = foldersById.get(panelFolderId);
  folderPanel.hidden = !folder;
  if (folder) folderPanel.replaceChildren(createFolderGrid(folder));
  else folderPanel.replaceChildren();
}

function toggleFolder(folder, card) {
  if (folderParents.get(folder.id) === bookmarkHomeFolder) {
    const previous = bookmarkGrid.querySelector('[aria-expanded="true"]');
    if (previous) previous.setAttribute("aria-expanded", "false");
    panelFolderId = panelFolderId === folder.id ? null : folder.id;
    card.setAttribute("aria-expanded", String(panelFolderId !== null));
    renderFolderPanel();
    folderPanel.scrollTop = 0;
    syncFolderTarget(panelFolderId ? folder : bookmarkHomeFolder);
    return;
  }
  const expanded = expandedFolders.has(folder.id);
  card.setAttribute("aria-expanded", String(!expanded));
  if (expanded) {
    expandedFolders.delete(folder.id);
    getFolderGrid(folder).remove();
    syncFolderTarget(folderParents.get(folder.id));
  } else {
    expandedFolders.add(folder.id);
    card.parentElement.after(createFolderGrid(folder));
    syncFolderTarget(folder);
  }
}

function fillGrid(grid, folder) {
  const settings = folderSettings(folder);
  grid.dataset.folderId = folder.id;
  grid.dataset.displayMode = settings.displayMode;
  grid.classList.toggle("hide-icon", !settings.showIcon);
  const items = sortItems(folder.children || [], settings);
  const content = document.createDocumentFragment();
  items.forEach(node => {
    const expanded = !node.url && (folder === bookmarkHomeFolder
      ? node.id === panelFolderId
      : expandedFolders.has(node.id));
    content.append(createBookmarkItem(node, settings, expanded));
    if (expanded && folder !== bookmarkHomeFolder) content.append(createFolderGrid(node));
  });
  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "folder-empty";
    empty.textContent = folder ? "這個資料夾目前是空的。" : "目前沒有書籤資料夾。";
    content.append(empty);
  }
  grid.replaceChildren(content);
}

function renderContents() {
  fillGrid(getFolderGrid(selectedFolder), selectedFolder);
  syncFolderTarget(selectedFolder);
}

function render() {
  bookmarkGrid.hidden = false;
  window.clearTimeout(folderOpenFeedbackTimer);
  statusMessage.hidden = true;
  fillGrid(bookmarkGrid, bookmarkHomeFolder);
  renderFolderPanel();
  syncFolderTarget(selectedFolder);
}

function initialize() {
  chrome.bookmarks.getTree((tree) => {
    const error = chrome.runtime.lastError;
    if (error) {
      showEmptyMessage(`無法讀取 Chrome 書籤：${error.message}`);
      return;
    }

    if (!setBookmarkData(tree)) {
      showEmptyMessage("Chrome 沒有傳回書籤資料。");
      return;
    }

    chrome.storage.local.get([
      "bookmarkViewSettingsByFolder",
      "bookmarkViewSettings"
    ], (stored) => {
      const settingsError = chrome.runtime.lastError;
      if (settingsError) {
        showEmptyMessage(`無法讀取檢視設定：${settingsError.message}`);
        return;
      }
      viewSettingsByFolder = normalizeFolderSettings(stored.bookmarkViewSettingsByFolder);
      legacyViewSettings = normalizeViewSettings(stored.bookmarkViewSettings);
      viewSettingsButton.disabled = false;
      render();
    });
  });
}

viewSettingsButton.addEventListener("click", () => {
  setViewSettingsOpen(viewSettingsPanel.hidden);
});

document.addEventListener("contextmenu", event => {
  if (event.defaultPrevented || isBookmarkMutationPending || !bookmarkHomeFolder ||
      event.target.closest(".heading-actions, dialog, .bookmark-action-menu")) return;
  if (event.pointerType === "touch") {
    event.preventDefault();
    return;
  }
  const node = itemNodes.get(event.target.closest(".bookmark-item"));
  if (node) {
    event.preventDefault();
    showBookmarkActionMenu(node, event.clientX, event.clientY);
    return;
  }
  const grid = event.target.closest(".bookmark-grid");
  const parent = grid ? foldersById.get(grid.dataset.folderId)
    : event.target.closest("#folder-panel") ? foldersById.get(panelFolderId) : bookmarkHomeFolder;
  if (!parent || parent.unmodifiable) return;
  event.preventDefault();
  showBookmarkActionMenu(null, event.clientX, event.clientY, parent);
});

function startCreating(isFolder) {
  if (!menuParent || isBookmarkMutationPending) return;
  const parent = menuParent;
  closeBookmarkActionMenu();
  openBookmarkEditor({ title: "" }, parent, isFolder);
}

addBookmarkButton.addEventListener("click", () => startCreating(false));
addFolderButton.addEventListener("click", () => startCreating(true));
copyUrlButton.addEventListener("click", async () => {
  const url = activeContextNode?.url;
  closeBookmarkActionMenu();
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    showFolderOpenFeedback("網址已複製");
  } catch {
    showFolderOpenFeedback("無法複製，請檢查剪貼簿權限");
  }
});

bookmarkActionEditButton.addEventListener("click", () => {
  if (!activeContextNode || isBookmarkMutationPending) {
    return;
  }
  const node = activeContextNode;
  closeBookmarkActionMenu();
  openBookmarkEditor(node);
});

bookmarkActionMoveButton.addEventListener("click", () => {
  if (!activeContextNode || isBookmarkMutationPending) {
    return;
  }
  const node = activeContextNode;
  closeBookmarkActionMenu();
  openBookmarkMoveDialog(node);
});

bookmarkActionDeleteButton.addEventListener("click", () => {
  if (!activeContextNode || isBookmarkMutationPending) {
    return;
  }
  const node = activeContextNode;
  closeBookmarkActionMenu();
  deleteBookmarkNode(node);
});

bookmarkMoveCancelButton.addEventListener("click", () => {
  bookmarkMoveDialog.close();
});

bookmarkMoveDialog.addEventListener("close", () => {
  activeMoveNodeId = null;
  resumeBookmarkSync();
});

bookmarkMoveForm.addEventListener("submit", (event) => {
  event.preventDefault();
  moveBookmarkNode();
});

bookmarkEditorCancelButton.addEventListener("click", () => {
  bookmarkEditor.close();
});

bookmarkEditor.addEventListener("close", () => {
  activeEditNodeId = null;
  createParentId = null;
  resumeBookmarkSync();
});

bookmarkEditorForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if ((!activeEditNodeId && !createParentId) || isBookmarkMutationPending) {
    return;
  }

  const changes = { title: bookmarkTitleInput.value };
  if (!bookmarkUrlField.hidden) {
    const url = bookmarkUrlInput.value.trim();
    try {
      new URL(url);
    } catch {
      bookmarkEditorError.textContent = "請輸入有效的網址。";
      bookmarkEditorError.hidden = false;
      return;
    }
    if (createParentId && !isWebUrl(url)) {
      bookmarkEditorError.textContent = "請輸入 http 或 https 網址。";
      bookmarkEditorError.hidden = false;
      return;
    }
    changes.url = url;
  } else if (createParentId && !changes.title.trim()) {
    bookmarkEditorError.textContent = "請輸入資料夾名稱。";
    bookmarkEditorError.hidden = false;
    return;
  }

  isBookmarkMutationPending = true;
  bookmarkEditorSaveButton.disabled = true;
  const onSaved = () => {
    const error = chrome.runtime.lastError;
    isBookmarkMutationPending = false;
    resumeBookmarkSync();
    bookmarkEditorSaveButton.disabled = false;
    if (error) {
      bookmarkEditorError.textContent = `無法儲存變更：${error.message}`;
      bookmarkEditorError.hidden = false;
      return;
    }
    bookmarkEditor.close();
    refreshBookmarkTree();
  };
  if (createParentId) chrome.bookmarks.create({ parentId: createParentId, ...changes }, onSaved);
  else chrome.bookmarks.update(activeEditNodeId, changes, onSaved);
});

viewSettingsPanel.addEventListener("change", (event) => {
  if (event.target.matches('input[type="radio"], input[type="checkbox"]')) {
    saveViewSettings();
  }
});

function closeFolderPanel(restoreFocus = false) {
  if (!panelFolderId || isBookmarkMutationPending) return;
  const card = bookmarkGrid.querySelector('[aria-expanded="true"]');
  if (!card) return;
  toggleFolder(foldersById.get(panelFolderId), card);
  if (restoreFocus) card.focus({ preventScroll: true });
}

function updateScrollHints(area) {
  area.classList.toggle("fade-top", area.scrollTop > 1);
  area.classList.toggle("fade-bottom", area.scrollHeight - area.clientHeight - area.scrollTop > 1);
}

const scrollAreas = [document.querySelector(".bookmark-scroll"), folderPanel];
let hintFrame = 0;
function scheduleScrollHints() {
  if (hintFrame) return;
  hintFrame = requestAnimationFrame(() => {
    hintFrame = 0;
    scrollAreas.forEach(updateScrollHints);
  });
}

const resizeObserver = new ResizeObserver(scheduleScrollHints);
for (const area of scrollAreas) {
  area.addEventListener("scroll", () => updateScrollHints(area), { passive: true });
  resizeObserver.observe(area);
}
resizeObserver.observe(bookmarkGrid);
new MutationObserver(scheduleScrollHints).observe(folderPanel, { childList: true, subtree: true });

for (const event of [
  chrome.bookmarks.onCreated, chrome.bookmarks.onChanged, chrome.bookmarks.onRemoved,
  chrome.bookmarks.onMoved, chrome.bookmarks.onChildrenReordered, chrome.bookmarks.onImportEnded
]) {
  event.addListener(queueBookmarkSync);
}

document.addEventListener("click", (event) => {
  const onControl = event.composedPath().some(element =>
    element.matches?.(".bookmark-item, .heading-actions, dialog, .bookmark-action-menu, button, a, input, select")
  );
  if (!onControl && viewSettingsPanel.hidden && bookmarkActionMenu.hidden) closeFolderPanel();
  if (!viewSettingsPanel.contains(event.target) && !viewSettingsButton.contains(event.target)) {
    setViewSettingsOpen(false);
  }
  if (!bookmarkActionMenu.contains(event.target)) closeBookmarkActionMenu();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.repeat || bookmarkEditor.open || bookmarkMoveDialog.open) return;
  if (!viewSettingsPanel.hidden || !bookmarkActionMenu.hidden) {
    setViewSettingsOpen(false);
    closeBookmarkActionMenu();
  } else {
    closeFolderPanel(true);
  }
});

setRandomBackground();
initialize();
