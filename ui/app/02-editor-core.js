    // ---------- 编辑区主干：视口、取字段、保存、复盘增删 ----------
    // 这一段是"一篇稿子从界面到宿主"的主路：设备视口与 toast、collectEditor 取字段、
    // saveDraft 落库、刷新与增删日期/稿件。
    // 换位置（选稿、定日期、长按拖拽）在 02-editor-move.js；固定文末在 02-editor-footer.js；
    // 笔记与追溯浏览器在 02-editor-notes.js；粘贴与选图在 02-editor-input.js。

    // ---------- 手机端 / 电脑端 读者视口 ----------
    var deviceMode = "phone";
    function setDevice(mode) {
        deviceMode = mode === "pc" ? "pc" : "phone";
        var canvas = $("canvas");
        canvas.classList.toggle("is-pc", deviceMode === "pc");
        canvas.classList.toggle("is-phone", deviceMode === "phone");
        Array.prototype.forEach.call($("deviceSwitch").querySelectorAll("button"), function (btn) {
            btn.classList.toggle("is-on", btn.dataset.device === deviceMode);
        });
        try { localStorage.setItem("wb.device", deviceMode); } catch (e) { }
    }

    var toastTimer = 0;
    function toast(text, isError) {
        if (!text) { return; }
        clearTimeout(toastTimer);
        els.toast.textContent = text;
        els.toast.className = "toast" + (isError ? " error" : "");
        els.toast.hidden = false;
        toastTimer = setTimeout(function () { els.toast.hidden = true; }, isError ? 4200 : 2400);
    }

    // ---------- 编辑数据 ----------
    function collectEditor() {
        if (hasUnappliedNotes()) { return Promise.reject(new Error("请先应用或取消内部追溯的改动。")); }
        if (!S.draft) { return Promise.resolve(null); }
        var title = els.title.value;
        var summary = els.summary.value;
        var audience = els.audience.value;
        var grade = currentGrade();
        if (S.draft.kind === "card") {
            return Promise.resolve({ title: title, summary: "", audience: audience, grade: grade, text: els.cardText.value, html: null, images: (S.draft.images || []).slice(), sourceUrl: S.draft.sourceUrl || "", sourceTitle: S.draft.sourceTitle || "" });
        }
        return frameCall("state").then(function (state) {
            return { title: title, summary: summary, audience: audience, grade: grade, text: state.text, html: state.html, cover: S.draft.cover || "" };
        });
    }

    function collectSafely() {
        if (hasUnappliedNotes()) { return collectEditor(); }
        return collectEditor().catch(function () { return null; });
    }


    // ---------- 保存 / 复制 / 预览 ----------
    // 宿主在回包里捎带的合并/补丁记录，翻成一句人话
    function hostNotesText(res) {
        if (!res) { return ""; }
        var parts = [];
        var merged = res.merged || [];
        if (merged.length) {
            var clash = 0;
            merged.forEach(function (s) { if (String(s).indexOf("两边都改过") >= 0) { clash++; } });
            if (clash) { parts.push(clash + " 个字段两边都改过，留了磁盘那一版，本地那版已存进 数据\\冲突"); }
            if (merged.length - clash > 0) { parts.push("磁盘上的 " + (merged.length - clash) + " 处改动已合进来"); }
        }
        if (res.patch) {
            var ap = (res.patch.applied || []).length;
            var rj = (res.patch.rejected || []).length;
            if (ap) { parts.push("应用了 " + ap + " 条补丁"); }
            if (rj) { parts.push(rj + " 条补丁因稿件已被改过而没应用"); }
        }
        return parts.join("；");
    }

    var lastDiskSync = 0;
    function onDiskChanged(data) {
        if (!S.ready || S.dirty) { return; }
        var now = Date.now();
        if (now - lastDiskSync < 1500) { return; }
        lastDiskSync = now;
        hostCall("reload").then(function (res) {
            if (S.dirty) { return; }
            applyState(res);
            var f = data && data.file;
            var file = f === "存稿.json" ? "存稿箱" : (f === "待应用补丁.json" ? "补丁" : "稿件");
            var extra = hostNotesText(res);
            setStatus(file + "在磁盘上被改过，已重新读入");
            toast(file + "在磁盘上被改过，已重新读入" + (extra ? "；" + extra : ""));
        }).catch(function () { });
    }

    function saveDraft() {
        if (!S.draft) { return Promise.resolve(false); }
        var editorPayload = null;
        return collectEditor().then(function (payload) {
            editorPayload = payload;
            return hostCall("save", { payload: payload });
        }).then(function (res) {
            hostCall("mirrorClear").catch(function () { });
            S.dirty = false;
            updateSaveState();
            // 左侧列表上的分级圆点要跟着改：save 回话里只有合并结果、没有整天列表，就地改这一行再重画
            var rail = S.stashMode ? (S.stash && S.stash.drafts) : (S.day && S.day.drafts);
            var at = S.stashMode ? (S.stash ? S.stash.index : -1) : S.draftIndex;
            if (rail && at >= 0 && rail[at]) { rail[at].grade = (editorPayload && editorPayload.grade) || ""; renderDrafts(); }
            var extra = hostNotesText(res);
            setStatus(extra ? "已保存到本地 · " + extra : "已保存到本地");
            if (extra) {
                toast(extra);
                // 合并过（尤其有冲突）之后，编辑区显示的已经不是磁盘上的那一版了，重读一次对齐
                hostCall("reload").then(function (state) {
                    if (!S.dirty) { applyState(state); }
                }).catch(function () { });
            }
            return true;
        }).catch(function (e) {
            toast(e.message, true);
            setStatus("保存失败");
            return false;
        });
    }

    function copyText() {
        collectEditor().then(function (payload) {
            return hostCall("copyText", { payload: payload });
        }).then(function (res) {
            setStatus(res.message);
            toast(res.message);
        }).catch(function (e) { toast(e.message, true); });
    }

    function copyRich() {
        frameCall("state").then(function (state) {
            return hostCall("copyRich", { payload: { html: state.html, text: state.text } });
        }).then(function (res) {
            setStatus(res.message);
            toast(res.message);
        }).catch(function (e) { toast(e.message, true); });
    }

    function previewArticle() {
        var title = els.title.value || "未命名文章";
        frameCall("state").then(function (state) {
            return hostCall("preview", { payload: { html: state.html } });
        }).then(function (res) {
            // The WeChat editor adds an article icon to internal links after pasting.
            var articleLink = 'a[href^="https://mp.weixin.qq.com/s/"],a[href^="https://mp.weixin.qq.com/s?"]';
            var articleLinkIcons = 'a[href^="https://mp.weixin.qq.com/s/"]::before,a[href^="https://mp.weixin.qq.com/s?"]::before';
            var previewStyle = '<style>' +
                articleLink + '{color:#576b95!important;text-decoration:underline!important;text-underline-offset:3px}' +
                articleLinkIcons + '{content:"";display:inline-block;box-sizing:border-box;width:11px;height:14px;' +
                'margin:0 4px 0 1px;vertical-align:-2px;border:1px solid currentColor;border-radius:1px;' +
                'background:linear-gradient(currentColor,currentColor) 2px 3px/5px 1px no-repeat,' +
                'linear-gradient(currentColor,currentColor) 2px 6px/5px 1px no-repeat,' +
                'linear-gradient(currentColor,currentColor) 2px 9px/3px 1px no-repeat}' +
                '</style>';
            openPreview("公众号预览 · " + title, res.html.replace("</head>", previewStyle + "</head>"), true);
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 复盘 / 新增 / 删除 ----------
    function refreshWorkbench() {
        collectSafely().then(function (payload) {
            return hostCall("refresh", { payload: payload });
        }).then(function (res) {
            var extra = hostNotesText(res);
            applyState(res);
            toast(res.message || "内容已刷新");
            if (extra) { toast(extra); }
            if (res.warning) { toast(res.warning, true); }
        }).catch(function (e) { toast(e.message, true); });
    }

    function addDate() {
        var date = els.newDate.value;
        if (!date) { toast("先选一个日期。", true); return; }
        collectSafely().then(function (payload) {
            return hostCall("addDate", { date: date, payload: payload });
        }).then(function (res) {
            applyState(res);
            setStatus("已切换到 " + date);
        }).catch(function (e) { toast(e.message, true); });
    }

    function addDraft(kind) {
        var inStash = !!S.stashMode;
        collectSafely().then(function (payload) {
            return hostCall(inStash ? "addStashDraft" : "addDraft", { kind: kind, payload: payload });
        }).then(function (res) {
            applyState(res);
            els.title.focus();
            els.title.select();
        }).catch(function (e) { toast(e.message, true); });
    }

    function removeDraft() {
        var title = S.draft ? S.draft.title : "";
        confirmDialog("删除稿件", "确定删除《" + title + "》？删除后无法从界面上恢复。", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("deleteDraft", {}).then(function (res) {
                applyState(res);
                toast(res.message || "已删除稿件");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

    function removeDate() {
        if (!S.day) { return; }
        confirmDialog("删除日期", "确定删除 " + S.day.date + " 及该日期下的 " + S.day.count + " 篇稿件？", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("deleteDate", {}).then(function (res) {
                applyState(res);
                toast(res.message || "已删除日期");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

