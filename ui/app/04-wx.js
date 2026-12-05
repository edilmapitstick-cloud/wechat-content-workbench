    // ---------- 公众号平台（每个页签一份内置浏览器，切换只换显示，不重新导航） ----------
    var wxOpen = false, wxTimer = 0, wxSeq = 0, wxTabSeq = 0;
    var wxTabs = [];
    var wxActive = 0;
    var WX_TAB_LIMIT = 6;

    function wxRect() {
        var body = $("wxBody");
        var r = body.getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }

    function withWxRect(params) {
        var r = wxRect();
        params.x = r.x; params.y = r.y; params.w = r.w; params.h = r.h;
        return params;
    }

    function sendWxRect() {
        if (!wxOpen) { return; }
        var tab = wxTabs[wxActive];
        // 正在打开的页签也要跟着窗口走，不然加载完还停在打开那一刻的旧尺寸上。
        if (!tab || !tab.attached) { return; }
        var r = wxRect();
        if (r.w < 10 || r.h < 10) { return; }
        hostCall("sourceWxTabRect", { id: tab.id, x: r.x, y: r.y, w: r.w, h: r.h }).catch(function () { });
    }

    function tabTitleOf(url) {
        try {
            var u = new URL(url);
            if (u.hostname === "mp.weixin.qq.com") { return "公众号平台"; }
            return u.hostname;
        } catch (e) { return "新标签"; }
    }

    function renderWxTabs() {
        var list = $("wxTabList");
        list.innerHTML = "";
        wxTabs.forEach(function (tab, i) {
            var el = document.createElement("div");
            el.className = "wx-tab" + (i === wxActive ? " is-on" : "");
            el.title = tab.url || "还没输入网址";
            el.innerHTML = '<span class="wx-tab-name">' + esc(tab.title || "新标签") +
                '</span><span class="wx-tab-x" data-close="' + i + '" title="关闭这个标签">×</span>';
            el.addEventListener("click", function (event) {
                var x = event.target.closest ? event.target.closest("[data-close]") : null;
                if (x) { closeWxTab(Number(x.getAttribute("data-close"))); return; }
                activateWxTab(i);
            });
            list.appendChild(el);
        });
    }

    function applyWxInfo(tab, info) {
        if (!tab || !info) { return; }
        if (info.url && /^https?:/i.test(String(info.url)) && info.url !== tab.url) { tab.url = String(info.url); }
        var title = String(info.title || "");
        if (title && title !== tab.title) { tab.title = title.length > 22 ? title.slice(0, 22) : title; }
    }

    // 新建页签实例：只在首次打开时调用，之后切换都不再导航。
    // 结果只回填到这个页签自己身上；管界面（网址栏、提示）时再看它是不是当前页签。
    function openWxTabInstance(tab) {
        if (tab.opening) { return; }
        tab.opening = true;
        tab.opened = false;
        tab.attached = true;
        if (tab === wxTabs[wxActive]) { $("wxHint").textContent = tab.url ? "正在打开…" : "输入网址后点「前往」"; }
        hostCall("sourceWxTabOpen", withWxRect({ id: tab.id, url: tab.url || "", timeout: 40000 }), 50000)
            .then(function (info) {
                tab.opening = false;
                tab.opened = true;
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = tab.url ? "已打开" : "输入网址后点「前往」";
            })
            .catch(function (e) {
                tab.opening = false;
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxHint").textContent = "打开失败：" + e.message + "（点一下这个页签重试）";
            });
    }

    function activateWxTab(i) {
        if (!wxOpen || i < 0 || i >= wxTabs.length) { return; }
        wxActive = i;
        var tab = wxTabs[i];
        renderWxTabs();
        $("wxUrl").value = tab.url || "";
        if (!tab.opened) {
            // 正在加载的页签也要显示到最前面：否则上一层还留着上一个页签，
            // 内容和交互都是上一个页签的，看起来像新页签没打开。
            if (tab.opening) {
                $("wxHint").textContent = "正在打开…";
                hostCall("sourceWxTabShow", withWxRect({ id: tab.id }), 20000).catch(function () { });
                return;
            }
            openWxTabInstance(tab);
            return;
        }
        $("wxHint").textContent = "正在切换…";
        hostCall("sourceWxTabShow", withWxRect({ id: tab.id }), 20000)
            .then(function (info) {
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = "已切换";
            })
            .catch(function (e) {
                // 实例已经不在了：当成没打开过，点一下就能重开，不再留一片白。
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxHint").textContent = "这个页签已经失效，重新点一下会重开（" + e.message + "）";
            });
    }

    function addWxTab(url) {
        if (wxTabs.length >= WX_TAB_LIMIT) { toast("最多同时开 " + WX_TAB_LIMIT + " 个页签，先关掉一个", true); return; }
        // 编号带时间戳：界面刷新（Ctrl+F5）后计数器会从 1 重新数，只靠 t1、t2 会和主程序里
        // 还挂着的旧实例撞号，开页签时报「页签编号重复」。
        var tab = { id: "t" + Date.now().toString(36) + "-" + (++wxTabSeq), title: url ? tabTitleOf(url) : "新标签", url: url || "", opened: false };
        wxTabs.push(tab);
        wxActive = wxTabs.length - 1;
        renderWxTabs();
        $("wxUrl").value = tab.url || "";
        if (wxOpen) { openWxTabInstance(tab); }
    }

    // 页面自己开的空白窗口（公众号后台草稿箱点标题就是这条路）：实例已经在主程序那边建好、
    // 并且把 window.open 的窗口接管过去了，这里只补一行页签。不能再走 openWxTabInstance，
    // 那会用同一个编号重建实例，把已经接管的窗口顶掉，页签又变回空白。
    function adoptWxPopupTab(id) {
        if (!id) { return; }
        if (wxTabs.length >= WX_TAB_LIMIT) {
            toast("最多同时开 " + WX_TAB_LIMIT + " 个页签，新开的草稿页先不显示了，关掉一个再点标题", true);
        }
        var tab = { id: id, title: "草稿编辑", url: "", opened: true, attached: true };
        wxTabs.push(tab);
        wxActive = wxTabs.length - 1;
        renderWxTabs();
        $("wxUrl").value = "";
        if (!wxOpen) { return; }
        $("wxHint").textContent = "正在打开…";
        hostCall("sourceWxTabShow", withWxRect({ id: id }), 20000)
            .then(function (info) {
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = tab.url ? "已打开" : "输入网址后点「前往」";
            })
            .catch(function (e) {
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (wxOpen && tab === wxTabs[wxActive]) { $("wxHint").textContent = "这个页签已经失效（" + e.message + "）"; }
            });
    }

    function closeWxTab(i) {        var tab = wxTabs[i];
        if (!tab) { return; }
        // 不管开没开成功都要通知主程序：失败留下的实例要拆掉，否则白块会一直盖在页面上。
        hostCall("sourceWxTabClose", { id: tab.id }).catch(function () { });
        wxTabs.splice(i, 1);
        if (wxActive > i) { wxActive--; }
        if (wxActive >= wxTabs.length) { wxActive = wxTabs.length - 1; }
        if (!wxTabs.length) { renderWxTabs(); setMode("work"); return; }
        activateWxTab(wxActive);
    }

    function goWxUrl() {
        if (!wxOpen) { return; }
        var raw = $("wxUrl").value.trim();
        if (!raw) { return; }
        var url = /^https?:\/\//i.test(raw) ? raw : "https://" + raw.replace(/^\/+/, "");
        var tab = wxTabs[wxActive];
        if (!tab) { return; }
        tab.url = url;
        if (tab.title === "新标签" || !tab.title) { tab.title = tabTitleOf(url); }
        if (!tab.opened) { openWxTabInstance(tab); return; }
        var seq = ++wxSeq;
        $("wxHint").textContent = "正在打开…";
        hostCall("sourceWxTabGo", withWxRect({ id: tab.id, url: url, timeout: 40000 }), 50000)
            .then(function (info) {
                if (!wxOpen || seq !== wxSeq) { return; }
                applyWxInfo(tab, info);
                renderWxTabs();
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = "已打开";
            })
            .catch(function (e) {
                if (wxOpen && seq === wxSeq) { $("wxHint").textContent = "打开失败：" + e.message; }
            });
    }

    function enterWx() {
        wxOpen = true;
        if (!wxTabs.length) { addWxTab("https://mp.weixin.qq.com/"); }
        else { activateWxTab(wxActive); }
        clearInterval(wxTimer);
        wxTimer = setInterval(sendWxRect, 500);
        setTimeout(sendWxRect, 60);
    }

    // 切走时只隐藏，页签实例和页面状态都留着，切回来直接显示。
    function leaveWx() {
        if (!wxOpen) { return; }
        wxOpen = false;
        clearInterval(wxTimer);
        wxTimer = 0;
        $("wxHint").textContent = "";
        hostCall("sourceWxTabHideAll").catch(function () { });
    }

    function openWxPane() {
        if (wxOpen) { activateWxTab(wxActive); return; }
        closeNotesPane();
        closeFavorites();
        closeLibrary();
        if (siteOpen) { closeSitePane(); }
        setMode("wx");
    }

    function closeWxPane() {
        setMode("work");
    }

    function reloadWxPane() {
        if (!wxOpen) { toast("先打开公众号平台", true); return; }
        var tab = wxTabs[wxActive];
        if (!tab || !tab.opened) { toast("这个页签还没有网址", true); return; }
        $("wxHint").textContent = "正在重新加载…";
        hostCall("sourceWxTabReload", { id: tab.id }).then(function () {
            $("wxHint").textContent = "已重新加载";
        }).catch(function (e) { $("wxHint").textContent = "重载失败：" + e.message; });
    }

    // 排版素材库是唯一不随主快照下发的东西（条目多，按需拉），所以它有自己的入口。
    // 反过来说，S.library / S.libraryCount 只有这一个写入点：谁要改素材库，一律调这里，
    // 别再在各处直接赋值——两条入口各写一半，迟早出现"条数变了、列表没变"。
    // items 传空表示"只更新条数，列表沿用现状"（主快照就属于这种）。
    function setLibrary(items, count) {
        if (items) { S.library = items; }
        S.libraryCount = count || 0;
        els.libCount.textContent = "共 " + S.libraryCount + " 条";
    }

    function refreshLibrary() {
        return hostCall("libraryState").then(function (res) {
            setLibrary(res.items || [], res.count || 0);
            renderLibrary();
            updateCrumb();
        });
    }

    var THUMB_STYLE = ":host{display:block;all:initial;font:13px/1.5 'Microsoft YaHei UI','Microsoft YaHei',sans-serif;color:#333;background:#fff;}"
        + ":host *{max-width:100%!important;}"
        + ":host img{max-width:100%!important;height:auto!important;}"
        + ":host p{margin:0 0 4px;}";

    function renderLibrary() {
        els.libList.innerHTML = "";
        if (!S.library.length) {
            els.libList.innerHTML = '<p class="rail-empty">还没有收藏的排版。先复制一段秀米排版，再点「提取剪贴板」。</p>';
            els.btnLibMerge.disabled = true;
            return;
        }
        S.library.slice().reverse().forEach(function (item) {
            var card = document.createElement("div");
            card.className = "lib-item";
            card.dataset.index = item.index;

            var thumb = document.createElement("div");
            thumb.className = "lib-thumb";
            thumb.title = "点击查看完整预览";

            var host = document.createElement("div");
            host.className = "lib-thumb-host";
            thumb.appendChild(host);
            var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : null;
            if (root) {
                root.innerHTML = "<style>" + THUMB_STYLE + "</style>" + (item.html || "");
            } else {
                host.innerHTML = item.html || "";
            }
            if (!String(item.html || "").trim()) {
                thumb.innerHTML = '<span class="lib-thumb-empty">无排版内容</span>';
            }
            var veil = document.createElement("span");
            veil.className = "lib-thumb-veil";
            thumb.appendChild(veil);
            thumb.addEventListener("click", function () { previewAsset(item.index); });

            var bar = document.createElement("div");
            bar.className = "lib-bar";
            bar.innerHTML = '<input type="checkbox" class="lib-check"><span class="lib-name">' + esc(item.name) + '</span>';
            var check = bar.querySelector(".lib-check");
            check.addEventListener("change", function () {
                card.classList.toggle("selected", check.checked);
                updateMergeButton();
            });
            bar.querySelector(".lib-name").addEventListener("dblclick", function () { previewAsset(item.index); });

            var actions = document.createElement("span");
            actions.className = "lib-actions";
            actions.innerHTML = '<button type="button" data-act="insert">插入</button>' +
                '<button type="button" data-act="preview">预览</button>' +
                '<button type="button" data-act="rename">改名</button>' +
                '<button type="button" data-act="delete" class="danger">删除</button>';
            actions.querySelector('[data-act="insert"]').addEventListener("click", function () { insertAsset(item.index); });
            actions.querySelector('[data-act="preview"]').addEventListener("click", function () { previewAsset(item.index); });
            actions.querySelector('[data-act="rename"]').addEventListener("click", function () { renameAsset(item.index, item.name); });
            actions.querySelector('[data-act="delete"]').addEventListener("click", function () { deleteAsset(item.index, item.name); });

            thumb.appendChild(actions);
            card.appendChild(thumb);
            card.appendChild(bar);
            els.libList.appendChild(card);
        });
        updateMergeButton();
    }

    function checkedIndices() {
        var rows = els.libList.querySelectorAll(".lib-item");
        var list = [];
        Array.prototype.forEach.call(rows, function (row) {
            var box = row.querySelector(".lib-check");
            if (box && box.checked) { list.push(Number(row.dataset.index)); }
        });
        return list;
    }

    function updateMergeButton() {
        els.btnLibMerge.disabled = checkedIndices().length < 2;
    }

    function captureAsset() {
        hostCall("libraryCapture").then(function (res) {
            if (!res.count) { toast("剪贴板里没有可收藏的排版块。", true); return; }
            if (res.count === 1) {
                return hostCall("libraryCaptureSave", { id: res.id, indices: [0], combine: false, name: els.libName.value })
                    .then(function (state) {
                        applyLibraryState(state);
                        els.libName.value = "";
                    });
            }
            return pickLayoutBlocks(res.candidates, false).then(function (choice) {
                if (!choice) { return null; }
                return hostCall("libraryCaptureSave", {
                    id: res.id, indices: choice.indices, combine: choice.combine, name: els.libName.value
                }).then(function (state) {
                    applyLibraryState(state);
                    els.libName.value = "";
                });
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function applyLibraryState(state) {
        if (!state) { return; }
        setLibrary(state.items || [], state.count || 0);
        renderLibrary();
        updateCrumb();
        if (state.message) { toast(state.message); }
    }

    function mergeAssets() {
        var indices = checkedIndices();
        if (indices.length < 2) { toast("请至少勾选 2 个素材。", true); return; }
        hostCall("libraryMerge", { indices: indices, name: els.libName.value }).then(function (state) {
            applyLibraryState(state);
            els.libName.value = "";
        }).catch(function (e) { toast(e.message, true); });
    }

    function insertAsset(index) {
        if (!S.draft || S.draft.kind === "card") { toast("贴图稿件不支持插入排版素材。", true); return; }
        hostCall("libraryInsert", { index: index }).then(function (res) {
            return frameCall("selectedText").then(function (text) {
                return frameCall("applyAsset", [res.html, text || ""]);
            });
        }).then(function () {
            markDirty();
            toast("已插入排版素材");
        }).catch(function (e) { toast(e.message, true); });
    }

    function previewAsset(index) {
        hostCall("libraryPreview", { index: index }).then(function (res) {
            openPreview("素材预览 · " + res.name, res.html);
        }).catch(function (e) { toast(e.message, true); });
    }

    function renameAsset(index, current) {
        var m = openModal({
            title: "重命名素材",
            html: '<div class="field"><label>素材名称</label><input id="assetName" type="text" maxlength="90" value="' + esc(current) + '"></div>',
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: "确定", kind: "primary", action: function (close) {
                        var name = m.root.querySelector("#assetName").value.trim();
                        if (!name) { toast("请输入素材名称。", true); return; }
                        hostCall("libraryRename", { index: index, name: name }).then(function (state) {
                            applyLibraryState(state);
                            close();
                        }).catch(function (e) { toast(e.message, true); });
                    }
                }
            ]
        });
        var input = m.root.querySelector("#assetName");
        input.focus();
        input.select();
    }

    function deleteAsset(index, name) {
        confirmDialog("删除素材", "确定从素材库删除「" + name + "」？", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("libraryDelete", { index: index }).then(function (state) {
                applyLibraryState(state);
                toast("已删除素材");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

    function pickLayoutBlocks(labels, mergeOnly) {
        return new Promise(function (resolve) {
            var rows = labels.map(function (label, i) {
                return '<label class="check-item"><input type="checkbox" value="' + i + '"><span>' + pad(i + 1) + "　" + esc(label) + '</span></label>';
            }).join("");
            var m = openModal({
                title: mergeOnly ? "合并排版" : "选择要收藏的排版块",
                html: '<p class="hint">' + (mergeOnly ? "勾选需要组合的素材，按列表顺序合并成一个新样板。" : "勾选排版块，可以分别收藏，也可以合并为一个样板。") + '</p>' +
                    '<div class="check-list" id="layoutChecks">' + rows + '</div>',
                buttons: [
                    {
                        label: "全选", left: true, action: function () {
                            Array.prototype.forEach.call(m.root.querySelectorAll("#layoutChecks input"), function (b) { b.checked = true; });
                        }
                    },
                    { label: "取消", action: function (close) { close(); resolve(null); } },
                    {
                        label: mergeOnly ? "合并收藏" : "分别收藏", kind: mergeOnly ? "" : "primary", action: function (close) {
                            var indices = collectChecked();
                            if (indices.length < 1) { toast("至少勾选 1 个排版块。", true); return; }
                            if (mergeOnly && indices.length < 2) { toast("至少勾选 2 个素材。", true); return; }
                            close(); resolve({ indices: indices, combine: mergeOnly ? true : false });
                        }
                    }
                ].concat(mergeOnly ? [] : [{
                    label: "合并收藏", kind: "primary", action: function (close) {
                        var indices = collectChecked();
                        if (indices.length < 2) { toast("合并收藏至少勾选 2 个排版块。", true); return; }
                        close(); resolve({ indices: indices, combine: true });
                    }
                }])
            });
            function collectChecked() {
                var list = [];
                Array.prototype.forEach.call(m.root.querySelectorAll("#layoutChecks input"), function (b) {
                    if (b.checked) { list.push(Number(b.value)); }
                });
                return list.sort(function (a, b) { return a - b; });
            }
        });
    }

