    // ---------- 笔记面板与追溯链接 ----------
    // 笔记是稿子的旁注，未应用就切走要拦一下（hasUnappliedNotes）；
    // 笔记里提到的链接可以就地开一个内置浏览器看原文，不复用信源那套。

    var notesBaseline = "";
    var notesEditing = false;

    function hasUnappliedNotes() {
        return notesEditing && !$("notesPane").hidden && $("notesField").value !== notesBaseline;
    }

    function setNotesEditing(on) {
        notesEditing = on;
        $("notesPane").classList.toggle("editing", on);
        $("notesField").hidden = !on;
        $("notesFootView").hidden = on;
        $("notesFootEdit").hidden = !on;
        if (on) {
            $("notesLinks").hidden = true;
            $("notesProse").hidden = true;
            $("notesEmpty").hidden = true;
            $("notesField").focus();
        } else {
            renderNotesLinks();
        }
    }

    function enterNotesEdit() {
        if ($("notesPane").hidden) { return; }
        setNotesEditing(true);
    }

    function cancelNotesEdit() {
        if (!notesEditing) { return; }
        var dirty = $("notesField").value !== notesBaseline;
        $("notesField").value = notesBaseline;
        setNotesEditing(false);
        if (dirty) { toast("已放弃未应用的追溯改动"); }
    }

    function closeNotesPane() {
        closeNotesSite();
        if (notesEditing) {
            $("notesField").value = notesBaseline;
            setNotesEditing(false);
        }
        $("notesPane").hidden = true;
        $("main").classList.remove("with-notes");
        els.tools.querySelector('[data-tool="notes"]').setAttribute("aria-expanded", "false");
    }

    function showNotes() {
        if (!$("notesPane").hidden) { $("notesField").focus(); return; }
        var draft = S.draft;
        hostCall("notes").then(function (res) {
            if (S.draft !== draft || currentMode !== "work" || !$("notesPane").hidden) { return; }
            closeLibrary();
            closeFavorites();
            closePubPane();
            notesBaseline = $("notesField").value = res.text || "";
            setNotesEditing(false);
            $("notesPane").hidden = false;
            $("main").classList.add("with-notes");
            els.tools.querySelector('[data-tool="notes"]').setAttribute("aria-expanded", "true");
        }).catch(function (e) { toast(e.message, true); });
    }

    function applyNotes() {
        if (!hasUnappliedNotes()) { return; }
        var field = $("notesField");
        var controls = [field, $("btnNotesApply"), $("btnNotesCancel"), $("btnNotesClose")];
        controls.forEach(function (el) { el.disabled = true; });
        hostCall("saveNotes", { text: field.value }).then(function (res) {
            notesBaseline = field.value = res.draft.notes;
            S.draft.notes = res.draft.notes;
            setNotesEditing(false);
            markDirty();
            setStatus(res.message || "内部追溯已更新");
            toast(res.message || "内部追溯已更新");
        }).catch(function (e) { toast(e.message, true); }).finally(function () {
            controls.forEach(function (el) { el.disabled = false; });
        });
    }

    // ---------- 追溯链接：右侧内置浏览器看原文 ----------
    var notesLinkTimer = 0;
    var notesSiteOpen = false;
    var notesSiteRequest = 0;
    var notesSiteSize = null;
    var notesSiteNav = Promise.resolve();

    function noteLinkList(text) {
        var re = /https?:\/\/[^\s<>"'（）【】《》，。；：！？、]+/g;
        var src = String(text || "");
        var out = [], seen = {}, last = 0, m;
        var skip = /^(内部追溯|微信分享摘要|配图链接)$/;
        while ((m = re.exec(src)) !== null) {
            var block = src.slice(last, m.index);
            last = m.index + m[0].length;
            var url = m[0].replace(/[),.;]+$/, "");
            var lines = block.split(/\r?\n/).map(function (s) { return s.trim(); })
                .filter(function (s) { return s && !skip.test(s); });
            var label = lines.length ? lines[0] : "";
            var clause = "";
            for (var i = 1; i < lines.length; i++) {
                if (/^(条款|条号|引用)/.test(lines[i])) { clause = lines[i]; break; }
            }
            if (!clause) {
                var hit = label.match(/(?:条款|条号)[:：]\s*(.+)$/);
                if (hit) {
                    clause = "条款：" + hit[1].trim();
                    label = label.replace(hit[0], "").trim();
                }
            }
            if (seen[url]) { continue; }
            seen[url] = true;
            out.push({ url: url, label: (label || url).slice(0, 72), clause: clause.slice(0, 90) });
        }
        return out;
    }

    function notesProseLines(text, cardLabels) {
        var skip = /^(内部追溯|微信分享摘要|配图链接)$/;
        var out = [];
        String(text || "").split(/\r?\n/).forEach(function (raw) {
            var line = raw.trim();
            if (!line) { return; }
            if (skip.test(line)) { return; }
            if (/^https?:\/\//i.test(line)) { return; }
            if (cardLabels[line]) { return; }
            out.push(line);
        });
        return out;
    }

    function renderNotesProse(lines) {
        var box = $("notesProse");
        if (!box) { return; }
        box.innerHTML = "";
        if (!lines.length || notesEditing) { box.hidden = true; return; }
        lines.forEach(function (line) {
            var p = document.createElement("p");
            var m = line.match(/^([^｜\s]{1,10})｜(.+)$/);
            if (m) {
                var b = document.createElement("b");
                b.textContent = m[1];
                p.appendChild(b);
                p.appendChild(document.createTextNode("｜" + m[2]));
            } else {
                p.textContent = line;
            }
            box.appendChild(p);
        });
        box.hidden = false;
    }

    function renderNotesLinks() {
        var box = $("notesLinks");
        if (!box || !$("notesField")) { return; }
        var list = noteLinkList($("notesField").value);
        box.innerHTML = "";
        box.hidden = !list.length;
        list.forEach(function (item) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "notes-link";
            var host = item.url.replace(/^https?:\/\//, "").split("/")[0];
            b.innerHTML = '<span class="nl-label">' + esc(item.label) + '</span>' +
                (item.clause ? '<span class="nl-clause">' + esc(item.clause) + '</span>' : '') +
                '<span class="nl-host">' + esc(host) + '</span>';
            b.title = "在右侧打开原文：" + item.url;
            b.addEventListener("click", function () { openNotesSite(item.url); });
            box.appendChild(b);
        });
        var cardLabels = {};
        list.forEach(function (item) { cardLabels[item.label] = 1; });
        var lines = notesProseLines($("notesField").value, cardLabels);
        $("notesEmpty").hidden = list.length > 0 || lines.length > 0 || notesEditing;
        renderNotesProse(lines);
    }

    function scheduleNotesLinks() {
        window.clearTimeout(notesLinkTimer);
        notesLinkTimer = window.setTimeout(renderNotesLinks, 220);
    }

    function notesSiteRect() {
        var r = $("notesSiteSlot").getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }

    function openNotesSite(url) {
        if (!url) { return; }
        var request = ++notesSiteRequest;
        notesSiteOpen = true;
        $("notesSite").hidden = false;
        $("notesPane").classList.add("site-mode");
        $("main").classList.add("note-site");
        $("notesSiteTitle").textContent = "正在打开原文…";
        $("main").classList.remove("site-wide");
        $("btnNotesSiteExpand").textContent = "展开";
        if (!notesSiteSize) {
            notesSiteSize = new ResizeObserver(function () {
                if (notesSiteOpen) { hostCall("sourceSiteRect", notesSiteRect()).catch(function () { }); }
            });
            notesSiteSize.observe($("notesSiteSlot"));
        }
        notesSiteNav = notesSiteNav.then(function () {
            if (!notesSiteOpen || request !== notesSiteRequest) { return; }
            var rect = notesSiteRect();
            rect.url = url;
            rect.timeout = 35000;
            return hostCall("sourceSiteOpen", rect, 45000).then(function (page) {
                if (request !== notesSiteRequest) { return; }
                $("notesSiteTitle").textContent = page.title || "原文";
            }).catch(function (e) {
                if (request !== notesSiteRequest) { return; }
                $("notesSiteTitle").textContent = "打开失败：" + e.message;
                toast("原文打开失败：" + e.message, true);
            });
        });
    }

    function closeNotesSite() {
        if (!notesSiteOpen) { return; }
        notesSiteOpen = false;
        notesSiteRequest++;
        if (notesSiteSize) { notesSiteSize.disconnect(); notesSiteSize = null; }
        $("notesSite").hidden = true;
        $("notesPane").classList.remove("site-mode");
        $("main").classList.remove("note-site", "site-wide");
        $("btnNotesSiteExpand").textContent = "展开";
        hostCall("sourceSiteClose").catch(function () { });
    }

    function toggleNotesSiteExpand() {
        if (!notesSiteOpen) { return; }
        var wide = $("main").classList.toggle("site-wide");
        $("btnNotesSiteExpand").textContent = wide ? "还原" : "展开";
        window.setTimeout(function () {
            if (notesSiteOpen) { hostCall("sourceSiteRect", notesSiteRect()).catch(function () { }); }
        }, 90);
    }

