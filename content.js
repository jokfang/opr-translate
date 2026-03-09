let isEnabled = true;

chrome.storage.sync.get(["enabled"], (result) => {
    isEnabled = result.enabled ?? true;
});

chrome.runtime.onMessage.addListener((message) => {
    if (message.type !== "TOGGLE_TRANSLATION") return;
    isEnabled = message.enabled;
    location.reload();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync" || !changes.enabled) return;
    const nextEnabled = changes.enabled.newValue ?? true;
    if (nextEnabled === isEnabled) return;
    isEnabled = nextEnabled;
    location.reload();
});
