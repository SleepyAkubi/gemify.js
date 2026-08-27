// ==UserScript==
// @name         Safe Steam Gemify
// @namespace    https://steamcommunity.com/
// @version      1.0.0
// @description  Select Community Inventory cards and turn them into gems one at a time.
// @match        https://steamcommunity.com/id/*/inventory*
// @match        https://steamcommunity.com/profiles/*/inventory*
// @match        https://steamcommunity.com/my/inventory*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    "use strict";

    var DEFAULT_DELAY_MS = 4000;
    var MIN_DELAY_MS = 1000;
    var MAX_DELAY_MS = 60000;
    var MAX_ATTEMPTS = 3;
    var STORAGE_KEY = "safe-steam-gemify-delay-ms";

    var state = {
        selecting: false,
        running: false,
        selected: new Map()
    };

    var primaryButton;
    var settingsButton;

    function getDelayMs() {
        var value = Number(window.localStorage.getItem(STORAGE_KEY));

        if (!Number.isInteger(value) || value < MIN_DELAY_MS || value > MAX_DELAY_MS) {
            return DEFAULT_DELAY_MS;
        }

        return value;
    }

    function setDelayMs(value) {
        window.localStorage.setItem(STORAGE_KEY, String(value));
    }

    function wait(ms) {
        return new Promise(function (resolve) {
            window.setTimeout(resolve, ms);
        });
    }

    function showAlert(title, message) {
        if (typeof window.ShowAlertDialog === "function") {
            window.ShowAlertDialog(title, message);
        } else {
            window.alert(title + "\n\n" + message.replace(/<[^>]*>/g, ""));
        }
    }

    function SteamButton(container, colour, text, onClick) {
        var holder = document.createElement("div");
        holder.className = "flipthis-wrapper";

        var link = document.createElement("a");
        link.href = "#";

        var inner = document.createElement("div");
        inner.className = colour === "green"
            ? "btn_small btn_green_white_innerfade"
            : "btn_small btn_grey_white_innerfade";

        var label = document.createElement("span");
        label.textContent = text;

        inner.appendChild(label);
        link.appendChild(inner);
        holder.appendChild(link);
        container.appendChild(holder);

        var handler = onClick;

        link.addEventListener("click", function (event) {
            event.preventDefault();
            if (typeof handler === "function") {
                handler();
            }
        });

        return {
            setText: function (newText) {
                label.textContent = newText;
            },
            setClick: function (newHandler) {
                handler = newHandler;
            }
        };
    }

    function findInventoryAsset(button, assetid) {
        var element = button;

        while (element) {
            var item = element.rgItem;
            if (item && String(item.assetid || item.id) === String(assetid)) {
                return item;
            }
            element = element.parentNode;
        }

        var inventory = window.g_ActiveInventory;

        if (inventory) {
            if (inventory.m_rgAssets && inventory.m_rgAssets[assetid]) {
                return inventory.m_rgAssets[assetid];
            }

            if (inventory.rgInventory && inventory.rgInventory[assetid]) {
                return inventory.rgInventory[assetid];
            }
        }

        return null;
    }

    function getGooAppId(asset) {
        if (!asset) {
            return null;
        }

        if (asset.market_fee_app) {
            return asset.market_fee_app;
        }

        if (asset.description && asset.description.market_fee_app) {
            return asset.description.market_fee_app;
        }

        var actions = asset.owner_actions || [];

        for (var i = 0; i < actions.length; i++) {
            var match = /GetGooValue\s*\(\s*[^,]+,\s*[^,]+,\s*(\d+)/.exec(
                String(actions[i].link || "")
            );

            if (match) {
                return match[1];
            }
        }

        return null;
    }

    function restoreSelection(job) {
        if (job.tile) {
            job.tile.style.border = job.originalBorder;
        }
    }

    function clearSelection() {
        state.selected.forEach(restoreSelection);
        state.selected.clear();
    }

    function updatePrimaryButton() {
        if (state.running || !primaryButton) {
            return;
        }

        if (state.selecting) {
            primaryButton.setText("Gemify Selections (" + state.selected.size + ")");
            primaryButton.setClick(gemifySelected);
        } else {
            primaryButton.setText("Gemify Multiple");
            primaryButton.setClick(beginSelection);
        }
    }

    function toggleSelection(job) {
        var key = String(job.assetid);

        if (state.selected.has(key)) {
            restoreSelection(state.selected.get(key));
            state.selected.delete(key);
        } else {
            job.originalBorder = job.tile ? job.tile.style.border : "";
            if (job.tile) {
                job.tile.style.boxSizing = "border-box";
                job.tile.style.border = "2px dashed red";
            }
            state.selected.set(key, job);
        }

        updatePrimaryButton();
    }

    function bindGemifiableItem(button) {
        if (button.dataset.safeSteamGemifyBound === "1") {
            return false;
        }

        var hash = button.getAttribute("href") || "";
        if (hash.substring(0, 7) !== "#753_6_") {
            return false;
        }

        var location = window.ReadInventoryHash && window.ReadInventoryHash(hash);
        if (!location || !location.assetid) {
            return false;
        }

        var asset = findInventoryAsset(button, location.assetid);
        var gameAppId = getGooAppId(asset);

        if (!gameAppId) {
            return false;
        }

        var tile = button.parentNode && button.parentNode.parentNode;
        var job = {
            appid: String(gameAppId),
            contextid: String(asset.contextid || location.contextid),
            assetid: String(asset.assetid || asset.id || location.assetid),
            inventoryAppid: String(location.appid),
            tile: tile,
            originalBorder: ""
        };

        button.dataset.safeSteamGemifyBound = "1";

        button.addEventListener("click", function (event) {
            if (!state.selecting || state.running) {
                return;
            }

            event.preventDefault();
            event.stopImmediatePropagation();
            toggleSelection(job);
        }, true);

        return true;
    }

    function beginSelection() {
        if (state.running) {
            return;
        }

        clearSelection();
        state.selecting = true;

        var buttons = document.getElementsByClassName("inventory_item_link");
        var boundCount = 0;

        for (var i = 0; i < buttons.length; i++) {
            if (bindGemifiableItem(buttons[i])) {
                boundCount++;
            }
        }

        updatePrimaryButton();

        if (!boundCount) {
            showAlert(
                "Gemify",
                "No gemifiable Community Inventory items are currently visible. Wait for the inventory to finish loading, then try again."
            );
        }
    }

    function endpoint(path) {
        var profileUrl = String(window.g_strProfileURL || "").replace(/\/$/, "");
        if (!profileUrl) {
            throw new Error("Steam profile data is not loaded.");
        }
        return profileUrl + path;
    }

    function requestError(action, status, error) {
        var detail = error || status || "unknown network error";
        return new Error(action + " failed: " + detail);
    }

    function grindOnce(job) {
        return new Promise(function (resolve, reject) {
            if (!window.$J || !window.g_sessionID) {
                reject(new Error("Steam inventory data is not ready."));
                return;
            }

            var params = {
                sessionid: window.g_sessionID,
                appid: job.appid,
                assetid: job.assetid,
                contextid: job.contextid
            };

            window.$J.get(endpoint("/ajaxgetgoovalue/"), params)
                .done(function (data) {
                    if (!data || data.goo_value == null) {
                        reject(new Error("Steam did not return a gem value."));
                        return;
                    }

                    params.goo_value_expected = data.goo_value;

                    window.$J.post(endpoint("/ajaxgrindintogoo/"), params)
                        .done(function (response) {
                            if (
                                response &&
                                response.success !== undefined &&
                                Number(response.success) !== 1
                            ) {
                                reject(new Error("Steam rejected the gemification request."));
                                return;
                            }

                            resolve(response);
                        })
                        .fail(function (_xhr, status, error) {
                            reject(requestError("Gemification request", status, error));
                        });
                })
                .fail(function (_xhr, status, error) {
                    reject(requestError("Gem-value request", status, error));
                });
        });
    }

    async function grindWithRetry(job) {
        var lastError;

        for (var attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                await grindOnce(job);
                return;
            } catch (error) {
                lastError = error;

                if (attempt < MAX_ATTEMPTS) {
                    await wait(Math.max(getDelayMs(), attempt * 2000));
                }
            }
        }

        throw lastError;
    }

    function fadeCompletedItem(job) {
        var element = document.getElementById(
            "item" + job.inventoryAppid + "_" + job.contextid + "_" + job.assetid
        );

        if (element && element.parentNode) {
            element.parentNode.style.opacity = "0.3";
        }
    }

    async function gemifySelected() {
        if (state.running) {
            return;
        }

        var jobs = Array.from(state.selected.values());

        if (!jobs.length) {
            showAlert("Gemify", "Select at least one card first.");
            return;
        }

        state.running = true;
        primaryButton.setClick(null);

        for (var i = 0; i < jobs.length; i++) {
            var job = jobs[i];
            primaryButton.setText("Gemifying " + (i + 1) + " of " + jobs.length + "…");

            try {
                await grindWithRetry(job);
            } catch (error) {
                state.running = false;
                primaryButton.setText("Reload inventory");
                primaryButton.setClick(function () {
                    window.location.reload();
                });

                showAlert(
                    "Gemify stopped",
                    "Steam did not complete an item after " + MAX_ATTEMPTS +
                        " attempts. No further requests were sent. Reload the inventory before trying again."
                );
                return;
            }

            fadeCompletedItem(job);

            if (i < jobs.length - 1) {
                await wait(getDelayMs());
            }
        }

        state.running = false;
            window.location.reload();
    }

    function showSettings() {
        if (state.running) {
            showAlert("Gemify settings", "Settings cannot be changed while items are being processed.");
            return;
        }

        var existing = document.getElementById("safe-steam-gemify-settings");
        if (existing) {
            existing.remove();
        }

        var overlay = document.createElement("div");
        overlay.id = "safe-steam-gemify-settings";
        overlay.style.cssText = [
            "position:fixed", "inset:0", "z-index:100000",
            "display:flex", "align-items:center", "justify-content:center",
            "background:rgba(0,0,0,.6)", "font-family:Arial,sans-serif"
        ].join(";");

        var dialog = document.createElement("div");
        dialog.style.cssText = [
            "width:360px", "padding:22px", "border:1px solid #66c0f4",
            "background:#1b2838", "color:#d6d7d8", "box-shadow:0 10px 40px #000"
        ].join(";");

        var title = document.createElement("h2");
        title.textContent = "Gemify settings";
        title.style.margin = "0 0 16px";

        var description = document.createElement("p");
        description.textContent = "Delay between completed cards (milliseconds). Higher values are gentler on Steam.";
        description.style.margin = "0 0 10px";

        var input = document.createElement("input");
        input.type = "number";
        input.min = String(MIN_DELAY_MS);
        input.max = String(MAX_DELAY_MS);
        input.step = "500";
        input.value = String(getDelayMs());
        input.style.cssText = "box-sizing:border-box;width:100%;margin-bottom:8px;padding:8px;background:#000;color:#fff;border:1px solid #777";

        var hint = document.createElement("p");
        hint.textContent = "Allowed range: 1,000–60,000 ms. Default: 4,000 ms.";
        hint.style.cssText = "margin:0 0 16px;color:#8f98a0;font-size:12px";

        var error = document.createElement("p");
        error.style.cssText = "display:none;margin:0 0 10px;color:#ff7b7b";

        var actions = document.createElement("div");
        actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end";

        var cancel = document.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Cancel";

        var save = document.createElement("button");
        save.type = "button";
        save.textContent = "Save";

        function close() {
            overlay.remove();
        }

        cancel.addEventListener("click", close);
        overlay.addEventListener("click", function (event) {
            if (event.target === overlay) {
                close();
            }
        });

        save.addEventListener("click", function () {
            var value = Number(input.value);

            if (!Number.isInteger(value) || value < MIN_DELAY_MS || value > MAX_DELAY_MS) {
                error.textContent = "Enter a whole number from " + MIN_DELAY_MS + " to " + MAX_DELAY_MS + ".";
                error.style.display = "block";
                return;
            }

            setDelayMs(value);
            close();
        });

        actions.appendChild(cancel);
        actions.appendChild(save);
        dialog.appendChild(title);
        dialog.appendChild(description);
        dialog.appendChild(input);
        dialog.appendChild(hint);
        dialog.appendChild(error);
        dialog.appendChild(actions);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        input.focus();
        input.select();
    }

    function installButtons() {
        var container = document.querySelector(".filter_ctn.inventory_filters");
        if (!container || container.dataset.safeSteamGemifyInstalled === "1") {
            return false;
        }

        container.dataset.safeSteamGemifyInstalled = "1";
        primaryButton = SteamButton(container, "green", "Gemify Multiple", beginSelection);
        settingsButton = SteamButton(container, "grey", "Gemify Settings", showSettings);
        return true;
    }

    var attempts = 0;
    var installer = window.setInterval(function () {
        if (installButtons() || attempts++ >= 120) {
            window.clearInterval(installer);
        }
    }, 500);
})();
