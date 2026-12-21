"use strict";

const breadcrumb = document.querySelector("#breadcrumb");
const bookmarkGrid = document.querySelector("#bookmark-grid");
const statusMessage = document.querySelector("#status-message");
const headingActions = document.querySelector(".heading-actions");
const homeButton = document.querySelector("#home-button");
const backButton = document.querySelector("#back-button");
const editModeButton = document.querySelector("#edit-mode-button");
const orderCancelButton = document.querySelector("#order-cancel-button");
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

let rootFolders = [];
let rootItems = [];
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
let faviconAccentWarningShown = false;
let faviconCache = {};
let faviconCacheSaveTimer = 0;
let folderOpenFeedbackTimer = 0;
let folderTransitionHandler = null;
let isEditMode = false;
let editOriginalOrder = null;
let editDraftOrder = null;
let editPreviousDisplayMode = null;
let isBookmarkMutationPending = false;
let activeEditNodeId = null;
let activeEditOriginalUrl = null;
let activeContextNode = null;
let activeMoveNodeId = null;
let longPressTimer = 0;
let longPressPointerId = null;
let longPressStartX = 0;
let longPressStartY = 0;
let suppressedClickNodeId = null;
let suppressedClickTimer = 0;

const SORT_OPTIONS = ["original", "title-asc", "date-desc"];
const DISPLAY_MODES = ["list", "cards"];
const BACKGROUND_IMAGE_PATHS = [
  "3840 x 2160/3840 x 2160藍色夢境中的黑髮少女.png",
  "3840 x 2160/3840 x 2160白玫瑰與薄霧少女.png",
  "3840 x 2160/3840 x 2160柔光藍背景下的金髮心形手勢肖像.png",
  "3840 x 2160/3840 x 2160夢藍柔光少女肖像.png",
  "3840 x 2160/3840 x 2160夢幻金髮白襯衫肖像.png",
  "3840 x 2160/3840 x 2160夢幻金髮少女與柔美花束.png",
  "3840 x 2160/3840 x 2160夢幻柔光下的黑色高領肖像.png"
];
const EMOJI_ONLY_PATTERN = /^(?=.*[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3])[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3#*0-9\u{E0020}-\u{E007F}]+$/u;
const MAX_FAVICON_CACHE_BYTES = 4 * 1024 * 1024;
const FAVICON_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function setRandomBackground() {
  const imagePath = BACKGROUND_IMAGE_PATHS[
    Math.floor(Math.random() * BACKGROUND_IMAGE_PATHS.length)
  ];
  const imageUrl = new URL(imagePath, document.baseURI);
  document.body.style.backgroundImage = `url("${imageUrl.href}")`;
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
  return Boolean(node && node.parentId) &&
    !["bookmarks-bar", "other", "mobile"].includes(node.folderType);
}

function suppressNextCardClick(nodeId) {
  suppressedClickNodeId = String(nodeId);
  window.clearTimeout(suppressedClickTimer);
  suppressedClickTimer = window.setTimeout(() => {
    suppressedClickNodeId = null;
  }, 800);
}

function consumeSuppressedCardClick(event, nodeId) {
  if (suppressedClickNodeId !== String(nodeId)) {
    return false;
  }
  window.clearTimeout(suppressedClickTimer);
  suppressedClickNodeId = null;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function closeBookmarkActionMenu() {
  bookmarkActionMenu.hidden = true;
  activeContextNode = null;
}

function showBookmarkActionMenu(node, x, y) {
  if (isEditMode || !isEditableBookmarkNode(node)) {
    return;
  }

  activeContextNode = node;
  setViewSettingsOpen(false);
  bookmarkActionMenu.hidden = false;
  const bounds = bookmarkActionMenu.getBoundingClientRect();
  const left = Math.max(8, Math.min(x + 10, window.innerWidth - bounds.width - 8));
  const top = y + bounds.height + 18 <= window.innerHeight
    ? y + 10
    : Math.max(8, y - bounds.height - 10);
  bookmarkActionMenu.style.left = `${left}px`;
  bookmarkActionMenu.style.top = `${top}px`;
  bookmarkActionEditButton.focus();
}

function attachBookmarkActionMenu(card, node) {
  if (!isEditableBookmarkNode(node)) {
    return;
  }

  card.addEventListener("pointerdown", (event) => {
    if (isEditMode || isBookmarkMutationPending || event.button !== 0) {
      return;
    }
    window.clearTimeout(longPressTimer);
    longPressPointerId = event.pointerId;
    longPressStartX = event.clientX;
    longPressStartY = event.clientY;
    longPressTimer = window.setTimeout(() => {
      longPressTimer = 0;
      longPressPointerId = null;
      suppressNextCardClick(node.id);
      showBookmarkActionMenu(node, longPressStartX, longPressStartY);
    }, 550);
  });
  card.addEventListener("pointermove", (event) => {
    if (event.pointerId !== longPressPointerId) {
      return;
    }
    if (Math.hypot(event.clientX - longPressStartX, event.clientY - longPressStartY) > 10) {
      window.clearTimeout(longPressTimer);
      longPressTimer = 0;
      longPressPointerId = null;
    }
  });
  const cancelLongPress = (event) => {
    if (event.pointerId !== longPressPointerId) {
      return;
    }
    window.clearTimeout(longPressTimer);
    longPressTimer = 0;
    longPressPointerId = null;
  };
  card.addEventListener("pointerup", cancelLongPress);
  card.addEventListener("pointercancel", cancelLongPress);
  card.addEventListener("contextmenu", (event) => {
    if (isEditMode || isBookmarkMutationPending) {
      return;
    }
    event.preventDefault();
    window.clearTimeout(longPressTimer);
    longPressTimer = 0;
    longPressPointerId = null;
    showBookmarkActionMenu(node, event.clientX, event.clientY);
  });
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

  const message = failedCount
    ? "部分書籤無法開啟"
    : "資料夾內的書籤已在背景開啟";
  showFolderOpenFeedback(message);
}

function sortItems(items) {
  const sortedItems = [...items];
  if (isEditMode) {
    return editDraftOrder ? [...editDraftOrder] : sortedItems;
  }
  if (viewSettings.sortBy === "title-asc") {
    sortedItems.sort((left, right) => getNodeTitle(left).localeCompare(getNodeTitle(right), "zh-Hant", {
      sensitivity: "base",
      numeric: true
    }));
  } else if (viewSettings.sortBy === "date-desc") {
    sortedItems.sort((left, right) => {
      return (right.dateAdded || 0) - (left.dateAdded || 0) ||
        getNodeTitle(left).localeCompare(getNodeTitle(right), "zh-Hant", { sensitivity: "base" });
    });
  }
  return sortedItems;
}

function applyViewSettings() {
  bookmarkGrid.dataset.displayMode = viewSettings.displayMode;
  bookmarkGrid.classList.toggle("hide-icon", !viewSettings.showIcon);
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

function normalizeFaviconCache(value) {
  const cache = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return cache;
  }

  for (const [bookmarkUrl, entry] of Object.entries(value)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    if (!Number.isFinite(entry.cachedAt) || Date.now() - entry.cachedAt > FAVICON_CACHE_TTL_MS) {
      continue;
    }

    const sourceUrl = typeof entry.sourceUrl === "string" ? entry.sourceUrl : "";
    const dataUrl = typeof entry.dataUrl === "string" && entry.dataUrl.startsWith("data:image/")
      ? entry.dataUrl
      : "";
    const accentColor = typeof entry.accentColor === "string" &&
      /^rgb\(\d{1,3} \d{1,3} \d{1,3}\)$/.test(entry.accentColor)
      ? entry.accentColor
      : "";
    if (sourceUrl || dataUrl) {
      cache[bookmarkUrl] = { sourceUrl, dataUrl, accentColor, cachedAt: entry.cachedAt };
    }
  }
  return cache;
}

function scheduleFaviconCacheSave() {
  clearTimeout(faviconCacheSaveTimer);
  faviconCacheSaveTimer = setTimeout(() => {
    faviconCacheSaveTimer = 0;
    const entries = Object.entries(faviconCache);
    let cacheSize = entries.reduce((size, [bookmarkUrl, entry]) => {
      return size + (bookmarkUrl.length + JSON.stringify(entry).length) * 2;
    }, 0);

    while (cacheSize > MAX_FAVICON_CACHE_BYTES && entries.length) {
      const [oldestUrl, oldestEntry] = entries.shift();
      cacheSize -= (oldestUrl.length + JSON.stringify(oldestEntry).length) * 2;
      delete faviconCache[oldestUrl];
    }

    chrome.storage.local.set({ bookmarkFaviconCache: faviconCache }, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        console.warn(`無法儲存網站圖示快取：${error.message}`);
      }
    });
  }, 250);
}

function cacheFavicon(bookmarkUrl, sourceUrl, imageData) {
  faviconCache[bookmarkUrl] = {
    sourceUrl,
    dataUrl: imageData ? imageData.dataUrl : "",
    accentColor: imageData && imageData.accentColor ? imageData.accentColor : "",
    cachedAt: Date.now()
  };
  scheduleFaviconCacheSave();
}

function removeCachedFavicon(bookmarkUrl) {
  if (Object.prototype.hasOwnProperty.call(faviconCache, bookmarkUrl)) {
    delete faviconCache[bookmarkUrl];
    scheduleFaviconCacheSave();
  }
}

function getSettingsKey() {
  return selectedFolder ? String(selectedFolder.id) : "root";
}

function getDefaultDisplayMode() {
  return selectedFolder && bookmarkHomeFolder &&
    String(selectedFolder.id) === String(bookmarkHomeFolder.id)
    ? "cards"
    : "list";
}

function loadCurrentFolderSettings() {
  activeSettingsKey = getSettingsKey();
  viewSettings = viewSettingsByFolder[activeSettingsKey]
    ? { ...viewSettingsByFolder[activeSettingsKey] }
    : { ...legacyViewSettings, displayMode: getDefaultDisplayMode() };
  syncViewSettingsControls();
  applyViewSettings();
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
  applyViewSettings();
  renderContents();

  chrome.storage.local.set({ bookmarkViewSettingsByFolder: viewSettingsByFolder }, () => {
    const error = chrome.runtime.lastError;
    if (error) {
      showEmptyMessage(`無法儲存檢視設定：${error.message}`);
    }
  });
}

function setViewSettingsOpen(isOpen) {
  viewSettingsPanel.hidden = !isOpen;
  viewSettingsButton.setAttribute("aria-expanded", String(isOpen));
}

function createCardCopy(title) {
  const copy = document.createElement("span");
  copy.className = "card-copy";

  if (viewSettings.showTitle && title) {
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

function createFolderCard(folder) {
  const title = getNodeTitle(folder);
  const folderEmoji = getFolderEmoji(title);
  const card = document.createElement("button");
  card.type = "button";
  card.className = "bookmark-card folder-card";
  card.setAttribute("aria-label", `開啟資料夾：${title}`);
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
  const copy = createCardCopy(folderEmoji ? "" : title);
  if (copy) {
    card.append(copy);
  } else {
    card.classList.add("icon-only");
  }
  card.addEventListener("click", (event) => {
    if (consumeSuppressedCardClick(event, folder.id) || event.button !== 0 || isEditMode) {
      return;
    }
    selectedFolder = folder;
    render("forward");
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

function getCurrentItems() {
  return selectedFolder ? selectedFolder.children || [] : rootItems;
}

function moveDraftItem(nodeId, direction) {
  if (!isEditMode || isBookmarkMutationPending || !editDraftOrder) {
    return;
  }

  const currentIndex = editDraftOrder.findIndex((item) => String(item.id) === nodeId);
  const destinationIndex = currentIndex + direction;
  if (currentIndex < 0 || destinationIndex < 0 || destinationIndex >= editDraftOrder.length) {
    return;
  }

  const [item] = editDraftOrder.splice(currentIndex, 1);
  editDraftOrder.splice(destinationIndex, 0, item);
  renderContents();

  const movedItem = [...bookmarkGrid.children].find((candidate) => {
    return candidate.dataset.bookmarkId === nodeId;
  });
  const focusDirection = direction < 0 ? "up" : "down";
  if (movedItem) {
    const preferredTarget = movedItem.querySelector(`.order-move-${focusDirection}`);
    const focusTarget = preferredTarget && !preferredTarget.disabled
      ? preferredTarget
      : movedItem.querySelector(".order-move-button:not(:disabled)");
    if (focusTarget) {
      focusTarget.focus();
    }
  }
}

function createOrderButton(node, direction, index, itemCount) {
  const button = document.createElement("button");
  const directionName = direction < 0 ? "上移" : "下移";
  const nodeTitle = getNodeTitle(node) || "未命名書籤";
  button.type = "button";
  button.className = `order-move-button order-move-${direction < 0 ? "up" : "down"}`;
  button.setAttribute("aria-label", `將「${nodeTitle}」${directionName}`);
  button.title = button.getAttribute("aria-label");
  button.disabled = isBookmarkMutationPending ||
    (direction < 0 ? index === 0 : index === itemCount - 1);

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", direction < 0
    ? "M12 19V5m-6 6 6-6 6 6"
    : "M12 5v14m6-6-6 6-6-6");
  icon.append(path);
  button.append(icon);
  button.addEventListener("click", () => moveDraftItem(String(node.id), direction));
  return button;
}

function createBookmarkItem(node) {
  const item = document.createElement("div");
  item.className = "bookmark-item";
  item.dataset.bookmarkId = String(node.id);
  const card = node.url ? createBookmarkCard(node) : createFolderCard(node);
  if (isEditMode) {
    card.setAttribute("aria-disabled", "true");
    card.tabIndex = -1;
    if (card instanceof HTMLButtonElement) {
      card.disabled = true;
    }
  }
  item.append(card);
  attachBookmarkActionMenu(card, node);

  if (isEditMode && isEditableBookmarkNode(node)) {
    const items = editDraftOrder || [];
    const index = items.findIndex((entry) => String(entry.id) === String(node.id));
    const orderControls = document.createElement("div");
    const nodeTitle = getNodeTitle(node) || "未命名書籤";
    orderControls.className = "order-controls";
    orderControls.setAttribute("role", "group");
    orderControls.setAttribute("aria-label", `調整「${nodeTitle}」順序`);
    orderControls.append(
      createOrderButton(node, -1, index, items.length),
      createOrderButton(node, 1, index, items.length)
    );
    item.append(orderControls);
  }

  return item;
}

function isWebUrl(url) {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function getGoogleProductIconPath(url) {
  if (url.hostname === "mail.google.com") {
    return "/mail/";
  }
  if (url.hostname === "docs.google.com") {
    const productPath = url.pathname.split("/").filter(Boolean)[0];
    if (["document", "spreadsheets", "presentation", "forms"].includes(productPath)) {
      return `/${productPath}/`;
    }
  }
  return null;
}

function getFaviconSources(bookmarkUrl) {
  const url = new URL(bookmarkUrl);
  const googleProductPath = getGoogleProductIconPath(url);
  const googleFavicon = googleProductPath
    ? `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(`${url.origin}${googleProductPath}`)}&sz=64`
    : `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=64`;
  const chromeFavicon = `chrome://favicon2/?size=32&scale_factor=1x&page_url=${encodeURIComponent(bookmarkUrl)}`;
  const siteFavicon = new URL("/favicon.ico", bookmarkUrl).href;
  return googleProductPath
    ? [googleFavicon, chromeFavicon, siteFavicon]
    : [chromeFavicon, siteFavicon, googleFavicon];
}

function getFaviconImageData(image) {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }

  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let accent = null;
    let strongestColorScore = 0;

    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index];
      const green = pixels[index + 1];
      const blue = pixels[index + 2];
      const alpha = pixels[index + 3] / 255;
      const maximum = Math.max(red, green, blue);
      const minimum = Math.min(red, green, blue);
      const saturation = maximum ? (maximum - minimum) / maximum : 0;
      const brightness = (red + green + blue) / 3;
      if (alpha < 0.25 || saturation < 0.22 || brightness < 35 || brightness > 245) {
        continue;
      }

      const score = saturation * alpha;
      if (score > strongestColorScore) {
        strongestColorScore = score;
        accent = `rgb(${red} ${green} ${blue})`;
      }
    }

    return {
      accentColor: accent,
      dataUrl: canvas.toDataURL("image/png")
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") {
      if (!faviconAccentWarningShown) {
        console.warn("無法讀取網站圖示主色，將使用預設玻璃底色。", error);
        faviconAccentWarningShown = true;
      }
      return null;
    }
    throw error;
  }
}

function createBookmarkCard(bookmark) {
  const card = document.createElement(isWebUrl(bookmark.url) ? "a" : "div");
  card.className = "bookmark-card";
  card.title = bookmark.title || "未命名書籤";
  if (card instanceof HTMLAnchorElement) {
    card.href = bookmark.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.draggable = false;
    card.setAttribute("aria-label", `在新分頁開啟：${bookmark.title || "未命名書籤"}`);
    card.addEventListener("click", (event) => {
      if (consumeSuppressedCardClick(event, bookmark.id) || isEditMode) {
        event.preventDefault();
      }
    });
  } else {
    card.setAttribute("aria-label", `${bookmark.title}（不支援此網址類型）`);
    card.title = "為了安全起見，僅支援開啟 http 和 https 網址";
  }

  const icon = document.createElement("span");
  icon.className = "card-icon";
  icon.setAttribute("aria-hidden", "true");
  const fallbackIcon = document.createElement("span");
  fallbackIcon.className = "icon-fallback";
  const titleInitial = bookmark.title.trim()[0];
  fallbackIcon.textContent = titleInitial ? titleInitial.toLocaleUpperCase() : "";
  icon.append(fallbackIcon);

  if (isWebUrl(bookmark.url)) {
    const favicon = document.createElement("img");
    favicon.className = "favicon";
    favicon.alt = "";
    favicon.loading = "lazy";
    favicon.decoding = "async";
    favicon.referrerPolicy = "no-referrer";
    const faviconSources = getFaviconSources(bookmark.url);
    const cachedFavicon = faviconCache[bookmark.url];
    const cachedSourceIndex = cachedFavicon
      ? faviconSources.indexOf(cachedFavicon.sourceUrl)
      : -1;
    let sourceIndex = cachedSourceIndex >= 0 ? cachedSourceIndex : 0;
    let usingCachedData = Boolean(cachedFavicon && cachedFavicon.dataUrl);
    favicon.src = usingCachedData
      ? cachedFavicon.dataUrl
      : cachedSourceIndex >= 0
        ? cachedFavicon.sourceUrl
        : faviconSources[sourceIndex];
    favicon.addEventListener("load", () => {
      icon.classList.add("has-favicon");
      const imageData = usingCachedData
        ? cachedFavicon
        : getFaviconImageData(favicon);
      if (!usingCachedData) {
        cacheFavicon(bookmark.url, favicon.currentSrc || favicon.src, imageData);
      }
      if (imageData && imageData.accentColor) {
        icon.style.setProperty("--icon-accent-color", imageData.accentColor);
        icon.classList.add("has-icon-accent");
      }
    });
    favicon.addEventListener("error", () => {
      if (usingCachedData) {
        usingCachedData = false;
        sourceIndex = cachedSourceIndex >= 0 ? cachedSourceIndex : 0;
        favicon.src = faviconSources[sourceIndex];
        return;
      }
      sourceIndex += 1;
      if (sourceIndex < faviconSources.length) {
        favicon.src = faviconSources[sourceIndex];
        return;
      }
      favicon.hidden = true;
      icon.classList.remove("has-favicon");
      removeCachedFavicon(bookmark.url);
    });
    icon.append(favicon);
  }

  card.append(icon);
  if (bookmark.title.trim()) {
    const copy = createCardCopy(bookmark.title);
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

function updateEditModeControls() {
  editModeButton.setAttribute("aria-pressed", String(isEditMode));
  editModeButton.disabled = !selectedFolder || isBookmarkMutationPending;
  const label = isEditMode ? "完成並套用排序" : "調整書籤順序";
  editModeButton.setAttribute("aria-label", label);
  editModeButton.title = label;
  orderCancelButton.hidden = !isEditMode;
  orderCancelButton.disabled = !isEditMode || isBookmarkMutationPending;
  headingActions.classList.toggle("is-ordering", isEditMode);
  homeButton.disabled = isEditMode || isBookmarkMutationPending;
  backButton.disabled = isEditMode || isBookmarkMutationPending;
  viewSettingsButton.disabled = isEditMode || isBookmarkMutationPending;
  bookmarkGrid.classList.toggle("is-editing", isEditMode);
  if (isBookmarkMutationPending) {
    bookmarkGrid.querySelectorAll(".order-move-button").forEach((button) => {
      button.disabled = true;
    });
  }
  document.querySelectorAll('input[name="sort-by"]').forEach((input) => {
    input.disabled = isEditMode;
  });
}

function setEditMode(enabled) {
  if (!enabled) {
    cancelOrderEditing();
    return;
  }
  if (!selectedFolder || isEditMode || isBookmarkMutationPending) {
    return;
  }

  closeBookmarkActionMenu();
  setViewSettingsOpen(false);
  editOriginalOrder = [...getCurrentItems()];
  editDraftOrder = [...editOriginalOrder];
  editPreviousDisplayMode = viewSettings.displayMode;
  viewSettings = { ...viewSettings, displayMode: "list" };
  isEditMode = true;
  applyViewSettings();
  syncViewSettingsControls();
  updateEditModeControls();
  renderContents();
}

function finishOrderEditing() {
  const previousDisplayMode = editPreviousDisplayMode;
  isEditMode = false;
  editOriginalOrder = null;
  editDraftOrder = null;
  editPreviousDisplayMode = null;
  if (previousDisplayMode) {
    viewSettings = { ...viewSettings, displayMode: previousDisplayMode };
  }
  applyViewSettings();
  syncViewSettingsControls();
  updateEditModeControls();
  renderContents();
}

function cancelOrderEditing() {
  if (!isEditMode || isBookmarkMutationPending) {
    return;
  }
  finishOrderEditing();
}

function openBookmarkEditor(node) {
  activeEditNodeId = String(node.id);
  activeEditOriginalUrl = node.url || null;
  const isFolder = !node.url;
  document.querySelector("#bookmark-editor-title").textContent =
    isFolder ? "編輯資料夾" : "編輯書籤";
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

function refreshBookmarkTree(onComplete = null) {
  const previousFolderId = selectedFolder ? String(selectedFolder.id) : null;
  chrome.bookmarks.getTree((tree) => {
    const error = chrome.runtime.lastError;
    if (error) {
      updateEditModeControls();
      showFolderOpenFeedback(`無法重新載入 Chrome 書籤：${error.message}`);
      if (onComplete) {
        onComplete(error);
      }
      return;
    }

    if (!setBookmarkData(tree, previousFolderId)) {
      updateEditModeControls();
      showFolderOpenFeedback("Chrome 沒有傳回書籤資料。");
      if (onComplete) {
        onComplete(new Error("Chrome 沒有傳回書籤資料。"));
      }
      return;
    }
    render();
    if (onComplete) {
      onComplete(null);
    }
  });
}

function setBookmarkData(tree, selectedFolderId = null, selectHomeFolder = false) {
  const root = tree && tree[0];
  if (!root) {
    return false;
  }

  const rootChildren = root.children || [];
  rootFolders = rootChildren.filter((child) => !child.url);
  rootItems = rootChildren.map((child) => child.url
    ? { ...child, title: getNodeTitle(child), folderPath: [] }
    : child);
  folderParents = new Map();
  foldersById = new Map();
  for (const folder of rootFolders) {
    collectFolders(folder, folderParents, foldersById);
  }

  bookmarkHomeFolder = rootFolders.find((folder) => folder.folderType === "bookmarks-bar") ||
    rootFolders[0] ||
    null;
  selectedFolder = selectedFolderId
    ? foldersById.get(selectedFolderId) || bookmarkHomeFolder
    : selectHomeFolder
      ? bookmarkHomeFolder
      : null;
  return true;
}

function deleteBookmarkNode(node) {
  const isFolder = !node.url;
  const removedUrls = isFolder
    ? collectFolderBookmarks(node).map((bookmark) => bookmark.url)
    : [node.url];
  const message = isFolder
    ? `確定要刪除資料夾「${getNodeTitle(node)}」及其中所有書籤嗎？此操作無法復原。`
    : `確定要刪除書籤「${getNodeTitle(node) || "未命名書籤"}」嗎？此操作無法復原。`;
  if (!window.confirm(message)) {
    return;
  }

  isBookmarkMutationPending = true;
  updateEditModeControls();
  const onRemoved = () => {
    const error = chrome.runtime.lastError;
    isBookmarkMutationPending = false;
    if (error) {
      updateEditModeControls();
      showFolderOpenFeedback(`無法刪除書籤項目：${error.message}`);
      return;
    }
    removedUrls.forEach(removeCachedFavicon);
    refreshBookmarkTree();
  };
  if (isFolder) {
    chrome.bookmarks.removeTree(String(node.id), onRemoved);
  } else {
    chrome.bookmarks.remove(String(node.id), onRemoved);
  }
}

function saveOrderEditing() {
  if (!isEditMode || isBookmarkMutationPending || !editDraftOrder || !editOriginalOrder) {
    return;
  }

  const originalOrder = editOriginalOrder.map((item) => String(item.id));
  const desiredOrder = editDraftOrder.map((item) => String(item.id));
  if (desiredOrder.every((id, index) => id === originalOrder[index])) {
    finishOrderEditing();
    return;
  }

  const workingOrder = [...originalOrder];
  const nodesById = new Map(editOriginalOrder.map((item) => [String(item.id), item]));
  let destinationIndex = 0;
  isBookmarkMutationPending = true;
  updateEditModeControls();

  const moveNextItem = () => {
    while (destinationIndex < desiredOrder.length &&
      workingOrder[destinationIndex] === desiredOrder[destinationIndex]) {
      destinationIndex += 1;
    }

    if (destinationIndex >= desiredOrder.length) {
      isBookmarkMutationPending = false;
      selectedFolder.children = [...editDraftOrder];
      finishOrderEditing();
      refreshBookmarkTree();
      return;
    }

    const sourceId = desiredOrder[destinationIndex];
    const item = editDraftOrder[destinationIndex];
    const currentIndex = workingOrder.indexOf(sourceId);
    chrome.bookmarks.move(sourceId, {
      parentId: item.parentId,
      index: destinationIndex
    }, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        isBookmarkMutationPending = false;
        selectedFolder.children = workingOrder.map((id) => nodesById.get(id));
        finishOrderEditing();
        refreshBookmarkTree((refreshError) => {
          const prefix = workingOrder.some((id, index) => id !== originalOrder[index])
            ? "排序只部分儲存"
            : "無法儲存書籤順序";
          const refreshMessage = refreshError
            ? `；重新載入 Chrome 書籤也失敗：${refreshError.message}`
            : "";
          showFolderOpenFeedback(`${prefix}：${error.message}${refreshMessage}`);
        });
        return;
      }

      workingOrder.splice(currentIndex, 1);
      workingOrder.splice(destinationIndex, 0, sourceId);
      destinationIndex += 1;
      moveNextItem();
    });
  };

  moveNextItem();
}

function animateFolderTransition(direction) {
  if (!direction) {
    return;
  }

  bookmarkGrid.classList.remove("folder-enter-forward", "folder-enter-back");
  if (folderTransitionHandler) {
    bookmarkGrid.removeEventListener("animationend", folderTransitionHandler);
  }
  void bookmarkGrid.offsetWidth;

  const className = direction === "back" ? "folder-enter-back" : "folder-enter-forward";
  folderTransitionHandler = () => {
    bookmarkGrid.classList.remove(className);
    folderTransitionHandler = null;
  };
  bookmarkGrid.addEventListener("animationend", folderTransitionHandler, { once: true });
  bookmarkGrid.classList.add(className);
}

function renderContents(direction = null) {
  bookmarkGrid.replaceChildren();
  bookmarkGrid.hidden = false;
  window.clearTimeout(folderOpenFeedbackTimer);
  statusMessage.classList.remove("folder-open-feedback");
  statusMessage.hidden = true;

  const folderPath = [];
  let currentFolder = selectedFolder;
  while (currentFolder) {
    folderPath.unshift(getNodeTitle(currentFolder));
    currentFolder = folderParents.get(currentFolder.id) || null;
  }
  breadcrumb.textContent = folderPath.join(" > ");
  breadcrumb.hidden = !selectedFolder;
  backButton.hidden = !selectedFolder;
  updateEditModeControls();

  if (!selectedFolder) {
    for (const item of sortItems(rootItems)) {
      bookmarkGrid.append(createBookmarkItem(item));
    }
    animateFolderTransition(direction);
    if (!rootItems.length) {
      showEmptyMessage("目前沒有書籤資料夾。新增的 Chrome 書籤會自動顯示在這裡。");
    }
    return;
  }

  const children = selectedFolder.children || [];
  for (const child of sortItems(children)) {
    bookmarkGrid.append(createBookmarkItem({
      ...child,
      title: getNodeTitle(child)
    }));
  }
  animateFolderTransition(direction);
  if (!children.length) {
    showEmptyMessage("這個資料夾目前是空的。");
  }
}

function render(direction = null) {
  loadCurrentFolderSettings();
  renderContents(direction);
}

function initialize() {
  chrome.bookmarks.getTree((tree) => {
    const error = chrome.runtime.lastError;
    if (error) {
      showEmptyMessage(`無法讀取 Chrome 書籤：${error.message}`);
      return;
    }

    if (!setBookmarkData(tree, null, true)) {
      showEmptyMessage("Chrome 沒有傳回書籤資料。");
      return;
    }

    chrome.storage.local.get([
      "bookmarkViewSettingsByFolder",
      "bookmarkViewSettings",
      "bookmarkFaviconCache"
    ], (stored) => {
      const settingsError = chrome.runtime.lastError;
      if (settingsError) {
        showEmptyMessage(`無法讀取檢視設定：${settingsError.message}`);
        return;
      }
      viewSettingsByFolder = normalizeFolderSettings(stored.bookmarkViewSettingsByFolder);
      legacyViewSettings = normalizeViewSettings(stored.bookmarkViewSettings);
      faviconCache = normalizeFaviconCache(stored.bookmarkFaviconCache);
      viewSettingsButton.disabled = false;
      render();
    });
  });
}

viewSettingsButton.addEventListener("click", () => {
  setViewSettingsOpen(viewSettingsPanel.hidden);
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
});

bookmarkMoveForm.addEventListener("submit", (event) => {
  event.preventDefault();
  moveBookmarkNode();
});

editModeButton.addEventListener("click", () => {
  if (isEditMode) {
    saveOrderEditing();
  } else {
    setEditMode(true);
  }
});

orderCancelButton.addEventListener("click", cancelOrderEditing);

homeButton.addEventListener("click", () => {
  if (!bookmarkHomeFolder || isEditMode || isBookmarkMutationPending) {
    return;
  }
  selectedFolder = bookmarkHomeFolder;
  render("back");
});

backButton.addEventListener("click", () => {
  if (!selectedFolder || isEditMode || isBookmarkMutationPending) {
    return;
  }
  selectedFolder = folderParents.get(selectedFolder.id) || null;
  render("back");
});

bookmarkEditorCancelButton.addEventListener("click", () => {
  bookmarkEditor.close();
});

bookmarkEditor.addEventListener("close", () => {
  activeEditNodeId = null;
  activeEditOriginalUrl = null;
});

bookmarkEditorForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!activeEditNodeId || isBookmarkMutationPending) {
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
    changes.url = url;
  }

  isBookmarkMutationPending = true;
  bookmarkEditorSaveButton.disabled = true;
  chrome.bookmarks.update(activeEditNodeId, changes, () => {
    const error = chrome.runtime.lastError;
    isBookmarkMutationPending = false;
    bookmarkEditorSaveButton.disabled = false;
    if (error) {
      bookmarkEditorError.textContent = `無法儲存變更：${error.message}`;
      bookmarkEditorError.hidden = false;
      return;
    }
    if (activeEditOriginalUrl && changes.url && changes.url !== activeEditOriginalUrl) {
      removeCachedFavicon(activeEditOriginalUrl);
    }
    bookmarkEditor.close();
    refreshBookmarkTree();
  });
});

viewSettingsPanel.addEventListener("change", (event) => {
  if (event.target.matches('input[type="radio"], input[type="checkbox"]')) {
    saveViewSettings();
  }
});

document.addEventListener("click", (event) => {
  if (!viewSettingsPanel.contains(event.target) && !viewSettingsButton.contains(event.target)) {
    setViewSettingsOpen(false);
  }
  if (!bookmarkActionMenu.contains(event.target)) {
    closeBookmarkActionMenu();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setViewSettingsOpen(false);
    closeBookmarkActionMenu();
  }
});

setRandomBackground();
initialize();
