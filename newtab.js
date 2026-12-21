"use strict";

const breadcrumb = document.querySelector("#breadcrumb");
const bookmarkGrid = document.querySelector("#bookmark-grid");
const statusMessage = document.querySelector("#status-message");
const homeButton = document.querySelector("#home-button");
const backButton = document.querySelector("#back-button");
const viewSettingsButton = document.querySelector("#view-settings-button");
const viewSettingsPanel = document.querySelector("#view-settings");
const cardSizeInput = document.querySelector("#card-size");

let rootFolders = [];
let rootItems = [];
let selectedFolder = null;
let bookmarkHomeFolder = null;
let folderParents = new Map();
const DEFAULT_VIEW_SETTINGS = {
  sortBy: "original",
  displayMode: "list",
  showIcon: true,
  showTitle: true,
  cardSize: 320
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

const SORT_OPTIONS = ["original", "title-asc", "date-desc"];
const DISPLAY_MODES = ["list", "cards"];
const EMOJI_ONLY_PATTERN = /^(?=.*[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3])[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u20E3#*0-9\u{E0020}-\u{E007F}]+$/u;
const MAX_FAVICON_CACHE_BYTES = 4 * 1024 * 1024;
const FAVICON_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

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

function collectFolders(folder, parents, parentFolder = null) {
  parents.set(folder.id, parentFolder);

  for (const child of folder.children || []) {
    if (!child.url) {
      collectFolders(child, parents, folder);
    }
  }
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
  bookmarkGrid.style.setProperty("--card-size", `${viewSettings.cardSize}px`);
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
  cardSizeInput.value = String(viewSettings.cardSize);
}

function normalizeViewSettings(value) {
  const stored = value && typeof value === "object" ? value : {};
  return {
    sortBy: SORT_OPTIONS.includes(stored.sortBy) ? stored.sortBy : "original",
    displayMode: DISPLAY_MODES.includes(stored.displayMode) ? stored.displayMode : "list",
    showIcon: typeof stored.showIcon === "boolean" ? stored.showIcon : true,
    showTitle: typeof stored.showTitle === "boolean" ? stored.showTitle : true,
    cardSize: Number.isInteger(stored.cardSize) && stored.cardSize >= 160 && stored.cardSize <= 360
      ? stored.cardSize
      : 320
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

function loadCurrentFolderSettings() {
  activeSettingsKey = getSettingsKey();
  viewSettings = viewSettingsByFolder[activeSettingsKey] || { ...legacyViewSettings };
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
    showTitle: document.querySelector("#show-title").checked,
    cardSize: Number(cardSizeInput.value)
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
    if (event.button !== 0) {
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
  if (card instanceof HTMLAnchorElement) {
    card.href = bookmark.url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
    card.setAttribute("aria-label", `在新分頁開啟：${bookmark.title || "未命名書籤"}`);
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

  if (!selectedFolder) {
    for (const item of sortItems(rootItems)) {
      bookmarkGrid.append(item.url ? createBookmarkCard(item) : createFolderCard(item));
    }
    animateFolderTransition(direction);
    if (!rootItems.length) {
      showEmptyMessage("目前沒有書籤資料夾。新增的 Chrome 書籤會自動顯示在這裡。");
    }
    return;
  }

  const children = selectedFolder.children || [];
  for (const child of sortItems(children)) {
    bookmarkGrid.append(child.url ? createBookmarkCard({
      id: child.id,
      title: getNodeTitle(child),
      url: child.url
    }) : createFolderCard(child));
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

    const root = tree && tree[0];
    if (!root) {
      showEmptyMessage("Chrome 沒有傳回書籤資料。");
      return;
    }

    const rootChildren = root.children || [];
    rootFolders = rootChildren.filter((child) => !child.url);
    rootItems = rootChildren.map((child) => child.url
      ? { ...child, title: getNodeTitle(child), folderPath: [] }
      : child);
    folderParents = new Map();
    for (const folder of rootFolders) {
      collectFolders(folder, folderParents);
    }
    selectedFolder = null;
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
      legacyViewSettings.displayMode = "list";
      bookmarkHomeFolder = rootFolders.find((folder) => folder.folderType === "bookmarks-bar") ||
        rootFolders[0] ||
        null;
      selectedFolder = bookmarkHomeFolder;
      viewSettingsButton.disabled = false;
      render();
    });
  });
}

viewSettingsButton.addEventListener("click", () => {
  setViewSettingsOpen(viewSettingsPanel.hidden);
});

homeButton.addEventListener("click", () => {
  if (!bookmarkHomeFolder || selectedFolder === bookmarkHomeFolder) {
    return;
  }
  selectedFolder = bookmarkHomeFolder;
  render("back");
});

viewSettingsPanel.addEventListener("change", (event) => {
  if (event.target.matches('input[type="radio"], input[type="checkbox"]')) {
    saveViewSettings();
  }
});

cardSizeInput.addEventListener("input", () => {
  viewSettings.cardSize = Number(cardSizeInput.value);
  applyViewSettings();
});
cardSizeInput.addEventListener("change", saveViewSettings);

document.addEventListener("click", (event) => {
  if (!viewSettingsPanel.contains(event.target) && !viewSettingsButton.contains(event.target)) {
    setViewSettingsOpen(false);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setViewSettingsOpen(false);
  }
});

backButton.addEventListener("click", () => {
  selectedFolder = folderParents.get(selectedFolder.id) || null;
  render("back");
});

initialize();
