const api = globalThis.browser;
const $ = (id) => document.getElementById(id);

let state = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function note(text, isError = false) {
  const node = $("actionNote");
  node.textContent = text;
  node.style.color = isError ? "var(--danger)" : "var(--muted)";
}

async function send(message) {
  try {
    return await api.runtime.sendMessage(message);
  } catch (err) {
    const text = String(err?.message ?? err);
    note(text, true);
    return { ok: false, error: text };
  }
}

function renderHost(host) {
  const pill = $("hostPill");
  const box = $("hostBox");
  box.textContent = "";

  if (host?.ok) {
    pill.textContent = "Host ready";
    pill.className = "pill ok";
  } else {
    pill.textContent = "Host missing";
    pill.className = "pill bad";
  }

  const rows = [
    ["Status", host?.ok ? "Connected" : host?.error || "Not available"],
    ["Host version", host?.hostVersion ?? "—"],
    ["mpv", host?.mpv || "not found in PATH"],
    ["yt-dlp", host?.ytdlp || "not found in PATH"],
  ];
  for (const [label, value] of rows) {
    const row = el("div", "row-item");
    row.append(el("span", "label", label), el("span", "", String(value)));
    box.append(row);
  }
}

function render() {
  if (!state) return;
  const { settings, host } = state;
  renderHost(host);
  $("enabledToggle").checked = settings.enabled;
  $("ytToggle").checked = settings.interceptOnYouTube;
  $("qualitySelect").value = settings.quality;
  $("cookiesSelect").value = settings.cookiesFromBrowser;
}

async function refresh() {
  state = await send({ type: "getState", url: "" });
  render();
}

async function updateSetting(patch, message) {
  const result = await send({ type: "setSettings", patch });
  if (result?.ok) {
    state = { ...state, settings: result.settings };
    render();
    if (message) note(message);
  }
}

$("enabledToggle").addEventListener("change", async () => {
  const enabled = $("enabledToggle").checked;
  await updateSetting({ enabled }, enabled ? "Link interception enabled." : "Link interception paused.");
});

$("ytToggle").addEventListener("change", async () => {
  const val = $("ytToggle").checked;
  await updateSetting(
    { interceptOnYouTube: val },
    val ? "Also intercepting on youtube.com." : "youtube.com links left to the browser.",
  );
});

$("qualitySelect").addEventListener("change", async () => {
  await updateSetting({ quality: $("qualitySelect").value }, "Quality updated for new mpv windows.");
});

$("cookiesSelect").addEventListener("change", async () => {
  await updateSetting(
    { cookiesFromBrowser: $("cookiesSelect").value },
    "Cookie setting updated for new mpv windows.",
  );
});

refresh().catch((err) => note(String(err?.message ?? err), true));
