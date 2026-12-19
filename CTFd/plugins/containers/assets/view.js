(function () {
    "use strict";

    var win = window;
    var doc = document;

    function challengeData() {
        if (win.CTFd && CTFd._internal && CTFd._internal.challenge) {
            return CTFd._internal.challenge.data || {};
        }
        return {};
    }

    // Shared state survives script reloads (CTFd reloads this view script for
    // every challenge open and reuses the same modal DOM element).
    var state = win.__ctfdContainersState;
    if (!state) {
        state = win.__ctfdContainersState = {
            generation: 0,
            challengeId: null,
            actionSeq: 0,
            pollTimer: null,
            domTimer: null,
        };
    } else {
        if (state.pollTimer) clearTimeout(state.pollTimer);
        if (state.domTimer) clearTimeout(state.domTimer);
        state.pollTimer = null;
        state.domTimer = null;
    }
    state.generation += 1;
    state.actionSeq += 1;
    state.challengeId = null;

    function cancelDomTimer() {
        if (state.domTimer) {
            clearTimeout(state.domTimer);
            state.domTimer = null;
        }
    }

    function cancelPollTimer() {
        if (state.pollTimer) {
            clearTimeout(state.pollTimer);
            state.pollTimer = null;
        }
    }

    function cancelTimers() {
        cancelDomTimer();
        cancelPollTimer();
    }

    function isCurrentChallenge(cid, gen) {
        return state.generation === gen && state.challengeId === cid;
    }

    function isCurrentAction(cid, gen, seq) {
        return isCurrentChallenge(cid, gen) && state.actionSeq === seq;
    }

    function findPanel(cid) {
        var panels = doc.querySelectorAll(".deployment-actions");
        for (var i = panels.length - 1; i >= 0; i -= 1) {
            var value = parseInt(panels[i].getAttribute("data-challenge-id"), 10);
            if (value === cid) return panels[i];
        }
        return null;
    }

    function panelEl(panel, id) {
        return panel ? panel.querySelector("#" + id) : null;
    }

    function setAlert(panel, message, isError) {
        var alert = panelEl(panel, "deployment-info");
        if (!alert) return null;
        alert.textContent = "";
        alert.classList.toggle("alert-danger", !!isError);
        if (message !== undefined && message !== null) {
            alert.append(message);
        }
        return alert;
    }

    function setButtonsDisabled(panel, disabled) {
        ["create-chal", "extend-chal", "terminate-chal"].forEach(function (id) {
            var button = panelEl(panel, id);
            if (button) button.disabled = disabled;
        });
    }

    function enableButtons(panel) {
        setButtonsDisabled(panel, false);
    }

    function endTerminateConfirm(button) {
        if (!button || button.dataset.confirming !== "1") return;
        clearTimeout(parseInt(button.dataset.resetTimer || "0", 10));
        button.dataset.confirming = "0";
        button.classList.remove("terminate-confirming");
        if (button.dataset.originalHtml) {
            button.innerHTML = button.dataset.originalHtml;
            delete button.dataset.originalHtml;
        }
    }

    function resetTerminateButton(panel) {
        endTerminateConfirm(panelEl(panel, "terminate-chal"));
    }

    function beginTerminateConfirm(button) {
        button.dataset.confirming = "1";
        button.dataset.originalHtml = button.innerHTML;
        button.classList.add("terminate-confirming");
        button.textContent = "Click again to confirm";
        button.dataset.resetTimer = String(setTimeout(function () {
            endTerminateConfirm(button);
        }, 5000));
    }

    function setRenewLabel(panel, minutes) {
        var button = panelEl(panel, "extend-chal");
        if (!button || !minutes) return;
        var label = button.querySelector("small");
        if (label) {
            label.textContent = " Extend +" + minutes + "m ";
        }
    }

    function resetAlert(panel) {
        var alert = setAlert(panel, "");
        if (alert) {
            var spinner = doc.createElement("div");
            spinner.className = "spinner-border text-primary";
            spinner.setAttribute("role", "status");
            var hidden = doc.createElement("span");
            hidden.className = "visually-hidden";
            hidden.textContent = "Loading...";
            spinner.appendChild(hidden);
            alert.appendChild(spinner);
        }
        setButtonsDisabled(panel, true);
        return alert;
    }

    function toggleChallengeCreate(panel) {
        var btn = panelEl(panel, "create-chal");
        if (btn) btn.classList.remove("d-none");
    }

    function hideChallengeCreate(panel) {
        var btn = panelEl(panel, "create-chal");
        if (btn) btn.classList.add("d-none");
    }

    function toggleChallengeUpdate(panel) {
        ["extend-chal", "terminate-chal"].forEach(function (id) {
            var btn = panelEl(panel, id);
            if (btn) btn.classList.remove("d-none");
        });
    }

    function hideChallengeUpdate(panel) {
        ["extend-chal", "terminate-chal"].forEach(function (id) {
            var btn = panelEl(panel, id);
            if (btn) btn.classList.add("d-none");
        });
        resetTerminateButton(panel);
    }

    function formatExpiry(timestampMs) {
        if (!timestampMs) return "unknown";
        var secondsLeft = Math.ceil((timestampMs - Date.now()) / 1000);
        if (secondsLeft < 0) {
            return "Expired";
        } else if (secondsLeft < 60) {
            return "Expires in " + secondsLeft + " seconds";
        }
        return "Expires in " + Math.ceil(secondsLeft / 60) + " minutes";
    }

    function appendLink(parent, url) {
        var link = doc.createElement("a");
        link.href = url;
        link.textContent = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        parent.append(link, doc.createElement("br"));
    }

    function appendExtraInfo(parent, info) {
        if (!info) return;
        if (parent.lastChild && parent.lastChild.tagName === "BR") {
            parent.removeChild(parent.lastChild);
        }
        var small = doc.createElement("small");
        small.textContent = info;
        parent.append(doc.createElement("br"), small);
    }

    function renderConnectionInfo(connection, parent) {
        if (!connection) return;
        var info = connection.info;

        if (connection.type === "url_list" && connection.urls && connection.urls.length) {
            connection.urls.forEach(function (item) {
                appendLink(parent, item.url);
            });
            appendExtraInfo(parent, info);
            return;
        }

        var ports = connection.ports;
        var hasPorts = ports && Object.keys(ports).length > 0;
        var type = (connection.type || "").toLowerCase();

        if (type === "tcp" || type === "nc" || type === "ssh") {
            var targets = hasPorts ? Object.values(ports) : [connection.port];
            targets.forEach(function (external) {
                var code = doc.createElement("code");
                if (type === "ssh") {
                    code.textContent = "ssh -p " + external + " user@" + connection.host;
                } else {
                    code.textContent = "nc " + connection.host + " " + external;
                }
                parent.append(code, doc.createElement("br"));
            });
        } else if (type === "http" || type === "https" || type === "web" || type === "url") {
            var scheme = type === "https"
                ? "https://"
                : type === "http"
                    ? "http://"
                    : win.location.protocol + "//";
            var hosts = hasPorts
                ? Object.values(ports).map(function (external) {
                    var port = type === "https" && Number(external) === 443 ? "" : ":" + external;
                    return scheme + connection.host + port;
                })
                : [scheme + connection.host
                    + (type === "https" && Number(connection.port) === 443 ? "" : ":" + connection.port)];
            hosts.forEach(function (url) { appendLink(parent, url); });
        } else {
            var pairs = hasPorts
                ? Object.values(ports).map(function (external) {
                    return connection.host + ":" + external;
                })
                : [connection.host + ":" + connection.port];
            pairs.forEach(function (pair) {
                var code = doc.createElement("code");
                code.textContent = pair;
                parent.append(code, doc.createElement("br"));
            });
        }

        appendExtraInfo(parent, info);
    }

    function applyInstancePayload(panel, data) {
        var alert = setAlert(panel, "");
        if (!alert) return;

        if (data.renew_minutes) {
            setRenewLabel(panel, data.renew_minutes);
        } else if (panel && panel.dataset.renewMinutes) {
            setRenewLabel(panel, panel.dataset.renewMinutes);
        }

        var expires = doc.createElement("span");
        expires.textContent = formatExpiry(data.expires_at);
        alert.append(expires, doc.createElement("br"));
        renderConnectionInfo(data.connection, alert);

        if (data.status === "provisioning" || data.instance_status === "provisioning") {
            var note = doc.createElement("small");
            note.className = "text-muted d-block";
            note.textContent = "Container is still starting up - this page refreshes automatically.";
            alert.appendChild(note);
        }
    }

    function showError(panel, message) {
        setAlert(panel, message || "Unknown error", true);
        hideChallengeUpdate(panel);
        toggleChallengeCreate(panel);
    }

    function scheduleProvisioningPoll(cid, gen) {
        cancelPollTimer();
        if (!isCurrentChallenge(cid, gen)) return;
        state.pollTimer = setTimeout(function () {
            state.pollTimer = null;
            if (!isCurrentChallenge(cid, gen)) return;
            viewContainerInfo(cid, gen);
        }, 5000);
    }

    function viewContainerInfo(cid, gen) {
        if (!isCurrentChallenge(cid, gen)) return;
        var panel = findPanel(cid);
        if (!panel) return;

        var seq = ++state.actionSeq;
        cancelPollTimer();
        resetAlert(panel);

        fetch("/api/v1/containers/info/" + cid, {
            method: "GET",
            headers: {
                "Accept": "application/json",
                "CSRF-Token": init.csrfNonce,
            },
        })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (!currentPanel) return;

                if (data.error) {
                    showError(currentPanel, data.error);
                    return;
                }
                if (data.status === "not_found") {
                    setAlert(currentPanel, "No active instance. Click 'Fetch Instance' to start.");
                    hideChallengeUpdate(currentPanel);
                    toggleChallengeCreate(currentPanel);
                    return;
                }
                if (data.status === "running" || data.status === "provisioning") {
                    applyInstancePayload(currentPanel, data);
                    hideChallengeCreate(currentPanel);
                    toggleChallengeUpdate(currentPanel);
                    if (data.status === "provisioning") {
                        scheduleProvisioningPoll(cid, gen);
                    }
                    return;
                }
                showError(currentPanel, data.error || ("Unknown status: " + data.status));
            })
            .catch(function (error) {
                console.error("[Container] Fetch error:", error);
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) showError(currentPanel, "Error fetching container info.");
            })
            .finally(function () {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) enableButtons(currentPanel);
            });
    }

    function container_request(challenge_id) {
        var cid = parseInt(challenge_id, 10);
        if (isNaN(cid) || state.challengeId !== cid) return;
        var gen = state.generation;
        var panel = findPanel(cid);
        if (!panel || !isCurrentChallenge(cid, gen)) return;

        var seq = ++state.actionSeq;
        cancelPollTimer();
        resetAlert(panel);

        fetch("/api/v1/containers/request", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "CSRF-Token": init.csrfNonce,
            },
            body: JSON.stringify({ challenge_id: cid }),
        })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (!currentPanel) return;
                if (data.error) {
                    showError(currentPanel, data.error);
                    return;
                }
                applyInstancePayload(currentPanel, data);
                hideChallengeCreate(currentPanel);
                toggleChallengeUpdate(currentPanel);
                if (data.status === "created" || data.status === "provisioning") {
                    scheduleProvisioningPoll(cid, gen);
                }
            })
            .catch(function (error) {
                console.error("[Container] Request error:", error);
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) showError(currentPanel, "Error requesting container.");
            })
            .finally(function () {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) enableButtons(currentPanel);
            });
    }

    function container_renew(challenge_id) {
        var cid = parseInt(challenge_id, 10);
        if (isNaN(cid) || state.challengeId !== cid) return;
        var gen = state.generation;
        var panel = findPanel(cid);
        if (!panel || !isCurrentChallenge(cid, gen)) return;

        var seq = ++state.actionSeq;
        cancelPollTimer();
        resetAlert(panel);

        fetch("/api/v1/containers/renew", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "CSRF-Token": init.csrfNonce,
            },
            body: JSON.stringify({ challenge_id: cid }),
        })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                if (!isCurrentAction(cid, gen, seq)) return;
                if (data.error) {
                    var currentPanel = findPanel(cid);
                    if (currentPanel) showError(currentPanel, data.error);
                    return;
                }
                viewContainerInfo(cid, gen);
            })
            .catch(function (error) {
                console.error("[Container] Renew error:", error);
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) showError(currentPanel, "Error renewing container.");
            })
            .finally(function () {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) enableButtons(currentPanel);
            });
    }

    function container_stop(challenge_id) {
        var cid = parseInt(challenge_id, 10);
        if (isNaN(cid) || state.challengeId !== cid) return;
        var gen = state.generation;
        var panel = findPanel(cid);
        if (!panel || !isCurrentChallenge(cid, gen)) return;

        var seq = ++state.actionSeq;
        cancelPollTimer();
        resetAlert(panel);

        fetch("/api/v1/containers/stop", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json",
                "CSRF-Token": init.csrfNonce,
            },
            body: JSON.stringify({ challenge_id: cid }),
        })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (!currentPanel) return;
                if (data.error) {
                    showError(currentPanel, data.error);
                    return;
                }
                setAlert(currentPanel, "Instance terminated.");
                hideChallengeUpdate(currentPanel);
                toggleChallengeCreate(currentPanel);
            })
            .catch(function (error) {
                console.error("[Container] Stop error:", error);
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) showError(currentPanel, "Error stopping container.");
            })
            .finally(function () {
                if (!isCurrentAction(cid, gen, seq)) return;
                var currentPanel = findPanel(cid);
                if (currentPanel) enableButtons(currentPanel);
            });
    }

    function container_terminate(challenge_id) {
        var cid = parseInt(challenge_id, 10);
        if (isNaN(cid) || state.challengeId !== cid) return;
        var panel = findPanel(cid);
        if (!panel) return;
        var button = panelEl(panel, "terminate-chal");
        if (!button) return;

        if (button.dataset.confirming !== "1") {
            beginTerminateConfirm(button);
            return;
        }

        endTerminateConfirm(button);
        container_stop(cid);
    }

    function waitForPanel(cid, gen, callback) {
        cancelDomTimer();
        var deadline = Date.now() + 5000;
        function attempt() {
            state.domTimer = null;
            if (!isCurrentChallenge(cid, gen)) return;
            var panel = findPanel(cid);
            if (panel) {
                callback(panel);
                return;
            }
            if (Date.now() < deadline) {
                state.domTimer = setTimeout(attempt, 100);
            }
        }
        attempt();
    }

    function preRender() {
        cancelTimers();
        state.generation += 1;
        state.actionSeq += 1;
        var data = challengeData();
        var cid = parseInt(data.id, 10);
        state.challengeId = isNaN(cid) ? null : cid;
    }

    function postRender() {
        var data = challengeData();
        var cid = parseInt(data.id, 10);
        if (isNaN(cid)) return;
        var gen = state.generation;
        state.challengeId = cid;
        waitForPanel(cid, gen, function (panel) {
            if (!isCurrentChallenge(cid, gen)) return;
            resetTerminateButton(panel);
            hideChallengeUpdate(panel);
            toggleChallengeCreate(panel);
            viewContainerInfo(cid, gen);
        });
    }

    win.container_request = container_request;
    win.container_renew = container_renew;
    win.container_terminate = container_terminate;

    if (win.CTFd && CTFd._internal && CTFd._internal.challenge) {
        CTFd._internal.challenge.data = undefined;
        CTFd._internal.challenge.renderer = null;
        CTFd._internal.challenge.preRender = preRender;
        CTFd._internal.challenge.render = null;
        CTFd._internal.challenge.postRender = postRender;
        CTFd._internal.challenge.submit = function (preview) {
            var challenge_id = parseInt(CTFd.lib.$("#challenge-id").val());
            var submission = CTFd.lib.$("#challenge-input").val().trim();
            var body = {
                challenge_id: challenge_id,
                submission: submission,
            };
            var params = {};
            if (preview) {
                params["preview"] = true;
            }
            return CTFd.api.post_challenge_attempt(params, body).then(function (response) {
                return response;
            });
        };
    }
})();
