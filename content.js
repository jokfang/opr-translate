let isEnabled = true;

chrome.storage.sync.get(["enabled"], (result) => {
    isEnabled = result.enabled ?? true;
});

chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "TOGGLE_TRANSLATION") {
        isEnabled = message.enabled;
        console.log("✅ OPR Translator chargé sur Army Forge");

        if (isEnabled) {
            location.reload(); // recharge pour réappliquer traduction
        } else {
            location.reload(); // recharge pour revenir en anglais
        }
    }
});