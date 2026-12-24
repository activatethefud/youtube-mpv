const api = globalThis.browser;
const $ = (id) => document.getElementById(id);

let currentUrl = "";
let state = null;

async function send(message) {
  try {
    return await api.runtime.sendMessage(message);
  } catch (err) {
    const text = String(err?.message ?? err);
    note(text, true);
    return { ok: false, error: text };
  }
}

function note(text, isError = false) {
  const node = $("actionNote");
  node.textContent = text;
  node.style.color = isError ? "var(--danger)" : "var(--muted)";
}

function render() {
  if (!state) return;
  const { settings, host, currentVideo } = state;

  const pill = $("hostPill");
  if (host?.ok) {
    pill.textContent = "Host ready";
    pill.className = "pill ok";
    $("hostWarning").classList.add("hidden");
  } else {
    pill.textContent = "Host missing";
    pill.className = "pill bad";
    $("hostWarning").classList.remove("hidden");
    $("hostWarningText").textContent = host?.error || "Native host is not installed or not responding.";
  }

  let hostname = "";
  try {
    hostname = new URL(currentUrl).hostname;
  } catch {
    hostname = "";
  }
  $("pageHost").textContent = hostname || "Not a website";

  const openBtn = $("openCurrentBtn");
  if (currentVideo) {
    $("videoLine").textContent = currentVideo;
    $("videoLine").className = "muted";
    openBtn.disabled = false;
  } else {
    $("videoLine").textContent = currentUrl ? "Not a YouTube video page." : "Open a tab first.";
    openBtn.disabled = true;
  }

  $("enabledToggle").checked = settings.enabled;
  $("ytToggle").checked = settings.interceptOnYouTube;
  $("qualityLabel").textContent = `Quality: ${settings.quality === "best" ? "best" : `${settings.quality}p`}`;
}

async function refresh() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  currentUrl = tab?.url ?? "";
  state = await send({ type: "getState", url: currentUrl });
  if (state) render();
}

async function updateSetting(patch) {
  const result = await send({ type: "setSettings", patch });
  if (result?.ok) {
    state = { ...state, settings: result.settings };
    render();
  }
}

$("enabledToggle").addEventListener("change", async () => {
  await updateSetting({ enabled: $("enabledToggle").checked });
  note($("enabledToggle").checked ? "Links will open in mpv." : "Interception paused.");
});

$("ytToggle").addEventListener("change", async () => {
  await updateSetting({ interceptOnYouTube: $("ytToggle").checked });
  note($("ytToggle").checked ? "Also intercepting on youtube.com." : "Leaving youtube.com links to the browser.");
});

$("openCurrentBtn").addEventListener("click", async () => {
  if (!state?.currentVideo) return;
  note("Opening in mpv…");
  const result = await send({ type: "openUrl", url: state.currentVideo });
  if (result?.ok) note(result.mode === "queued" ? "Added to mpv queue." : "Opening in mpv.");
  else note(`mpv: ${result?.error || "failed"}`, true);
});

$("optionsLink").addEventListener("click", (event) => {
  event.preventDefault();
  api.runtime.openOptionsPage();
  window.close();
});

refresh().catch((err) => note(String(err?.message ?? err), true));
