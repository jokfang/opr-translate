document.addEventListener("DOMContentLoaded", () => {
    const toggleBtn = document.getElementById("toggleBtn");
    const statusText = document.getElementById("statusText");

    chrome.storage.sync.get(["enabled"], (result) => {
        const isEnabled = result.enabled ?? true;
        updateUI(isEnabled);
    });

    toggleBtn.addEventListener("click", () => {
        chrome.storage.sync.get(["enabled"], (result) => {
            const newState = !(result.enabled ?? true);

            chrome.storage.sync.set({ enabled: newState }, () => {
                updateUI(newState);

                // Notifier la page active
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        type: "TOGGLE_TRANSLATION",
                        enabled: newState
                    });
                });
            });
        });
    });

    function updateUI(enabled) {
        toggleBtn.textContent = enabled ? "D\u00E9sactiver" : "Activer";
        toggleBtn.className = enabled ? "on" : "off";
        statusText.textContent = enabled
            ? "Extension active sur Army Forge"
            : "Extension d\u00E9sactiv\u00E9e sur Army Forge";
    }
});
